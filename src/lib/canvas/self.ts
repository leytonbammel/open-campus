import { CanvasApiError, canvasFetch, type CanvasRequestOptions } from './api';

// Remembered per origin for this runtime lifetime only. Web storage could outlive a logout, SSO
// switch, masquerade or session restore and so pair one user's cache key with another user's session.
const selfIdByOrigin = new Map<string, string>();
const inFlightByOrigin = new Map<string, Promise<string>>();

async function fetchSelfId(options?: CanvasRequestOptions): Promise<string> {
  const { data } = options
    ? await canvasFetch<unknown>('/api/v1/users/self', options)
    : await canvasFetch<unknown>('/api/v1/users/self');
  const id = typeof data === 'object' && data !== null ? (data as { id?: unknown }).id : undefined;
  if (!(typeof id === 'number' && Number.isFinite(id)) && !(typeof id === 'string' && id !== '')) {
    throw new CanvasApiError(0, 'invalid-self');
  }
  return String(id);
}

/** The signed-in Canvas user's id for `origin`, fetched once per runtime lifetime. Concurrent callers share a request. */
export function getSelfId(options?: CanvasRequestOptions): Promise<string> {
  const key = options?.origin ?? location.origin;
  const cachedId = selfIdByOrigin.get(key);
  if (cachedId !== undefined) return Promise.resolve(cachedId);

  let promise = inFlightByOrigin.get(key);
  if (!promise) {
    promise = fetchSelfId(options)
      .then((id) => {
        selfIdByOrigin.set(key, id);
        return id;
      })
      .finally(() => {
        inFlightByOrigin.delete(key);
      });
    inFlightByOrigin.set(key, promise);
  }
  return promise;
}
