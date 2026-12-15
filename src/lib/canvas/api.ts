const API_PREFIX = '/api/v1/';
const LOW_REMAINING = 50;
const SLOW_DOWN_MS = 1000;
const RATE_LIMIT_RETRY_MS = 2000;
const MAX_ATTEMPTS = 3;

export interface CanvasRequestOptions {
  /** Target Canvas origin (e.g. 'https://school.instructure.com'). Defaults to `location.origin`. */
  origin?: string;
  /** Fetch credentials mode. Defaults to 'same-origin'; pass 'include' from the service worker. */
  credentials?: RequestCredentials;
}

/** A failed Canvas API request. Messages never include response bodies: they can hold grades. */
export class CanvasApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = 'CanvasApiError';
  }
}

// Per-origin rate-limit slowdown flag set when Canvas reports a nearly empty bucket.
const slowDownByOrigin = new Map<string, boolean>();

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Returns the `rel="next"` URL from a Link header, or null. */
export function parseLinkNext(link: string | null): string | null {
  if (!link) return null;
  for (const match of link.matchAll(/<([^>]*)>([^<]*)/g)) {
    const rel = /;\s*rel\s*=\s*"?([^";,]*)"?/i.exec(match[2]!)?.[1];
    if (rel?.split(/\s+/).includes('next')) return match[1]!;
  }
  return null;
}

function resolveBaseOrigin(origin?: string): string {
  if (origin === undefined) return location.origin;
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    throw new CanvasApiError(0, 'cross-origin');
  }
  if (
    parsed.protocol !== 'https:' ||
    parsed.origin !== origin ||
    parsed.username !== '' ||
    parsed.password !== ''
  ) {
    throw new CanvasApiError(0, 'cross-origin');
  }
  return parsed.origin;
}

/** Accepts `/api/v1/...` paths or full URLs on `baseOrigin`; anything else is refused. */
function resolveSameOrigin(path: string, baseOrigin: string): string {
  if (path.startsWith(API_PREFIX)) return baseOrigin + path;
  let url: URL;
  try {
    url = new URL(path);
  } catch {
    throw new CanvasApiError(0, 'cross-origin');
  }
  if (url.origin !== baseOrigin) throw new CanvasApiError(0, 'cross-origin');
  return url.href;
}

function noteRemaining(origin: string, response: Response): void {
  const remaining = Number.parseFloat(response.headers.get('X-Rate-Limit-Remaining') ?? '');
  slowDownByOrigin.set(origin, Number.isFinite(remaining) && remaining < LOW_REMAINING);
}

export async function canvasFetch<T>(
  path: string,
  options?: CanvasRequestOptions,
): Promise<{ data: T; next: string | null }> {
  const baseOrigin = resolveBaseOrigin(options?.origin);
  const url = resolveSameOrigin(path, baseOrigin);
  const credentials = options?.credentials ?? 'same-origin';

  for (let attempt = 1; ; attempt++) {
    if (slowDownByOrigin.get(baseOrigin)) {
      slowDownByOrigin.set(baseOrigin, false);
      await sleep(SLOW_DOWN_MS);
    }

    const response = await fetch(url, {
      method: 'GET',
      credentials,
      headers: { Accept: 'application/json' },
    });
    noteRemaining(baseOrigin, response);
    const text = await response.text();

    if (response.ok) {
      try {
        const data = JSON.parse(text.replace(/^while\(1\);/, '')) as T;
        return { data, next: parseLinkNext(response.headers.get('Link')) };
      } catch {
        throw new CanvasApiError(response.status, 'invalid-json');
      }
    }

    if (response.status === 403 && text.includes('Rate Limit Exceeded')) {
      if (attempt >= MAX_ATTEMPTS) throw new CanvasApiError(403, 'rate-limited');
      await sleep(RATE_LIMIT_RETRY_MS);
      continue;
    }

    throw new CanvasApiError(response.status, `http-${response.status}`);
  }
}

export interface PaginatedResult<T> {
  items: T[];
  complete: boolean;
}

/**
 * Fetches a paginated list, following `next` links for at most `maxPages` pages,
 * and reports whether pagination finished with no remaining `next` link.
 */
export async function canvasGetAllComplete<T>(
  path: string,
  maxPages = 10,
  options?: CanvasRequestOptions,
): Promise<PaginatedResult<T>> {
  const items: T[] = [];
  let next: string | null = path;
  for (let page = 0; next && page < maxPages; page++) {
    const result: { data: unknown; next: string | null } = options
      ? await canvasFetch<unknown>(next, options)
      : await canvasFetch<unknown>(next);
    if (!Array.isArray(result.data)) throw new CanvasApiError(0, 'not-a-list');
    items.push(...(result.data as T[]));
    next = result.next;
  }
  return { items, complete: next === null };
}

/** Fetches a paginated list, following `next` links for at most `maxPages` pages. */
export async function canvasGetAll<T>(
  path: string,
  maxPages = 10,
  options?: CanvasRequestOptions,
): Promise<T[]> {
  return (await canvasGetAllComplete<T>(path, maxPages, options)).items;
}
