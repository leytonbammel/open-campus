const NUMERIC_ID_RE = /^\d{1,20}$/;
const MAX_CURSOR_LENGTH = 64;

function decodeEntities(text: string): string {
  return text.replace(
    /&(#x[0-9a-f]+|#\d+|nbsp|amp|lt|gt|quot|apos|#39|ndash|mdash|hellip|lsquo|rsquo|ldquo|rdquo);/gi,
    (_full, entity: string) => {
      const lower = entity.toLowerCase();
      switch (lower) {
        case 'nbsp':
          return ' ';
        case 'amp':
          return '&';
        case 'lt':
          return '<';
        case 'gt':
          return '>';
        case 'quot':
          return '"';
        case 'apos':
        case '#39':
          return "'";
        case 'ndash':
          return '–';
        case 'mdash':
          return '—';
        case 'hellip':
          return '…';
        case 'lsquo':
        case 'rsquo':
          return "'";
        case 'ldquo':
        case 'rdquo':
          return '"';
        default:
          if (lower.startsWith('#x')) {
            const code = Number.parseInt(lower.slice(2), 16);
            return Number.isFinite(code) && code > 0 && code <= 0x10ffff
              ? String.fromCodePoint(code)
              : '';
          }
          if (lower.startsWith('#')) {
            const code = Number.parseInt(lower.slice(1), 10);
            return Number.isFinite(code) && code > 0 && code <= 0x10ffff
              ? String.fromCodePoint(code)
              : '';
          }
          return '';
      }
    },
  );
}

/**
 * Converts Canvas HTML content (assignment descriptions, syllabus bodies,
 * announcements, discussion posts) to clean, size-bounded readable plain text
 * without touching the live DOM.
 */
export function htmlToReadableText(
  html: unknown,
  maxChars = 30_000,
): { text: string; truncated: boolean } {
  if (typeof html !== 'string' || html.trim().length === 0) {
    return { text: '', truncated: false };
  }

  let s = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, '');

  // Preserve safe http(s) links inline as `label (url)` when label differs from URL.
  s = s.replace(
    /<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi,
    (_match, dq: string | undefined, sq: string | undefined, inner: string) => {
      const href = (dq ?? sq ?? '').trim();
      const label = inner.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
      if (/^https?:\/\//i.test(href)) {
        if (!label || label === href) return href;
        return `${label} (${href})`;
      }
      return label;
    },
  );

  s = s
    .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, level: string, inner: string) => {
      const hashes = '#'.repeat(Number(level));
      const clean = inner.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
      return clean ? `\n\n${hashes} ${clean}\n\n` : '\n';
    })
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<\/li>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:t[dh])\b[^>]*>\s*<(?:t[dh])\b[^>]*>/gi, ' | ')
    .replace(/<\/tr\b[^>]*>/gi, '\n')
    .replace(/<\/(?:p|div|section|article|blockquote|ul|ol|table|pre)\b[^>]*>/gi, '\n\n')
    .replace(/<[^>]*>/g, '');

  const decoded = decodeEntities(s)
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (decoded.length <= maxChars) {
    return { text: decoded, truncated: false };
  }
  return {
    text: decoded.slice(0, Math.max(0, maxChars)).trimEnd(),
    truncated: true,
  };
}

export function validateNumericId(value: unknown): string | null {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value <= 0) return null;
    return String(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (NUMERIC_ID_RE.test(trimmed) && !/^0+$/.test(trimmed)) return trimmed;
  }
  return null;
}

export function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

export function encodeCursor(offset: number): string {
  const safe = Math.max(0, Math.floor(offset));
  return btoa(`o:${safe}`).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeCursor(cursor: unknown): number | null {
  if (cursor === undefined || cursor === null || cursor === '') return 0;
  if (typeof cursor !== 'string' || cursor.length > MAX_CURSOR_LENGTH) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(cursor)) return null;
  try {
    const padded = cursor.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (padded.length % 4)) % 4;
    const decoded = atob(padded + '='.repeat(padLen));
    const match = /^o:(\d{1,9})$/.exec(decoded);
    if (!match) return null;
    const n = Number.parseInt(match[1]!, 10);
    return Number.isSafeInteger(n) && n >= 0 ? n : null;
  } catch {
    return null;
  }
}

export function paginateItems<T>(
  items: readonly T[],
  cursor: unknown,
  requestedLimit: unknown,
  defaultLimit: number,
  maxLimit: number,
): { ok: true; page: T[]; nextCursor: string | null; total: number } | { ok: false; error: string } {
  const offset = decodeCursor(cursor);
  if (offset === null) {
    return { ok: false, error: 'Invalid pagination cursor.' };
  }
  const limit = clampInt(requestedLimit, defaultLimit, 1, maxLimit);
  const page = items.slice(offset, offset + limit);
  const nextOffset = offset + page.length;
  return {
    ok: true,
    page,
    nextCursor: nextOffset < items.length ? encodeCursor(nextOffset) : null,
    total: items.length,
  };
}
