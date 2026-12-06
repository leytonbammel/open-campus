import { browser, type Browser } from 'wxt/browser';
import { t } from '../strings';
import { GOOGLE_CLIENT_ID, GOOGLE_SCOPES, isGoogleConfigured } from './config';
import { fetchAccountEmail } from './google-api';

// Google sign-in for the background service worker: the OAuth implicit flow through
// launchWebAuthFlow, the access token in storage.session, silent renewal and revocation.
// Everything flow-specific stays in this module so the flow can be swapped later.
// Access tokens are never logged and never put in error messages.

export type GoogleAuthErrorCode =
  | 'not-configured'
  | 'cancelled'
  | 'workspace-blocked'
  | 'reconnect-required'
  | 'failed';

export class GoogleAuthError extends Error {
  constructor(
    public readonly code: GoogleAuthErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'GoogleAuthError';
  }
}

export interface SessionToken {
  accessToken: string;
  /** Epoch ms when Google stops accepting the token. */
  expiresAt: number;
}

const AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const TOKEN_KEY = 'googleAuthToken';
/** A token this close to expiry is renewed rather than handed to a request that may outlive it. */
const EXPIRY_MARGIN_MS = 60_000;
const SILENT_TIMEOUT_MS = 5000;
/** Best-effort: the redirect errors Google uses when a Workspace admin blocks the app. */
const WORKSPACE_BLOCKED_ERRORS = new Set(['admin_policy_enforced', 'org_internal']);
/**
 * The one scope a grant must include. Google's granular consent lets the user untick it, and the
 * granted list is not GOOGLE_SCOPES verbatim (`email` comes back as `.../auth/userinfo.email`, and
 * `openid` may be added), so only this scope is required.
 */
const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.app.created';

function authError(code: GoogleAuthErrorCode): GoogleAuthError {
  const { auth } = t.calendar;
  switch (code) {
    case 'not-configured':
      return new GoogleAuthError(code, auth.notConfigured);
    case 'cancelled':
      return new GoogleAuthError(code, `${auth.cancelled} ${auth.schoolAccountHint}`);
    case 'workspace-blocked':
      return new GoogleAuthError(code, auth.workspaceBlocked);
    case 'reconnect-required':
      return new GoogleAuthError(code, auth.reconnectRequired);
    case 'failed':
      return new GoogleAuthError(code, `${auth.failed} ${auth.schoolAccountHint}`);
  }
}

function randomState(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function buildAuthUrl(state: string, interactive: boolean, loginHint: string | null): string {
  const url = new URL(AUTH_ENDPOINT);
  url.searchParams.set('client_id', GOOGLE_CLIENT_ID);
  url.searchParams.set('response_type', 'token');
  url.searchParams.set('redirect_uri', browser.identity.getRedirectURL());
  url.searchParams.set('scope', GOOGLE_SCOPES.join(' '));
  url.searchParams.set('state', state);
  url.searchParams.set('prompt', interactive ? 'select_account' : 'none');
  if (loginHint) url.searchParams.set('login_hint', loginHint);
  return url.toString();
}

/** Reads the redirect's implicit-flow fragment (Google may also put an error in the query). */
function parseRedirect(responseUrl: string, expectedState: string, now: () => number): SessionToken {
  let url: URL;
  try {
    url = new URL(responseUrl);
  } catch {
    throw authError('failed');
  }
  const fragment = new URLSearchParams(url.hash.slice(1));
  const error = fragment.get('error') ?? url.searchParams.get('error');
  if (error !== null) {
    if (WORKSPACE_BLOCKED_ERRORS.has(error)) throw authError('workspace-blocked');
    if (error === 'access_denied') throw authError('cancelled');
    throw authError('failed');
  }
  if (fragment.get('state') !== expectedState) throw authError('failed');

  const accessToken = fragment.get('access_token');
  const expiresInSeconds = Number(fragment.get('expires_in'));
  if (!accessToken || !Number.isFinite(expiresInSeconds) || expiresInSeconds <= 0) {
    throw authError('failed');
  }
  const grantedScopes = (fragment.get('scope') ?? '').split(/\s+/);
  if (!grantedScopes.includes(CALENDAR_SCOPE)) {
    throw new GoogleAuthError('failed', t.calendar.auth.calendarScopeMissing);
  }
  return { accessToken, expiresAt: now() + expiresInSeconds * 1000 };
}

/** Runs one OAuth flow and stores the resulting token in storage.session. */
async function authorize(
  interactive: boolean,
  loginHint: string | null,
  now: () => number,
): Promise<SessionToken> {
  const state = randomState();
  const url = buildAuthUrl(state, interactive, loginHint);
  const details: Browser.identity.WebAuthFlowDetails = interactive
    ? { url, interactive: true }
    : {
        url,
        interactive: false,
        abortOnLoadForNonInteractive: false,
        timeoutMsForNonInteractive: SILENT_TIMEOUT_MS,
      };

  let responseUrl: string | undefined;
  try {
    responseUrl = await browser.identity.launchWebAuthFlow(details);
  } catch {
    // Chrome rejects when the user closes the window or the flow never redirects.
    throw authError('cancelled');
  }
  if (!responseUrl) throw authError('cancelled');

  const token = parseRedirect(responseUrl, state, now);
  // A silent renewal is for the hinted account, but `login_hint` is only a hint: Google could
  // answer for another signed-in account. Its token is checked and, unless it is the hinted
  // account's, never stored or used. An interactive sign-in's account is unknown until the caller
  // reads it and calls bindSessionTokenAccount.
  if (!interactive && loginHint) {
    const email = await fetchAccountEmail(token.accessToken);
    if (email === null || normalizeAccount(email) !== normalizeAccount(loginHint)) {
      throw authError('reconnect-required');
    }
  }
  const stored: StoredToken = loginHint ? { ...token, account: normalizeAccount(loginHint) } : token;
  await browser.storage.session.set({ [TOKEN_KEY]: stored });
  return token;
}

/** The session token plus the Google account it belongs to, when known. */
interface StoredToken extends SessionToken {
  account?: string;
}

function normalizeAccount(email: string): string {
  return email.trim().toLowerCase();
}

async function readSessionToken(): Promise<StoredToken | null> {
  const stored: unknown = (await browser.storage.session.get(TOKEN_KEY))[TOKEN_KEY];
  if (typeof stored !== 'object' || stored === null) return null;
  const { accessToken, expiresAt, account } = stored as Record<string, unknown>;
  if (typeof accessToken !== 'string' || !accessToken) return null;
  if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt)) return null;
  return typeof account === 'string' && account ? { accessToken, expiresAt, account } : { accessToken, expiresAt };
}

/**
 * Records which Google account the stored token belongs to (after an interactive sign-in, once the
 * caller knows the email). Does nothing if the stored token is no longer `accessToken`.
 */
export async function bindSessionTokenAccount(accessToken: string, email: string): Promise<void> {
  const cached = await readSessionToken();
  if (cached?.accessToken !== accessToken) return;
  const bound: StoredToken = { ...cached, account: normalizeAccount(email) };
  await browser.storage.session.set({ [TOKEN_KEY]: bound });
}

/**
 * Interactive sign-in. Opens a Google window, so call it only from an explicit user action
 * (the "Connect Google Calendar" button); background paths use getValidAccessToken.
 */
export async function connectGoogle(now: () => number = Date.now): Promise<SessionToken> {
  if (!isGoogleConfigured()) throw authError('not-configured');
  return authorize(true, null, now);
}

/**
 * The stored token while it has more than a minute left, otherwise a silently renewed one.
 * With a `loginHint`, a stored token is used only if it is bound to that account (an unbound or
 * other account's token is renewed for the hinted account instead), and a renewed token is used
 * only once /oauth2/v3/userinfo confirms it is that account's, so a token from a different
 * sign-in never reaches that account's calendar. Never opens a sign-in window: if silent renewal
 * or that check fails, the token is cleared and this throws 'reconnect-required'.
 */
export async function getValidAccessToken(
  loginHint: string | null = null,
  now: () => number = Date.now,
): Promise<string> {
  if (!isGoogleConfigured()) throw authError('not-configured');
  const cached = await readSessionToken();
  const forAccount = loginHint === null || cached?.account === normalizeAccount(loginHint);
  if (cached && forAccount && cached.expiresAt - now() > EXPIRY_MARGIN_MS) return cached.accessToken;

  try {
    return (await authorize(false, loginHint, now)).accessToken;
  } catch {
    await clearSessionToken();
    throw authError('reconnect-required');
  }
}

export async function clearSessionToken(): Promise<void> {
  await browser.storage.session.remove(TOKEN_KEY);
}

/**
 * Revokes the grant (the given token, or the stored one) and clears the stored token.
 * One call is enough: tokens renewed silently share the grant. Revocation is best-effort
 * (an unrevoked token expires within the hour), so failures are ignored, and the local
 * token is cleared whatever happens.
 */
export async function revokeGoogleToken(token?: string | null): Promise<void> {
  try {
    const accessToken = token ?? (await readSessionToken())?.accessToken;
    if (!accessToken) return;
    const request: RequestInit = {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: accessToken }).toString(),
    };
    try {
      await fetch(REVOKE_URL, request);
    } catch {
      // Most likely CORS; an opaque no-cors POST still reaches Google.
      await fetch(REVOKE_URL, { ...request, mode: 'no-cors' });
    }
  } catch {
    // Best-effort; see above.
  } finally {
    await clearSessionToken();
  }
}
