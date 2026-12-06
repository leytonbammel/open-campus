import { describe, expect, test, vi } from 'vitest';
import { runGoogleSpike, type SpikeDeps } from '../../../src/lib/dev/google-spike';

const TOKEN = 'ya29.FIRST-secret-token';
const RENEWED_TOKEN = 'ya29.SECOND-secret-token';
const REDIRECT_URI = 'https://oohcmdmlcoggkohklgnkcheofnnllnfe.chromiumapp.org/';
const CREATED_CAL = 'spikecal123@group.calendar.google.com';
const OTHER_CAL = 'othercal456@group.calendar.google.com';
const USER_EMAIL = 'student@gmail.com';
const API = 'https://www.googleapis.com/calendar/v3';

const STEPS = [
  'interactive-auth',
  'create-calendar',
  'get-calendar',
  'list-calendars',
  'insert-event',
  'put-then-get-roundtrip',
  'duplicate-insert-409',
  'delete-and-list-show-deleted',
  'uncancel-by-update',
  'email-probes',
  'delete-calendar',
  'silent-renewal',
  'revoke-token',
];

interface Call {
  method: string;
  url: URL;
  body: unknown;
  auth: string | null;
}

type Override = (call: Call) => Response | Promise<Response> | undefined;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** Google-ish times come back as local offsets, not the UTC "Z" form the spike sends. */
function normalizeTime(t: { dateTime: string; timeZone: string }) {
  return { dateTime: t.dateTime.replace(/\.000Z$/, '-06:00'), timeZone: t.timeZone };
}

function launchWebAuthFlowMock(opts: { silentFails?: boolean } = {}) {
  return vi.fn(async (details: { url: string; interactive?: boolean }) => {
    const url = new URL(details.url);
    const state = url.searchParams.get('state') ?? '';
    if (!details.interactive && opts.silentFails) throw new Error('User interaction required.');
    const token = details.interactive ? TOKEN : RENEWED_TOKEN;
    return `${REDIRECT_URI}#access_token=${token}&token_type=Bearer&expires_in=3599&scope=${encodeURIComponent(
      url.searchParams.get('scope') ?? '',
    )}&state=${state}`;
  });
}

/** In-memory Google Calendar that behaves like the documented API. */
function fakeGoogle(override?: Override, opts: { revokeCascades?: boolean } = {}) {
  const calls: Call[] = [];
  const revoked = new Set<string>();
  const calendars = new Map<string, Record<string, unknown>>([
    [OTHER_CAL, { id: OTHER_CAL, summary: 'Canvas', description: 'Created by open-canvas', timeZone: 'UTC' }],
  ]);
  const events = new Map<string, Record<string, unknown>>();

  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const rawBody = typeof init?.body === 'string' ? init.body : undefined;
    let body: unknown = rawBody;
    if (rawBody && headers['Content-Type'] === 'application/json') body = JSON.parse(rawBody);
    const call: Call = { method, url, body, auth: headers.Authorization ?? null };
    calls.push(call);
    const overridden = await override?.(call);
    if (overridden) return overridden;

    const path = url.pathname;
    if (url.origin === 'https://oauth2.googleapis.com' && path === '/revoke') {
      const token = new URLSearchParams(String(body)).get('token') ?? '';
      if (revoked.has(token)) return json({ error: 'invalid_token', error_description: 'Token expired or revoked' }, 400);
      if (opts.revokeCascades) [TOKEN, RENEWED_TOKEN].forEach((t) => revoked.add(t));
      else revoked.add(token);
      return json({});
    }
    if (url.origin === 'https://oauth2.googleapis.com' && path === '/tokeninfo') {
      const token = url.searchParams.get('access_token') ?? '';
      return revoked.has(token) ? json({ error: 'invalid_token' }, 400) : json({ expires_in: '3500' });
    }
    if (path === '/oauth2/v3/userinfo') {
      return json({ error: 'insufficient_scope', error_description: 'Insufficient Permission' }, 403);
    }
    if (path === '/calendar/v3/calendars/primary') {
      return json({ error: { code: 403, message: 'Forbidden', errors: [{ reason: 'forbidden' }] } }, 403);
    }
    if (path === '/calendar/v3/calendars' && method === 'POST') {
      const b = body as Record<string, unknown>;
      const cal = { kind: 'calendar#calendar', id: CREATED_CAL, ...b };
      calendars.set(CREATED_CAL, cal);
      return json(cal);
    }
    if (path === '/calendar/v3/users/me/calendarList') {
      return json({ items: [...calendars.values()].map((c) => ({ ...c, accessRole: 'owner' })) });
    }
    const calMatch = /^\/calendar\/v3\/calendars\/([^/]+)(\/events(?:\/([^/]+))?)?$/.exec(path);
    if (calMatch) {
      const calId = decodeURIComponent(calMatch[1]!);
      const cal = calendars.get(calId);
      if (!cal) return json({ error: { code: 404, message: 'Not Found' } }, 404);
      if (!calMatch[2]) {
        if (method === 'GET') return json(cal);
        if (method === 'DELETE') {
          calendars.delete(calId);
          return new Response(null, { status: 204 });
        }
      }
      const eventId = calMatch[3];
      if (!eventId && method === 'POST') {
        const b = body as Record<string, unknown>;
        if (events.has(String(b.id))) {
          return json({ error: { code: 409, message: 'The requested identifier already exists.', errors: [{ reason: 'duplicate' }] } }, 409);
        }
        const ev = {
          ...b,
          status: 'confirmed',
          creator: { email: USER_EMAIL },
          organizer: { email: calId, self: true },
          start: normalizeTime(b.start as never),
          end: normalizeTime(b.end as never),
        };
        events.set(String(b.id), ev);
        return json(ev);
      }
      if (!eventId && method === 'GET') {
        const items = [...events.values()]
          .filter((e) => e.status !== 'cancelled' || url.searchParams.get('showDeleted') === 'true')
          .map((e) => (e.status === 'cancelled' ? { kind: 'calendar#event', id: e.id, status: 'cancelled' } : e));
        return json({ items });
      }
      if (eventId) {
        const existing = events.get(eventId);
        if (!existing) return json({ error: { code: 404, message: 'Not Found' } }, 404);
        if (method === 'GET') return json(existing);
        if (method === 'DELETE') {
          existing.status = 'cancelled';
          return new Response(null, { status: 204 });
        }
        if (method === 'PUT') {
          const b = body as Record<string, unknown>;
          const ev = {
            ...existing,
            ...b,
            status: b.status ?? existing.status,
            start: normalizeTime(b.start as never),
            end: normalizeTime(b.end as never),
          };
          events.set(eventId, ev);
          return json(ev);
        }
      }
    }
    return json({ error: { code: 400, message: `unhandled ${method} ${url}` } }, 400);
  });

  return { fetch, calls, calendars, events, revoked };
}

function deps(
  google: ReturnType<typeof fakeGoogle>,
  launchWebAuthFlow = launchWebAuthFlowMock(),
  permissionsContains = vi.fn().mockResolvedValue(false),
) {
  return {
    permissionsContains,
    launchWebAuthFlow: launchWebAuthFlow as unknown as SpikeDeps['launchWebAuthFlow'],
    getRedirectURL: (() => REDIRECT_URI) as SpikeDeps['getRedirectURL'],
    fetch: google.fetch as unknown as typeof globalThis.fetch,
    clientId: 'client-123.apps.googleusercontent.com',
    scopes: ['https://www.googleapis.com/auth/calendar.app.created'],
  };
}

const REVOKE = 'https://oauth2.googleapis.com/revoke';

function revokedTokens(google: ReturnType<typeof fakeGoogle>): string[] {
  return google.calls
    .filter((c) => c.url.href === REVOKE)
    .map((c) => new URLSearchParams(String(c.body)).get('token') ?? '');
}

function step(report: Awaited<ReturnType<typeof runGoogleSpike>>, name: string) {
  const found = report.steps.find((s) => s.step === name);
  if (!found) throw new Error(`step ${name} missing`);
  return found as { step: string; ok: boolean; status?: number; detail: Record<string, unknown> };
}

describe('runGoogleSpike', () => {
  test('fails early when clientId is empty without calling launchWebAuthFlow', async () => {
    const launchWebAuthFlow = launchWebAuthFlowMock();
    const fetch = vi.fn();
    const report = await runGoogleSpike({
      clientId: '',
      launchWebAuthFlow: launchWebAuthFlow as unknown as SpikeDeps['launchWebAuthFlow'],
      fetch: fetch as unknown as typeof globalThis.fetch,
    });
    expect(report.ok).toBe(false);
    expect(report.steps).toEqual([expect.objectContaining({ step: 'config', ok: false })]);
    expect(launchWebAuthFlow).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  test('runs all probes in order, exercises non-interactive renewal flags, and cleans up created calendar', async () => {
    const google = fakeGoogle();
    const launchWebAuthFlow = launchWebAuthFlowMock();
    const permissionsContains = vi.fn().mockResolvedValue(false);
    const report = await runGoogleSpike(deps(google, launchWebAuthFlow, permissionsContains));

    expect(report.ok).toBe(true);
    expect(report.hostPermissionCoversGoogle).toBe(false);
    expect(permissionsContains).toHaveBeenCalledWith({
      origins: ['https://www.googleapis.com/*', 'https://oauth2.googleapis.com/*'],
    });
    expect(report.steps.map((s) => s.step)).toEqual(STEPS);
    expect(report.scope).toBe('https://www.googleapis.com/auth/calendar.app.created');
    expect(report.redirectUri).toBe(REDIRECT_URI);

    // 1. interactive auth with account picker
    const first = launchWebAuthFlow.mock.calls[0]![0];
    expect(first.interactive).toBe(true);
    const authUrl = new URL(first.url);
    expect(authUrl.origin + authUrl.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(authUrl.searchParams.get('prompt')).toBe('select_account');
    expect(authUrl.searchParams.get('response_type')).toBe('token');
    expect(authUrl.searchParams.get('client_id')).toBe('client-123.apps.googleusercontent.com');
    expect(authUrl.searchParams.get('redirect_uri')).toBe(REDIRECT_URI);
    expect(step(report, 'interactive-auth').detail).toMatchObject({
      hasAccessToken: true,
      stateMatches: true,
      grantedScope: 'https://www.googleapis.com/auth/calendar.app.created',
      expiresIn: '3599',
    });

    // 2. calendar created in the user's time zone
    const create = google.calls.find((c) => c.method === 'POST' && c.url.pathname === '/calendar/v3/calendars')!;
    expect(create.auth).toBe(`Bearer ${TOKEN}`);
    expect(create.body).toMatchObject({
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      description: expect.stringContaining('open-canvas-spike-marker'),
    });
    // A leaked spike calendar must never match the real calendar's marker.
    expect((create.body as { description: string }).description).not.toContain('Created by open-canvas');
    expect(step(report, 'get-calendar').detail).toMatchObject({ hasMarker: true });
    expect(step(report, 'create-calendar').detail).toMatchObject({ id: CREATED_CAL });
    expect(step(report, 'list-calendars').detail).toMatchObject({ foundCreatedCalendar: true, calendarCount: 2 });

    // 5. client-set base32hex id with description, source and reminders
    const insert = google.calls.find((c) => c.method === 'POST' && c.url.pathname.endsWith('/events'))!;
    const insertBody = insert.body as Record<string, unknown>;
    expect(insertBody.id).toMatch(/^[0-9a-v]{5,1024}$/);
    expect(insertBody).toMatchObject({
      description: expect.any(String),
      source: { title: 'Canvas', url: expect.stringMatching(/^https:\/\//) },
      reminders: { useDefault: false, overrides: expect.any(Array) },
      extendedProperties: { private: expect.any(Object) },
    });
    expect(step(report, 'insert-event').detail).toMatchObject({ idKept: true, creatorEmail: 's***@gmail.com' });

    // 6. PUT then GET, recording what Google normalized
    const eventPath = `/calendar/v3/calendars/${encodeURIComponent(CREATED_CAL)}/events/${String(insertBody.id)}`;
    const roundtrip = google.calls.filter((c) => c.url.pathname === eventPath).map((c) => c.method);
    expect(roundtrip.slice(0, 2)).toEqual(['PUT', 'GET']);
    const changed = step(report, 'put-then-get-roundtrip').detail.changedByGoogle as Record<string, unknown>;
    expect(Object.keys(changed).sort()).toEqual(['end', 'start']);
    expect(changed.start).toMatchObject({ got: { dateTime: expect.stringMatching(/-06:00$/) } });

    // 7. duplicate insert
    expect(step(report, 'duplicate-insert-409')).toMatchObject({ ok: true, status: 409 });

    // 8. showDeleted list bounded by timeMin/timeMax; cancelled event is sparse
    const list = google.calls.find((c) => c.method === 'GET' && c.url.pathname.endsWith('/events'))!;
    expect(list.url.searchParams.get('showDeleted')).toBe('true');
    expect(list.url.searchParams.get('timeMin')).toEqual(expect.any(String));
    expect(list.url.searchParams.get('timeMax')).toEqual(expect.any(String));
    expect(step(report, 'delete-and-list-show-deleted').detail).toMatchObject({
      deleteStatus: 204,
      cancelledEventReturned: true,
      cancelledStatus: 'cancelled',
      cancelledFields: ['id', 'kind', 'status'],
      extendedPropertiesSurvive: false,
    });

    // 9. un-cancel by full update
    const uncancel = google.calls.filter((c) => c.method === 'PUT' && c.url.pathname === eventPath)[1]!;
    expect(uncancel.body).toMatchObject({ status: 'confirmed' });
    expect(step(report, 'uncancel-by-update').detail).toMatchObject({ returnedStatus: 'confirmed' });

    // 10. email probes: both endpoints asked; a 403 is a finding, not a failure
    expect(google.calls.some((c) => c.url.href === 'https://www.googleapis.com/oauth2/v3/userinfo')).toBe(true);
    expect(google.calls.some((c) => c.url.href === `${API}/calendars/primary`)).toBe(true);
    expect(step(report, 'email-probes')).toMatchObject({
      ok: true,
      detail: {
        revealedBy: ['event.creator'],
        email: 's***@gmail.com',
        userinfo: { status: 403, emailPresent: false },
        primaryCalendar: { status: 403, idIsEmail: false },
      },
    });

    // 11. only the calendar this run created is deleted, exactly once
    const calendarDeletes = google.calls.filter(
      (c) => c.method === 'DELETE' && /^\/calendar\/v3\/calendars\/[^/]+$/.test(c.url.pathname),
    );
    expect(calendarDeletes.map((c) => decodeURIComponent(c.url.pathname.split('/').pop()!))).toEqual([CREATED_CAL]);
    expect(google.calendars.has(OTHER_CAL)).toBe(true);
    expect(google.calendars.has(CREATED_CAL)).toBe(false);

    // 12. silent renewal flags, prompt=none and the login hint found above
    expect(launchWebAuthFlow).toHaveBeenCalledTimes(2);
    expect(launchWebAuthFlow).toHaveBeenLastCalledWith(
      expect.objectContaining({
        interactive: false,
        abortOnLoadForNonInteractive: false,
        timeoutMsForNonInteractive: 5000,
      }),
    );
    const silentUrl = new URL(launchWebAuthFlow.mock.calls[1]![0].url);
    expect(silentUrl.searchParams.get('prompt')).toBe('none');
    expect(silentUrl.searchParams.get('login_hint')).toBe(USER_EMAIL);
    expect(step(report, 'silent-renewal').detail).toMatchObject({ hasAccessToken: true, usedLoginHint: true });

    expect(step(report, 'silent-renewal').detail).toMatchObject({ sameTokenAsBefore: false });

    // 13. revoke both tokens, checking the renewed one in between
    const oauthCalls = google.calls.filter((c) => c.url.origin === 'https://oauth2.googleapis.com');
    expect(oauthCalls.map((c) => `${c.method} ${c.url.pathname}`)).toEqual([
      'POST /revoke',
      'GET /tokeninfo',
      'POST /revoke',
    ]);
    expect(revokedTokens(google)).toEqual([TOKEN, RENEWED_TOKEN]);
    expect(oauthCalls[1]!.url.searchParams.get('access_token')).toBe(RENEWED_TOKEN);
    expect(step(report, 'revoke-token')).toMatchObject({
      ok: true,
      status: 200,
      detail: {
        revocations: [
          { token: 'interactive', ok: true, status: 200, corsAllowed: true },
          { token: 'renewed', ok: true, status: 200, corsAllowed: true },
        ],
        renewedAfterFirstRevoke: { valid: true, status: 200 },
        revokingOneInvalidatedTheOther: false,
      },
    });

    // Token safety: no token, or any part of one, and no full email address.
    const text = JSON.stringify(report);
    expect(text).not.toContain('secret-token');
    expect(text).not.toContain('ya29');
    expect(text).not.toContain(USER_EMAIL);
  });

  test('still attempts DELETE /calendars/{id} in finally when a mid-spike probe fails', async () => {
    const google = fakeGoogle((call) => {
      if (call.method === 'POST' && call.url.pathname.endsWith('/events')) {
        throw new TypeError('Failed to fetch');
      }
      return undefined;
    });
    const report = await runGoogleSpike(deps(google));

    expect(report.ok).toBe(false);
    expect(report.steps.map((s) => s.step)).toEqual([
      'interactive-auth',
      'create-calendar',
      'get-calendar',
      'list-calendars',
      'insert-event',
      'cleanup-delete-calendar',
      'revoke-token',
    ]);
    expect(step(report, 'insert-event')).toMatchObject({ ok: false, detail: { error: 'Failed to fetch' } });
    expect(step(report, 'cleanup-delete-calendar')).toMatchObject({ ok: true, status: 204 });
    const deletes = google.calls.filter((c) => c.method === 'DELETE');
    expect(deletes.map((c) => c.url.href)).toEqual([`${API}/calendars/${encodeURIComponent(CREATED_CAL)}`]);
    expect(google.calendars.has(OTHER_CAL)).toBe(true);
    expect(google.calls.indexOf(deletes[0]!)).toBeLessThan(google.calls.findIndex((c) => c.url.href === REVOKE));
    expect(revokedTokens(google)).toEqual([TOKEN]);
  });

  test('stops without any Google API call when interactive sign-in is cancelled', async () => {
    const google = fakeGoogle();
    const launchWebAuthFlow = vi.fn().mockRejectedValue(new Error('The user did not approve access.'));
    const report = await runGoogleSpike(deps(google, launchWebAuthFlow));

    expect(report.ok).toBe(false);
    expect(report.steps).toEqual([
      { step: 'interactive-auth', ok: false, detail: { error: 'The user did not approve access.' } },
    ]);
    expect(google.fetch).not.toHaveBeenCalled();
  });

  test('records a failed silent renewal and still revokes the first token', async () => {
    const google = fakeGoogle();
    const report = await runGoogleSpike(deps(google, launchWebAuthFlowMock({ silentFails: true })));

    expect(report.steps.map((s) => s.step)).toEqual(STEPS);
    expect(step(report, 'silent-renewal')).toMatchObject({
      ok: false,
      detail: { error: 'User interaction required.' },
    });
    expect(revokedTokens(google)).toEqual([TOKEN]);
    expect(google.calls.some((c) => c.url.pathname === '/tokeninfo')).toBe(false);
    expect(step(report, 'revoke-token')).toMatchObject({
      ok: true,
      detail: { revocations: [{ token: 'interactive', ok: true }] },
    });
    expect(JSON.stringify(report)).not.toContain('ya29');
  });

  test('records a revoke blocked by CORS without failing the run silently', async () => {
    const google = fakeGoogle((call) => {
      if (call.url.origin === 'https://oauth2.googleapis.com') throw new TypeError('Failed to fetch');
      return undefined;
    });
    const report = await runGoogleSpike(deps(google));

    expect(report.ok).toBe(false);
    expect(step(report, 'revoke-token')).toMatchObject({
      ok: false,
      detail: {
        revocations: [
          { token: 'interactive', ok: false, corsAllowed: false, error: 'Failed to fetch' },
          { token: 'renewed', ok: false, corsAllowed: false, error: 'Failed to fetch' },
        ],
        renewedAfterFirstRevoke: { valid: null, error: 'Failed to fetch' },
        revokingOneInvalidatedTheOther: null,
      },
    });
  });

  test('retries the calendar delete in cleanup before revoking when delete-calendar fails', async () => {
    const google = fakeGoogle((call) => {
      if (call.method === 'DELETE' && call.url.href === `${API}/calendars/${encodeURIComponent(CREATED_CAL)}`) {
        return json({ error: { code: 500, message: 'Backend Error' } }, 500);
      }
      return undefined;
    });
    const report = await runGoogleSpike(deps(google));

    expect(report.ok).toBe(false);
    expect(report.steps.map((s) => s.step)).toEqual([...STEPS.slice(0, -1), 'cleanup-delete-calendar', 'revoke-token']);
    expect(step(report, 'delete-calendar')).toMatchObject({ ok: false, status: 500 });
    expect(step(report, 'cleanup-delete-calendar')).toMatchObject({ ok: false, status: 500 });
    const calendarDeletes = google.calls
      .map((c, i) => ({ c, i }))
      .filter(({ c }) => c.method === 'DELETE' && c.url.href === `${API}/calendars/${encodeURIComponent(CREATED_CAL)}`);
    expect(calendarDeletes).toHaveLength(2);
    const firstRevoke = google.calls.findIndex((c) => c.url.href === REVOKE);
    expect(calendarDeletes[1]!.i).toBeLessThan(firstRevoke);
    // The retry still carries a live (not yet revoked) token.
    expect(calendarDeletes[1]!.c.auth).toBe(`Bearer ${RENEWED_TOKEN}`);
  });

  test('email-probes records a thrown userinfo or primary fetch as a finding and the run continues', async () => {
    const google = fakeGoogle((call) => {
      if (call.url.pathname === '/oauth2/v3/userinfo' || call.url.pathname === '/calendar/v3/calendars/primary') {
        throw new TypeError('Failed to fetch');
      }
      return undefined;
    });
    const report = await runGoogleSpike(deps(google));

    expect(report.ok).toBe(true);
    expect(report.steps.map((s) => s.step)).toEqual(STEPS);
    expect(step(report, 'email-probes')).toMatchObject({
      ok: true,
      detail: {
        revealedBy: ['event.creator'],
        userinfo: { emailPresent: false, error: 'Failed to fetch' },
        primaryCalendar: { idIsEmail: false, error: 'Failed to fetch' },
      },
    });
  });

  test('records when revoking the first token also invalidates the renewed one', async () => {
    const google = fakeGoogle(undefined, { revokeCascades: true });
    const report = await runGoogleSpike(deps(google));

    expect(revokedTokens(google)).toEqual([TOKEN, RENEWED_TOKEN]);
    expect(step(report, 'revoke-token')).toMatchObject({
      ok: true,
      detail: {
        revocations: [
          { token: 'interactive', ok: true, status: 200 },
          { token: 'renewed', ok: false, status: 400 },
        ],
        renewedAfterFirstRevoke: { valid: false, status: 400 },
        revokingOneInvalidatedTheOther: true,
      },
    });
  });

  test('reports hostPermissionCoversGoogle so CORS results can be trusted or discounted', async () => {
    const report = await runGoogleSpike(deps(fakeGoogle(), launchWebAuthFlowMock(), vi.fn().mockResolvedValue(true)));
    expect(report.hostPermissionCoversGoogle).toBe(true);

    const unknown = await runGoogleSpike(
      deps(fakeGoogle(), launchWebAuthFlowMock(), vi.fn().mockRejectedValue(new Error('no permissions API'))),
    );
    expect(unknown.hostPermissionCoversGoogle).toBeNull();
  });

  test('redacts the access token wherever Google or the browser echoes it back', async () => {
    const google = fakeGoogle((call) => {
      if (call.method === 'GET' && call.url.pathname.endsWith('/calendarList')) {
        return json({ error: { code: 401, message: `Invalid Credentials for ${TOKEN}` } }, 401);
      }
      return undefined;
    });
    const report = await runGoogleSpike(deps(google));

    expect(step(report, 'list-calendars')).toMatchObject({
      ok: false,
      status: 401,
      detail: { error: { message: 'Invalid Credentials for [redacted]' } },
    });
    expect(JSON.stringify(report)).not.toContain(TOKEN);
  });
});
