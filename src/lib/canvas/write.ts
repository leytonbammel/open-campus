import { CanvasApiError } from './api';
import type { PlannableType } from './types';

const API_PREFIX = '/api/v1/';
const CSRF_COOKIE_PREFIX = '_csrf_token=';

export interface PlannerOverrideTarget {
  plannableType: PlannableType;
  id: string;
  overrideId: string | null;
}

/** Extracts and URL-decodes Canvas's `_csrf_token` cookie value, or returns null. */
export function readCsrfToken(cookieString: string = document.cookie): string | null {
  for (const part of cookieString.split(';')) {
    const trimmed = part.trim();
    if (!trimmed.startsWith(CSRF_COOKIE_PREFIX)) continue;
    const raw = trimmed.slice(CSRF_COOKIE_PREFIX.length);
    if (raw.length === 0) return null;
    try {
      const decoded = decodeURIComponent(raw);
      return decoded.length > 0 ? decoded : null;
    } catch {
      return null;
    }
  }
  return null;
}

/** Accepts `/api/v1/...` paths or full URLs on the current origin; anything else is refused. */
function resolveSameOriginApiUrl(path: string): string {
  if (path.startsWith(API_PREFIX)) return location.origin + path;
  let url: URL;
  try {
    url = new URL(path);
  } catch {
    throw new CanvasApiError(0, 'cross-origin');
  }
  if (url.origin !== location.origin || !url.pathname.startsWith(API_PREFIX)) {
    throw new CanvasApiError(0, 'cross-origin');
  }
  return url.href;
}

/**
 * Sends a same-origin Canvas API write (`POST` or `PUT`) with Canvas's CSRF header.
 * Never retries writes automatically and never includes response bodies in error messages.
 */
export async function canvasSend<T>(
  method: 'POST' | 'PUT',
  path: string,
  body: unknown,
): Promise<T> {
  const url = resolveSameOriginApiUrl(path);
  const csrf = readCsrfToken();
  if (csrf === null) {
    throw new CanvasApiError(0, 'no-csrf');
  }

  const response = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      'X-CSRF-Token': csrf,
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    throw new CanvasApiError(response.status, `http-${response.status}`);
  }

  const text = await response.text();
  try {
    return JSON.parse(text.replace(/^while\(1\);/, '')) as T;
  } catch {
    throw new CanvasApiError(response.status, 'invalid-json');
  }
}

/** Marks a Canvas planner item complete or incomplete via `/api/v1/planner/overrides`. */
export async function setPlannerComplete(
  target: PlannerOverrideTarget,
  complete: boolean,
): Promise<{ overrideId: string }> {
  const data =
    target.overrideId !== null
      ? await canvasSend<unknown>(
          'PUT',
          `/api/v1/planner/overrides/${encodeURIComponent(target.overrideId)}`,
          { marked_complete: complete },
        )
      : await canvasSend<unknown>('POST', '/api/v1/planner/overrides', {
          plannable_type: target.plannableType,
          plannable_id: target.id,
          marked_complete: complete,
        });

  const rawId =
    typeof data === 'object' && data !== null ? (data as { id?: unknown }).id : undefined;
  if (typeof rawId === 'number' && Number.isFinite(rawId)) {
    return { overrideId: String(rawId) };
  }
  if (typeof rawId === 'string' && rawId.trim().length > 0) {
    return { overrideId: rawId.trim() };
  }
  throw new CanvasApiError(0, 'invalid-override');
}
