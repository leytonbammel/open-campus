import { browser, type Browser } from 'wxt/browser';
import { GOOGLE_CLIENT_ID, GOOGLE_SCOPES } from '../calendar/config';

// Dev-only probe of every Google call the calendar sync design relies on. The
// author runs it once against a real account and pastes the report back. The
// report must never contain an access token.

export interface SpikeStepResult {
  step: string;
  ok: boolean;
  status?: number;
  detail: unknown;
}

export interface SpikeReport {
  scope: string;
  redirectUri: string;
  startedAt: string;
  finishedAt: string;
  /** True when host permissions let this build skip CORS for Google, so CORS results prove nothing. */
  hostPermissionCoversGoogle: boolean | null;
  ok: boolean;
  steps: SpikeStepResult[];
}

export interface SpikeDeps {
  launchWebAuthFlow: typeof browser.identity.launchWebAuthFlow;
  getRedirectURL: typeof browser.identity.getRedirectURL;
  fetch: typeof globalThis.fetch;
  clientId: string;
  scopes?: readonly string[];
  permissionsContains?: (permissions: { origins: string[] }) => Promise<boolean>;
}

const AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const CALENDAR_API = 'https://www.googleapis.com/calendar/v3';
const USERINFO_URL = 'https://www.googleapis.com/oauth2/v3/userinfo';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const TOKENINFO_URL = 'https://oauth2.googleapis.com/tokeninfo';
const GOOGLE_ORIGINS = ['https://www.googleapis.com/*', 'https://oauth2.googleapis.com/*'];
// Deliberately does not contain CALENDAR_DESCRIPTION_MARKER, so a leaked spike
// calendar is never adopted as the real "Canvas" calendar.
const SPIKE_MARKER = 'open-canvas-spike-marker';
const REDACTED = '[redacted]';
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_LIST_PAGES = 10;
const FAKE_CANVAS_URL = 'https://example.instructure.com/courses/1/assignments/2';

interface ApiResult {
  status: number;
  ok: boolean;
  json: unknown;
}

interface ProbeResult {
  status?: number;
  ok: boolean;
  json: unknown;
  /** Set when the request itself threw (network or CORS failure). */
  thrown?: string;
}

interface TokenGrant {
  accessToken: string | null;
  detail: Record<string, unknown>;
}

type StepOutcome = Omit<SpikeStepResult, 'step'>;

/** A probe that cannot run, or whose request threw; the rest of the run is skipped. */
class SpikeAbort extends Error {}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function googleError(json: unknown): { message?: unknown; reason?: unknown } | undefined {
  const error = asRecord(json).error;
  if (error === undefined) return undefined;
  if (typeof error === 'string') return { message: error, reason: asRecord(json).error_description };
  const e = asRecord(error);
  const first = Array.isArray(e.errors) ? asRecord(e.errors[0]) : {};
  return { message: e.message, reason: first.reason };
}

/** Keeps a hint of who the address belongs to without copying the address into the report. */
function maskEmail(email: unknown): string | null {
  if (typeof email !== 'string' || !email.includes('@')) return null;
  const [local = '', domain = ''] = email.split('@');
  // Calendar ids like x@group.calendar.google.com are not personal addresses.
  if (domain.endsWith('calendar.google.com')) return email;
  return `${local.slice(0, 1)}***@${domain}`;
}

function base32hexId(prefix: string, length: number): string {
  const alphabet = '0123456789abcdefghijklmnopqrstuv';
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return prefix + Array.from(bytes, (b) => alphabet[b % 32]).join('');
}

function buildAuthUrl(params: Record<string, string>): string {
  const url = new URL(AUTH_ENDPOINT);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.toString();
}

/** Reads the implicit-flow fragment; records everything except the token itself. */
function parseGrant(responseUrl: string | undefined, expectedState: string): TokenGrant {
  if (!responseUrl) return { accessToken: null, detail: { error: 'no response URL' } };
  const fragment = new URLSearchParams(new URL(responseUrl).hash.slice(1));
  const accessToken = fragment.get('access_token');
  return {
    accessToken,
    detail: {
      hasAccessToken: accessToken !== null,
      tokenType: fragment.get('token_type'),
      expiresIn: fragment.get('expires_in'),
      grantedScope: fragment.get('scope'),
      stateMatches: fragment.get('state') === expectedState,
      error: fragment.get('error'),
    },
  };
}

function eventSummary(event: unknown): Record<string, unknown> {
  const e = asRecord(event);
  return {
    status: e.status,
    summary: e.summary,
    description: e.description,
    source: e.source,
    reminders: e.reminders,
    start: e.start,
    end: e.end,
    extendedProperties: e.extendedProperties,
  };
}

function fieldDiff(sent: Record<string, unknown>, got: Record<string, unknown>) {
  const diff: Record<string, { sent: unknown; got: unknown }> = {};
  for (const key of Object.keys(sent)) {
    if (sent[key] !== undefined && JSON.stringify(sent[key]) !== JSON.stringify(got[key])) {
      diff[key] = { sent: sent[key], got: got[key] };
    }
  }
  return diff;
}

function redactSecrets<T>(value: T, secrets: readonly string[]): T {
  let text = JSON.stringify(value);
  for (const secret of secrets) {
    if (secret) text = text.split(secret).join(REDACTED);
  }
  return JSON.parse(text) as T;
}

export async function runGoogleSpike(deps: Partial<SpikeDeps> = {}): Promise<SpikeReport> {
  const clientId = deps.clientId ?? GOOGLE_CLIENT_ID;
  const scope = (deps.scopes ?? GOOGLE_SCOPES).join(' ');
  const startedAt = new Date().toISOString();
  const steps: SpikeStepResult[] = [];
  const secrets: string[] = [];

  let hostPermissionCoversGoogle: boolean | null = null;

  const finish = (redirectUri: string): SpikeReport =>
    redactSecrets(
      {
        scope,
        redirectUri,
        startedAt,
        hostPermissionCoversGoogle,
        finishedAt: new Date().toISOString(),
        ok: steps.length > 0 && steps.every((s) => s.ok),
        steps,
      },
      secrets,
    );

  if (!clientId.trim()) {
    steps.push({
      step: 'config',
      ok: false,
      detail: 'GOOGLE_CLIENT_ID is empty. Set VITE_GOOGLE_CLIENT_ID in .env.local (see docs/google-cloud-setup.md).',
    });
    return finish('');
  }

  const launchWebAuthFlow =
    deps.launchWebAuthFlow ??
    ((details: Browser.identity.WebAuthFlowDetails) => browser.identity.launchWebAuthFlow(details));
  const getRedirectURL = deps.getRedirectURL ?? ((path?: string) => browser.identity.getRedirectURL(path));
  const fetchImpl = deps.fetch ?? globalThis.fetch.bind(globalThis);
  const permissionsContains =
    deps.permissionsContains ?? ((permissions) => browser.permissions.contains(permissions));
  const redirectUri = getRedirectURL();
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  try {
    hostPermissionCoversGoogle = await permissionsContains({ origins: GOOGLE_ORIGINS });
  } catch {
    hostPermissionCoversGoogle = null;
  }

  let accessToken = '';
  let firstToken = '';
  let renewedToken = '';
  let calendarId: string | null = null;
  let calendarDeleted = false;
  let creatorEmail: unknown;
  let loginHint: string | null = null;

  async function runStep(step: string, probe: () => Promise<StepOutcome>): Promise<void> {
    try {
      steps.push({ step, ...(await probe()) });
    } catch (err) {
      steps.push({ step, ok: false, detail: { error: errorMessage(err) } });
      throw err instanceof SpikeAbort ? err : new SpikeAbort(errorMessage(err));
    }
  }

  async function api(method: string, url: string, body?: unknown): Promise<ApiResult> {
    const headers: Record<string, string> = { Authorization: `Bearer ${accessToken}` };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetchImpl(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = { nonJsonBody: text.slice(0, 200) };
    }
    return { status: res.status, ok: res.ok, json };
  }

  /** Like api(), but a thrown request becomes a recorded finding instead of aborting the run. */
  async function probe(method: string, url: string): Promise<ProbeResult> {
    try {
      return await api(method, url);
    } catch (err) {
      return { ok: false, json: null, thrown: errorMessage(err) };
    }
  }

  async function revokeToken(token: string) {
    try {
      const res = await fetchImpl(REVOKE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token }).toString(),
      });
      let body: unknown = null;
      try {
        body = await res.json();
      } catch {
        body = null;
      }
      return { ok: res.ok, status: res.status, corsAllowed: true, error: googleError(body) };
    } catch (err) {
      return { ok: false, corsAllowed: false, error: errorMessage(err) };
    }
  }

  /** Cheap validity check: tokeninfo answers 200 for a live token and 400 for a revoked one. */
  async function tokenIsValid(token: string) {
    try {
      const res = await fetchImpl(`${TOKENINFO_URL}?access_token=${encodeURIComponent(token)}`);
      return { valid: res.ok, status: res.status };
    } catch (err) {
      return { valid: null, error: errorMessage(err) };
    }
  }

  async function revokeAll(): Promise<StepOutcome> {
    const context = typeof document === 'undefined' ? 'service-worker' : 'extension-page';
    const first = await revokeToken(firstToken);
    if (!renewedToken || renewedToken === firstToken) {
      return {
        ok: first.ok,
        status: first.status,
        detail: { context, revocations: [{ token: 'interactive', ...first }] },
      };
    }
    // Does revoking the first token also kill the renewed one (same grant)?
    const renewedAfterFirstRevoke = await tokenIsValid(renewedToken);
    const renewed = await revokeToken(renewedToken);
    const alreadyInvalidated = renewedAfterFirstRevoke.valid === false;
    return {
      ok: first.ok && (renewed.ok || alreadyInvalidated),
      status: first.status,
      detail: {
        context,
        revocations: [
          { token: 'interactive', ...first },
          { token: 'renewed', ...renewed },
        ],
        renewedAfterFirstRevoke,
        revokingOneInvalidatedTheOther: renewedAfterFirstRevoke.valid === null ? null : alreadyInvalidated,
      },
    };
  }

  async function authorize(interactive: boolean): Promise<TokenGrant> {
    const state = crypto.randomUUID();
    const params: Record<string, string> = {
      client_id: clientId,
      response_type: 'token',
      redirect_uri: redirectUri,
      scope,
      state,
      prompt: interactive ? 'select_account' : 'none',
    };
    if (!interactive && loginHint) params.login_hint = loginHint;
    const details: Browser.identity.WebAuthFlowDetails = interactive
      ? { url: buildAuthUrl(params), interactive: true }
      : {
          url: buildAuthUrl(params),
          interactive: false,
          abortOnLoadForNonInteractive: false,
          timeoutMsForNonInteractive: 5000,
        };
    const grant = parseGrant(await launchWebAuthFlow(details), state);
    if (grant.accessToken) secrets.push(grant.accessToken);
    return grant;
  }

  function calendarPath(): string {
    if (!calendarId) throw new SpikeAbort('skipped: no calendar was created');
    return `${CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}`;
  }

  const eventId = base32hexId('ocspike', 20);
  const start = new Date(Math.ceil((Date.now() + DAY_MS) / 3_600_000) * 3_600_000);
  const end = new Date(start.getTime() + 15 * 60 * 1000);
  const timeMin = new Date(Date.now() - DAY_MS).toISOString();
  const timeMax = new Date(Date.now() + 7 * DAY_MS).toISOString();
  const insertBody = {
    id: eventId,
    summary: 'open-canvas spike event',
    description: `Spike event\n${FAKE_CANVAS_URL}`,
    start: { dateTime: start.toISOString(), timeZone },
    end: { dateTime: end.toISOString(), timeZone },
    source: { title: 'Canvas', url: FAKE_CANVAS_URL },
    reminders: {
      useDefault: false,
      overrides: [
        { method: 'popup', minutes: 1440 },
        { method: 'popup', minutes: 60 },
      ],
    },
    extendedProperties: {
      private: {
        ocOrigin: 'https://example.instructure.com',
        ocUserId: '1',
        ocType: 'assignment',
        ocItemId: '2',
      },
    },
  };
  const updateBody = {
    ...insertBody,
    summary: '✓ open-canvas spike event',
    description: `Spike event (updated)\n${FAKE_CANVAS_URL}`,
    reminders: { useDefault: false, overrides: [] as { method: string; minutes: number }[] },
  };

  try {
    await runStep('interactive-auth', async () => {
      const grant = await authorize(true);
      const ok = grant.accessToken !== null && grant.detail.stateMatches === true;
      if (ok) {
        accessToken = grant.accessToken!;
        firstToken = accessToken;
      }
      return { ok, detail: grant.detail };
    });
    if (!accessToken) throw new SpikeAbort('no access token');

    await runStep('create-calendar', async () => {
      const description = `${SPIKE_MARKER} (spike run ${startedAt})`;
      const res = await api('POST', `${CALENDAR_API}/calendars`, {
        summary: 'open-canvas spike',
        description,
        timeZone,
      });
      const cal = asRecord(res.json);
      if (res.ok && typeof cal.id === 'string') calendarId = cal.id;
      return {
        ok: res.ok && calendarId !== null,
        status: res.status,
        detail: {
          id: cal.id,
          sentTimeZone: timeZone,
          timeZone: cal.timeZone,
          descriptionKept: cal.description === description,
          error: googleError(res.json),
        },
      };
    });

    await runStep('get-calendar', async () => {
      const res = await api('GET', calendarPath());
      const cal = asRecord(res.json);
      return {
        ok: res.ok,
        status: res.status,
        detail: {
          timeZone: cal.timeZone,
          hasMarker: typeof cal.description === 'string' && cal.description.includes(SPIKE_MARKER),
          error: googleError(res.json),
        },
      };
    });

    await runStep('list-calendars', async () => {
      const items: Record<string, unknown>[] = [];
      let pageToken: string | undefined;
      let last: ApiResult | undefined;
      for (let page = 0; page < MAX_LIST_PAGES; page++) {
        const url = new URL(`${CALENDAR_API}/users/me/calendarList`);
        if (pageToken) url.searchParams.set('pageToken', pageToken);
        last = await api('GET', url.toString());
        if (!last.ok) break;
        const body = asRecord(last.json);
        if (Array.isArray(body.items)) items.push(...body.items.map(asRecord));
        pageToken = typeof body.nextPageToken === 'string' ? body.nextPageToken : undefined;
        if (!pageToken) break;
      }
      const own = items.find((c) => c.id === calendarId);
      return {
        ok: last?.ok === true && own !== undefined,
        status: last?.status,
        detail: {
          calendarCount: items.length,
          foundCreatedCalendar: own !== undefined,
          createdEntry: own && {
            accessRole: own.accessRole,
            hasMarker: typeof own.description === 'string' && own.description.includes(SPIKE_MARKER),
            timeZone: own.timeZone,
          },
          error: googleError(last?.json),
        },
      };
    });

    await runStep('insert-event', async () => {
      const res = await api('POST', `${calendarPath()}/events`, insertBody);
      const ev = asRecord(res.json);
      const creator = asRecord(ev.creator);
      creatorEmail = creator.email;
      return {
        ok: res.ok && ev.id === eventId,
        status: res.status,
        detail: {
          idKept: ev.id === eventId,
          creatorEmail: maskEmail(creator.email),
          creatorSelf: creator.self,
          organizerEmail: maskEmail(asRecord(ev.organizer).email),
          returned: eventSummary(ev),
          error: googleError(res.json),
        },
      };
    });

    await runStep('put-then-get-roundtrip', async () => {
      const put = await api('PUT', `${calendarPath()}/events/${eventId}`, updateBody);
      const get = await api('GET', `${calendarPath()}/events/${eventId}`);
      return {
        ok: put.ok && get.ok,
        status: get.status,
        detail: {
          putStatus: put.status,
          changedByGoogle: fieldDiff(eventSummary(updateBody), eventSummary(get.json)),
          error: googleError(put.json) ?? googleError(get.json),
        },
      };
    });

    await runStep('duplicate-insert-409', async () => {
      const res = await api('POST', `${calendarPath()}/events`, insertBody);
      return { ok: res.status === 409, status: res.status, detail: { error: googleError(res.json) } };
    });

    await runStep('delete-and-list-show-deleted', async () => {
      const del = await api('DELETE', `${calendarPath()}/events/${eventId}`);
      const items: Record<string, unknown>[] = [];
      let pageToken: string | undefined;
      let list: ApiResult | undefined;
      for (let page = 0; page < MAX_LIST_PAGES; page++) {
        const url = new URL(`${calendarPath()}/events`);
        url.searchParams.set('showDeleted', 'true');
        url.searchParams.set('timeMin', timeMin);
        url.searchParams.set('timeMax', timeMax);
        if (pageToken) url.searchParams.set('pageToken', pageToken);
        list = await api('GET', url.toString());
        if (!list.ok) break;
        const body = asRecord(list.json);
        if (Array.isArray(body.items)) items.push(...body.items.map(asRecord));
        pageToken = typeof body.nextPageToken === 'string' ? body.nextPageToken : undefined;
        if (!pageToken) break;
      }
      const cancelled = items.find((e) => e.id === eventId);
      return {
        ok: del.ok && list?.ok === true,
        status: list?.status,
        detail: {
          deleteStatus: del.status,
          timeMin,
          timeMax,
          cancelledEventReturned: cancelled !== undefined,
          cancelledStatus: cancelled?.status,
          cancelledFields: cancelled ? Object.keys(cancelled).sort() : [],
          extendedPropertiesSurvive: cancelled?.extendedProperties !== undefined,
          error: googleError(del.json) ?? googleError(list?.json),
        },
      };
    });

    await runStep('uncancel-by-update', async () => {
      const res = await api('PUT', `${calendarPath()}/events/${eventId}`, {
        ...updateBody,
        status: 'confirmed',
      });
      const ev = asRecord(res.json);
      return {
        ok: res.ok && ev.status === 'confirmed',
        status: res.status,
        detail: { returnedStatus: ev.status, error: googleError(res.json) },
      };
    });

    await runStep('email-probes', async () => {
      // A missing email, or a probe that throws, is a finding, not a failure: ok is always true.
      const userinfo = await probe('GET', USERINFO_URL);
      const primary = await probe('GET', `${CALENDAR_API}/calendars/primary`);
      const sources: Record<string, unknown> = {
        userinfo: asRecord(userinfo.json).email,
        'calendars/primary': primary.ok ? asRecord(primary.json).id : undefined,
        'event.creator': creatorEmail,
      };
      const revealedBy = Object.entries(sources)
        .filter(([, email]) => maskEmail(email) !== null && !String(email).endsWith('calendar.google.com'))
        .map(([source]) => source);
      const first = revealedBy[0];
      loginHint = first ? String(sources[first]) : null;
      return {
        ok: true,
        detail: {
          revealedBy,
          email: maskEmail(loginHint),
          userinfo: {
            status: userinfo.status,
            emailPresent: maskEmail(sources.userinfo) !== null,
            emailVerified: asRecord(userinfo.json).email_verified,
            error: userinfo.thrown ?? googleError(userinfo.json),
          },
          primaryCalendar: {
            status: primary.status,
            idIsEmail: maskEmail(sources['calendars/primary']) !== null,
            error: primary.thrown ?? googleError(primary.json),
          },
          eventCreatorEmailPresent: maskEmail(creatorEmail) !== null,
        },
      };
    });

    await runStep('delete-calendar', async () => {
      const res = await api('DELETE', calendarPath());
      if (res.ok) calendarDeleted = true;
      return { ok: res.ok, status: res.status, detail: { error: googleError(res.json) } };
    });

    await runStep('silent-renewal', async () => {
      // A refused renewal is a finding; still go on to revoke the first token.
      let grant: TokenGrant;
      try {
        grant = await authorize(false);
      } catch (err) {
        return { ok: false, detail: { error: errorMessage(err), usedLoginHint: loginHint !== null } };
      }
      if (grant.accessToken) {
        accessToken = grant.accessToken;
        renewedToken = grant.accessToken;
      }
      return {
        ok: grant.accessToken !== null && grant.detail.stateMatches === true,
        detail: {
          ...grant.detail,
          usedLoginHint: loginHint !== null,
          sameTokenAsBefore: grant.accessToken === null ? null : grant.accessToken === firstToken,
        },
      };
    });
  } catch {
    // runStep already recorded the failing probe; the remaining probes are skipped.
  } finally {
    // Only ever delete the calendar this run created.
    if (calendarId && !calendarDeleted) {
      try {
        const res = await api('DELETE', `${CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}`);
        steps.push({
          step: 'cleanup-delete-calendar',
          ok: res.ok,
          status: res.status,
          detail: { error: googleError(res.json) },
        });
      } catch (err) {
        steps.push({ step: 'cleanup-delete-calendar', ok: false, detail: { error: errorMessage(err) } });
      }
    }
    // Revoke last, so the cleanup above still has a live token.
    if (firstToken) steps.push({ step: 'revoke-token', ...(await revokeAll()) });
  }

  return finish(redirectUri);
}
