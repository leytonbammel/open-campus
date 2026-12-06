import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { GOOGLE_SCOPES } from '../../../src/lib/calendar/config';
import {
  GoogleAuthError,
  bindSessionTokenAccount,
  clearSessionToken,
  connectGoogle,
  getValidAccessToken,
  revokeGoogleToken,
  type GoogleAuthErrorCode,
} from '../../../src/lib/calendar/google-auth';
import { t } from '../../../src/lib/strings';

// The real client id comes from .env.local, so pin it for deterministic tests.
const config = vi.hoisted(() => ({ clientId: 'test-client.apps.googleusercontent.com' }));
vi.mock('../../../src/lib/calendar/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/lib/calendar/config')>();
  return {
    ...actual,
    GOOGLE_CLIENT_ID: 'test-client.apps.googleusercontent.com',
    isGoogleConfigured: () => config.clientId.trim().length > 0,
  };
});

const CLIENT_ID = 'test-client.apps.googleusercontent.com';
const REDIRECT_URI = 'https://oohcmdmlcoggkohklgnkcheofnnllnfe.chromiumapp.org/';
const TOKEN = 'ya29.interactive-secret-token';
const RENEWED = 'ya29.renewed-secret-token';
const EMAIL = 'student@gmail.com';
const NOW = 1_800_000_000_000;
const now = () => NOW;
const TOKEN_KEY = 'googleAuthToken';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const USERINFO_URL = 'https://www.googleapis.com/oauth2/v3/userinfo';
const HINT =
  "If you're using a school account, your school may block this app — try a personal Google account.";

type FlowDetails = {
  url: string;
  interactive?: boolean;
  abortOnLoadForNonInteractive?: boolean;
  timeoutMsForNonInteractive?: number;
};
type Responder = (authUrl: URL, details: FlowDetails) => string | undefined | Promise<string | undefined>;

/** A Google redirect carrying the implicit-flow fragment, echoing the request's state by default. */
function grantRedirect(authUrl: URL, fields: Record<string, string>, state = authUrl.searchParams.get('state')) {
  const fragment = new URLSearchParams({ ...fields, ...(state === null ? {} : { state }) });
  return `${REDIRECT_URI}#${fragment.toString()}`;
}

function tokenResponder(token: string, expiresIn = '3599'): Responder {
  return (authUrl) =>
    grantRedirect(authUrl, {
      access_token: token,
      token_type: 'Bearer',
      expires_in: expiresIn,
      scope: GOOGLE_SCOPES.join(' '),
    });
}

let launch: ReturnType<typeof mockLaunch>;
/** What /oauth2/v3/userinfo answers (the account a silently renewed token belongs to). */
let userinfo: { status: number; body: Record<string, unknown> };
let userinfoFetch: ReturnType<typeof vi.fn>;

function mockLaunch(responder: Responder) {
  return vi
    .spyOn(fakeBrowser.identity, 'launchWebAuthFlow')
    .mockImplementation(async (details: FlowDetails) => responder(new URL(details.url), details));
}

function lastFlow(): { details: FlowDetails; url: URL } {
  const details = launch.mock.calls.at(-1)![0] as FlowDetails;
  return { details, url: new URL(details.url) };
}

async function sessionToken() {
  return (await fakeBrowser.storage.session.get(TOKEN_KEY))[TOKEN_KEY];
}

async function expectAuthError(promise: Promise<unknown>, code: GoogleAuthErrorCode): Promise<GoogleAuthError> {
  const err = await promise.then(
    () => {
      throw new Error(`expected GoogleAuthError(${code}) but the call resolved`);
    },
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(GoogleAuthError);
  expect((err as GoogleAuthError).code).toBe(code);
  expect((err as GoogleAuthError).message).not.toContain(TOKEN);
  expect((err as GoogleAuthError).message).not.toContain(RENEWED);
  return err as GoogleAuthError;
}

beforeEach(() => {
  fakeBrowser.reset();
  config.clientId = CLIENT_ID;
  vi.spyOn(fakeBrowser.identity, 'getRedirectURL').mockReturnValue(REDIRECT_URI);
  launch = mockLaunch(tokenResponder(TOKEN));
  userinfo = { status: 200, body: { email: EMAIL } };
  userinfoFetch = vi.fn(async (input: RequestInfo | URL) => {
    if (String(input) !== USERINFO_URL) throw new TypeError('unexpected fetch');
    return new Response(JSON.stringify(userinfo.body), { status: userinfo.status });
  });
  vi.stubGlobal('fetch', userinfoFetch);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('scopes', () => {
  test('GOOGLE_SCOPES requests calendar.app.created plus the non-sensitive email scope', () => {
    expect(GOOGLE_SCOPES).toEqual(['https://www.googleapis.com/auth/calendar.app.created', 'email']);
  });
});

describe('connectGoogle', () => {
  test('connectGoogle runs interactive launchWebAuthFlow with prompt=select_account, scope=GOOGLE_SCOPES.join(" "), validates state, and stores token ONLY in storage.session', async () => {
    await fakeBrowser.storage.local.set({ unrelated: 'local-value' });
    await fakeBrowser.storage.sync.set({ unrelatedSync: 'sync-value' });

    const session = await connectGoogle(now);

    expect(session).toEqual({ accessToken: TOKEN, expiresAt: NOW + 3599 * 1000 });
    expect(launch).toHaveBeenCalledTimes(1);
    const { details, url } = lastFlow();
    expect(details).toEqual({ url: details.url, interactive: true });
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(url.searchParams.get('client_id')).toBe(CLIENT_ID);
    expect(url.searchParams.get('response_type')).toBe('token');
    expect(url.searchParams.get('redirect_uri')).toBe(REDIRECT_URI);
    expect(url.searchParams.get('scope')).toBe(
      'https://www.googleapis.com/auth/calendar.app.created email',
    );
    expect(url.searchParams.get('scope')).toBe(GOOGLE_SCOPES.join(' '));
    expect(url.searchParams.get('prompt')).toBe('select_account');
    expect(url.searchParams.get('state')).toMatch(/^[0-9a-f]{32}$/);
    expect(url.searchParams.has('login_hint')).toBe(false);

    expect(await sessionToken()).toEqual({ accessToken: TOKEN, expiresAt: NOW + 3599 * 1000 });
    const local = await fakeBrowser.storage.local.get(null);
    const sync = await fakeBrowser.storage.sync.get(null);
    expect(local).toEqual({ unrelated: 'local-value' });
    expect(sync).toEqual({ unrelatedSync: 'sync-value' });
    expect(JSON.stringify(local)).not.toContain(TOKEN);
    expect(JSON.stringify(sync)).not.toContain(TOKEN);
  });

  test('uses a fresh random state for every sign-in', async () => {
    await connectGoogle(now);
    await connectGoogle(now);

    const states = launch.mock.calls.map((call) => new URL((call[0] as FlowDetails).url).searchParams.get('state'));
    expect(states).toHaveLength(2);
    expect(states[0]).not.toBe(states[1]);
  });

  test('connectGoogle rejects mismatched OAuth state with GoogleAuthError("failed")', async () => {
    launch.mockImplementation(async (details: FlowDetails) =>
      grantRedirect(new URL(details.url), { access_token: TOKEN, expires_in: '3599' }, 'attacker-state'),
    );
    const err = await expectAuthError(connectGoogle(now), 'failed');
    expect(err.message).toBe(`${t.calendar.auth.failed} ${HINT}`);

    // A redirect that drops state entirely is rejected the same way.
    launch.mockImplementation(async (details: FlowDetails) =>
      grantRedirect(new URL(details.url), { access_token: TOKEN, expires_in: '3599' }, null),
    );
    await expectAuthError(connectGoogle(now), 'failed');

    expect(await sessionToken()).toBeUndefined();
  });

  test('rejects a grant without an access token or a usable expires_in as failed', async () => {
    launch.mockImplementation(async (details: FlowDetails) =>
      grantRedirect(new URL(details.url), { token_type: 'Bearer', expires_in: '3599' }),
    );
    await expectAuthError(connectGoogle(now), 'failed');

    launch.mockImplementation(async (details: FlowDetails) =>
      grantRedirect(new URL(details.url), { access_token: TOKEN, expires_in: 'soon' }),
    );
    await expectAuthError(connectGoogle(now), 'failed');

    expect(await sessionToken()).toBeUndefined();
  });

  test('rejects an interactive grant without the calendar scope (granular consent) and stores nothing', async () => {
    for (const scope of ['email https://www.googleapis.com/auth/userinfo.email openid', '']) {
      launch.mockImplementation(async (details: FlowDetails) =>
        grantRedirect(new URL(details.url), { access_token: TOKEN, token_type: 'Bearer', expires_in: '3599', scope }),
      );

      const err = await expectAuthError(connectGoogle(now), 'failed');

      expect(err.message, scope).toBe(t.calendar.auth.calendarScopeMissing);
      expect(err.message).toBe(
        'Allow access to Google Calendar to sync. Connect again and keep the calendar box ticked.',
      );
      expect(await sessionToken(), scope).toBeUndefined();
    }
  });

  test('accepts a grant whose scope list Google expanded (userinfo.email, openid) as long as it has the calendar scope', async () => {
    launch.mockImplementation(async (details: FlowDetails) =>
      grantRedirect(new URL(details.url), {
        access_token: TOKEN,
        token_type: 'Bearer',
        expires_in: '3599',
        scope:
          'https://www.googleapis.com/auth/userinfo.email openid https://www.googleapis.com/auth/calendar.app.created',
      }),
    );

    expect(await connectGoogle(now)).toEqual({ accessToken: TOKEN, expiresAt: NOW + 3599 * 1000 });
    expect(await sessionToken()).toEqual({ accessToken: TOKEN, expiresAt: NOW + 3599 * 1000 });
  });

  test('connectGoogle best-effort classifies admin_policy_enforced / org_internal as workspace-blocked, and access_denied / window-close / no-redirect as cancelled', async () => {
    const cases: Array<{ name: string; responder: Responder; code: GoogleAuthErrorCode; message: string }> = [
      {
        name: 'admin_policy_enforced',
        responder: (u) => grantRedirect(u, { error: 'admin_policy_enforced' }),
        code: 'workspace-blocked',
        message: t.calendar.auth.workspaceBlocked,
      },
      {
        name: 'org_internal',
        responder: (u) => grantRedirect(u, { error: 'org_internal' }),
        code: 'workspace-blocked',
        message: t.calendar.auth.workspaceBlocked,
      },
      {
        name: 'access_denied (user clicked Cancel)',
        responder: (u) => grantRedirect(u, { error: 'access_denied' }),
        code: 'cancelled',
        message: `${t.calendar.auth.cancelled} ${HINT}`,
      },
      {
        name: 'window closed (Chrome rejects)',
        responder: () => Promise.reject(new Error('The user did not approve access.')),
        code: 'cancelled',
        message: `${t.calendar.auth.cancelled} ${HINT}`,
      },
      {
        name: 'no redirect URL',
        responder: () => undefined,
        code: 'cancelled',
        message: `${t.calendar.auth.cancelled} ${HINT}`,
      },
      {
        name: 'other OAuth error',
        responder: (u) => grantRedirect(u, { error: 'invalid_scope' }),
        code: 'failed',
        message: `${t.calendar.auth.failed} ${HINT}`,
      },
    ];

    for (const c of cases) {
      launch.mockImplementation(async (details: FlowDetails) => c.responder(new URL(details.url), details));
      const err = await expectAuthError(connectGoogle(now), c.code);
      expect(err.message, c.name).toBe(c.message);
    }
    expect(t.calendar.auth.schoolAccountHint).toBe(HINT);
    expect(await sessionToken()).toBeUndefined();
  });

  test('throws not-configured without opening a sign-in window when no client id is built in', async () => {
    config.clientId = '  ';

    const err = await expectAuthError(connectGoogle(now), 'not-configured');

    expect(err.message).toBe(t.calendar.auth.notConfigured);
    expect(launch).not.toHaveBeenCalled();
  });
});

describe('getValidAccessToken', () => {
  test('getValidAccessToken returns cached session token while >60s before expiry without calling launchWebAuthFlow', async () => {
    await fakeBrowser.storage.session.set({
      [TOKEN_KEY]: { accessToken: TOKEN, expiresAt: NOW + 60_001, account: EMAIL },
    });

    expect(await getValidAccessToken(EMAIL, now)).toBe(TOKEN);
    expect(await getValidAccessToken(' Student@Gmail.com ', now)).toBe(TOKEN);
    expect(await getValidAccessToken(null, now)).toBe(TOKEN);
    expect(launch).not.toHaveBeenCalled();
  });

  test("getValidAccessToken('a@x') with a cached token for b@x (or an unbound one) does not return it", async () => {
    launch.mockImplementation(async (details: FlowDetails) => tokenResponder(RENEWED)(new URL(details.url), details));
    userinfo.body = { email: 'a@x.com' };
    await fakeBrowser.storage.session.set({
      [TOKEN_KEY]: { accessToken: TOKEN, expiresAt: NOW + 3_600_000, account: 'b@x.com' },
    });

    expect(await getValidAccessToken('a@x.com', now)).toBe(RENEWED);
    expect(lastFlow().url.searchParams.get('login_hint')).toBe('a@x.com');
    expect(await sessionToken()).toEqual({ accessToken: RENEWED, expiresAt: NOW + 3599 * 1000, account: 'a@x.com' });

    // An interactive sign-in's token is unbound until its account is known.
    await fakeBrowser.storage.session.set({ [TOKEN_KEY]: { accessToken: TOKEN, expiresAt: NOW + 3_600_000 } });
    expect(await getValidAccessToken('a@x.com', now)).toBe(RENEWED);
    expect(launch).toHaveBeenCalledTimes(2);
  });

  test('bindSessionTokenAccount binds the stored token only when it is still the given token', async () => {
    await fakeBrowser.storage.session.set({ [TOKEN_KEY]: { accessToken: TOKEN, expiresAt: NOW + 3_600_000 } });
    await bindSessionTokenAccount('some-other-token', EMAIL);
    expect(await sessionToken()).toEqual({ accessToken: TOKEN, expiresAt: NOW + 3_600_000 });

    await bindSessionTokenAccount(TOKEN, ' Student@Gmail.com');
    expect(await sessionToken()).toEqual({ accessToken: TOKEN, expiresAt: NOW + 3_600_000, account: EMAIL });
    expect(await getValidAccessToken(EMAIL, now)).toBe(TOKEN);
    expect(launch).not.toHaveBeenCalled();
  });

  test('getValidAccessToken silently renews with interactive: false, abortOnLoadForNonInteractive: false, timeoutMsForNonInteractive: 5000, prompt=none and login_hint when missing or within 60s of expiry', async () => {
    launch.mockImplementation(async (details: FlowDetails) => tokenResponder(RENEWED)(new URL(details.url), details));

    // Missing token.
    expect(await getValidAccessToken(EMAIL, now)).toBe(RENEWED);
    expect(launch).toHaveBeenCalledTimes(1);
    let { details, url } = lastFlow();
    expect(details).toEqual({
      url: details.url,
      interactive: false,
      abortOnLoadForNonInteractive: false,
      timeoutMsForNonInteractive: 5000,
    });
    expect(url.searchParams.get('prompt')).toBe('none');
    expect(url.searchParams.get('login_hint')).toBe(EMAIL);
    expect(url.searchParams.get('scope')).toBe(GOOGLE_SCOPES.join(' '));
    expect(url.searchParams.get('response_type')).toBe('token');
    expect(await sessionToken()).toEqual({ accessToken: RENEWED, expiresAt: NOW + 3599 * 1000, account: EMAIL });

    // Exactly 60s before expiry counts as expiring.
    await fakeBrowser.storage.session.set({ [TOKEN_KEY]: { accessToken: TOKEN, expiresAt: NOW + 60_000 } });
    expect(await getValidAccessToken(EMAIL, now)).toBe(RENEWED);
    expect(launch).toHaveBeenCalledTimes(2);
    ({ details, url } = lastFlow());
    expect(details.interactive).toBe(false);
    expect(url.searchParams.get('prompt')).toBe('none');
    expect(url.searchParams.get('login_hint')).toBe(EMAIL);

    // Already expired, and no login hint known: no login_hint param.
    await fakeBrowser.storage.session.set({ [TOKEN_KEY]: { accessToken: TOKEN, expiresAt: NOW - 1 } });
    expect(await getValidAccessToken(null, now)).toBe(RENEWED);
    expect(launch).toHaveBeenCalledTimes(3);
    ({ url } = lastFlow());
    expect(url.searchParams.has('login_hint')).toBe(false);
  });

  test('a silently renewed token is checked against the account: another account, no email or a failed lookup discards it as reconnect-required', async () => {
    launch.mockImplementation(async (details: FlowDetails) => tokenResponder(RENEWED)(new URL(details.url), details));
    const cases: Array<{ name: string; reply: typeof userinfo }> = [
      { name: 'another account', reply: { status: 200, body: { email: 'sibling@gmail.com' } } },
      { name: 'no email', reply: { status: 200, body: { sub: '123' } } },
      { name: 'empty email', reply: { status: 200, body: { email: '' } } },
      { name: 'lookup rejected', reply: { status: 401, body: { error: 'invalid_token' } } },
    ];
    for (const c of cases) {
      await fakeBrowser.storage.session.set({ [TOKEN_KEY]: { accessToken: TOKEN, expiresAt: NOW + 30_000 } });
      userinfo = c.reply;
      const err = await expectAuthError(getValidAccessToken(EMAIL, now), 'reconnect-required');
      expect(err.message, c.name).toBe(t.calendar.auth.reconnectRequired);
      expect(await sessionToken(), c.name).toBeUndefined();
    }
    // The lookup used the renewed token.
    for (const [, init] of userinfoFetch.mock.calls as Array<[string, RequestInit]>) {
      expect(new Headers(init.headers).get('Authorization')).toBe(`Bearer ${RENEWED}`);
    }
    expect(userinfoFetch).toHaveBeenCalledTimes(cases.length);

    // The same account (case and spacing aside) is accepted and stored.
    userinfo = { status: 200, body: { email: ' Student@Gmail.com' } };
    expect(await getValidAccessToken(EMAIL, now)).toBe(RENEWED);
    expect(await sessionToken()).toEqual({ accessToken: RENEWED, expiresAt: NOW + 3599 * 1000, account: EMAIL });
  });

  test('treats a malformed stored session value as missing and renews', async () => {
    await fakeBrowser.storage.session.set({ [TOKEN_KEY]: { accessToken: 42, expiresAt: 'later' } });
    launch.mockImplementation(async (details: FlowDetails) => tokenResponder(RENEWED)(new URL(details.url), details));

    expect(await getValidAccessToken(EMAIL, now)).toBe(RENEWED);
    expect(launch).toHaveBeenCalledTimes(1);
  });

  test('getValidAccessToken clears session token and throws reconnect-required without ever opening interactive login when silent renewal fails', async () => {
    const failures: Array<{ name: string; responder: Responder }> = [
      { name: 'launch rejects', responder: () => Promise.reject(new Error('User interaction required.')) },
      { name: 'interaction_required', responder: (u) => grantRedirect(u, { error: 'interaction_required' }) },
      { name: 'no redirect', responder: () => undefined },
      {
        name: 'state mismatch',
        responder: (u) => grantRedirect(u, { access_token: RENEWED, expires_in: '3599' }, 'wrong'),
      },
      {
        name: 'calendar scope missing',
        responder: (u) =>
          grantRedirect(u, {
            access_token: RENEWED,
            expires_in: '3599',
            scope: 'https://www.googleapis.com/auth/userinfo.email openid',
          }),
      },
    ];

    for (const f of failures) {
      await fakeBrowser.storage.session.set({ [TOKEN_KEY]: { accessToken: TOKEN, expiresAt: NOW + 30_000 } });
      launch.mockImplementation(async (details: FlowDetails) => f.responder(new URL(details.url), details));

      const err = await expectAuthError(getValidAccessToken(EMAIL, now), 'reconnect-required');

      expect(err.message, f.name).toBe(t.calendar.auth.reconnectRequired);
      expect(await sessionToken(), f.name).toBeUndefined();
    }
    expect(launch).toHaveBeenCalledTimes(failures.length);
    for (const call of launch.mock.calls) {
      const details = call[0] as FlowDetails;
      expect(details.interactive).toBe(false);
      expect(new URL(details.url).searchParams.get('prompt')).toBe('none');
    }
  });

  test('throws not-configured without any auth flow when no client id is built in', async () => {
    config.clientId = '';

    await expectAuthError(getValidAccessToken(EMAIL, now), 'not-configured');
    expect(launch).not.toHaveBeenCalled();
  });
});

describe('clearSessionToken', () => {
  test('removes only the session token', async () => {
    await fakeBrowser.storage.session.set({ [TOKEN_KEY]: { accessToken: TOKEN, expiresAt: NOW + 3_600_000 } });
    await fakeBrowser.storage.local.set({ keep: 1 });

    await clearSessionToken();

    expect(await fakeBrowser.storage.session.get(null)).toEqual({});
    expect(await fakeBrowser.storage.local.get(null)).toEqual({ keep: 1 });
  });
});

describe('revokeGoogleToken', () => {
  const expectedBody = `token=${encodeURIComponent(TOKEN)}`;

  test('revokeGoogleToken POSTs to https://oauth2.googleapis.com/revoke and clears storage.session even if fetch rejects', async () => {
    await fakeBrowser.storage.session.set({ [TOKEN_KEY]: { accessToken: TOKEN, expiresAt: NOW + 3_600_000 } });
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit): Promise<Response> => {
      throw new TypeError('Failed to fetch');
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(revokeGoogleToken(TOKEN)).resolves.toBeUndefined();

    // CORS-mode attempt, then the opaque no-cors fallback; both are form-urlencoded POSTs.
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [firstUrl, first] = fetchMock.mock.calls[0]!;
    expect(String(firstUrl)).toBe(REVOKE_URL);
    expect(first).toMatchObject({
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: expectedBody,
    });
    expect(first?.mode).toBeUndefined();
    const [secondUrl, second] = fetchMock.mock.calls[1]!;
    expect(String(secondUrl)).toBe(REVOKE_URL);
    expect(second).toMatchObject({
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: expectedBody,
    });
    expect(await sessionToken()).toBeUndefined();
  });

  test('makes one revoke call when it succeeds, ignoring a non-OK response, and clears storage.session', async () => {
    await fakeBrowser.storage.session.set({ [TOKEN_KEY]: { accessToken: TOKEN, expiresAt: NOW + 3_600_000 } });
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ error: 'invalid_token' }), { status: 400 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await revokeGoogleToken(TOKEN);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ method: 'POST', body: expectedBody });
    expect(await sessionToken()).toBeUndefined();
  });

  test('revokes the stored session token when no token is passed', async () => {
    await fakeBrowser.storage.session.set({ [TOKEN_KEY]: { accessToken: TOKEN, expiresAt: NOW - 1 } });
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response('{}'));
    vi.stubGlobal('fetch', fetchMock);

    await revokeGoogleToken();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]![0])).toBe(REVOKE_URL);
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ body: expectedBody });
    expect(await sessionToken()).toBeUndefined();
  });

  test('makes no request when there is no token anywhere', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response('{}'));
    vi.stubGlobal('fetch', fetchMock);

    await expect(revokeGoogleToken(null)).resolves.toBeUndefined();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(await sessionToken()).toBeUndefined();
  });
});
