const API_PREFIX = '/api/v1/';
const LOW_REMAINING = 50;
const SLOW_DOWN_MS = 1000;
const RATE_LIMIT_RETRY_MS = 2000;
const MAX_ATTEMPTS = 3;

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

// Shared by every request on the page: set when Canvas reports a nearly empty rate-limit bucket.
let slowDownNext = false;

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

/** Accepts `/api/v1/...` paths or full URLs on the current origin; anything else is refused. */
function resolveSameOrigin(path: string): string {
  if (path.startsWith(API_PREFIX)) return location.origin + path;
  let url: URL;
  try {
    url = new URL(path);
  } catch {
    throw new CanvasApiError(0, 'cross-origin');
  }
  if (url.origin !== location.origin) throw new CanvasApiError(0, 'cross-origin');
  return url.href;
}

function noteRemaining(response: Response): void {
  const remaining = Number.parseFloat(response.headers.get('X-Rate-Limit-Remaining') ?? '');
  slowDownNext = Number.isFinite(remaining) && remaining < LOW_REMAINING;
}

export async function canvasFetch<T>(path: string): Promise<{ data: T; next: string | null }> {
  const url = resolveSameOrigin(path);

  for (let attempt = 1; ; attempt++) {
    if (slowDownNext) {
      slowDownNext = false;
      await sleep(SLOW_DOWN_MS);
    }

    const response = await fetch(url, {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    noteRemaining(response);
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
): Promise<PaginatedResult<T>> {
  const items: T[] = [];
  let next: string | null = path;
  for (let page = 0; next && page < maxPages; page++) {
    const result: { data: unknown; next: string | null } = await canvasFetch<unknown>(next);
    if (!Array.isArray(result.data)) throw new CanvasApiError(0, 'not-a-list');
    items.push(...(result.data as T[]));
    next = result.next;
  }
  return { items, complete: next === null };
}

/** Fetches a paginated list, following `next` links for at most `maxPages` pages. */
export async function canvasGetAll<T>(path: string, maxPages = 10): Promise<T[]> {
  return (await canvasGetAllComplete<T>(path, maxPages)).items;
}
