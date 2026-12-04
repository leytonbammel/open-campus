import { CanvasApiError, canvasFetch } from './api';

const SELF_KEY = 'oc:self';

let inFlight: Promise<string> | null = null;

function readStoredId(): string | null {
  try {
    const stored: unknown = JSON.parse(sessionStorage.getItem(SELF_KEY) ?? 'null');
    if (typeof stored !== 'object' || stored === null) return null;
    const { origin, id } = stored as { origin?: unknown; id?: unknown };
    return origin === location.origin && typeof id === 'string' && id !== '' ? id : null;
  } catch {
    return null;
  }
}

async function fetchSelfId(): Promise<string> {
  const { data } = await canvasFetch<unknown>('/api/v1/users/self');
  const id = typeof data === 'object' && data !== null ? (data as { id?: unknown }).id : undefined;
  if (!(typeof id === 'number' && Number.isFinite(id)) && !(typeof id === 'string' && id !== '')) {
    throw new CanvasApiError(0, 'invalid-self');
  }
  const value = String(id);
  try {
    sessionStorage.setItem(SELF_KEY, JSON.stringify({ origin: location.origin, id: value }));
  } catch {
    // Storage unavailable: the id is still correct for this call.
  }
  return value;
}

/** The signed-in Canvas user's id on this origin. Concurrent callers share one request. */
export function getSelfId(): Promise<string> {
  const stored = readStoredId();
  if (stored) return Promise.resolve(stored);
  inFlight ??= fetchSelfId().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

/** Forgets the remembered user on login pages, so the next user on this tab is looked up fresh. */
export function clearSelfIfLoginPage(url: URL): void {
  if (!url.pathname.startsWith('/login')) return;
  try {
    sessionStorage.removeItem(SELF_KEY);
  } catch {
    // Storage unavailable: nothing is remembered.
  }
}
