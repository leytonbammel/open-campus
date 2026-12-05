import { CanvasApiError, canvasFetch } from './api';

// Remembered for this page load only. Web storage could outlive a logout, SSO switch, masquerade or
// session restore and so pair one user's cache key with another user's session.
let selfId: string | null = null;
let inFlight: Promise<string> | null = null;

async function fetchSelfId(): Promise<string> {
  const { data } = await canvasFetch<unknown>('/api/v1/users/self');
  const id = typeof data === 'object' && data !== null ? (data as { id?: unknown }).id : undefined;
  if (!(typeof id === 'number' && Number.isFinite(id)) && !(typeof id === 'string' && id !== '')) {
    throw new CanvasApiError(0, 'invalid-self');
  }
  return String(id);
}

/** The signed-in Canvas user's id, fetched once per page load. Concurrent callers share a request. */
export function getSelfId(): Promise<string> {
  if (selfId !== null) return Promise.resolve(selfId);
  inFlight ??= fetchSelfId()
    .then((id) => {
      selfId = id;
      return id;
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}
