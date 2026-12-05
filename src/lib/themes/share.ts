import { NAME_MAX, type Theme, validateTheme } from './schema';

// A schema-valid theme can hold 21 URLs of up to 2048 chars (20 card images and
// a sidebar image): about 45k chars as pretty JSON and 60k as a base64url code.
// The cap leaves room for that plus reformatting, while still refusing huge pastes.
export const MAX_IMPORT_CHARS = 100_000;
const CODE_PREFIX = 'oc1:';
const OTHER_CODE_PREFIX_RE = /^oc\d+:/;
const BASE64URL_RE = /^[A-Za-z0-9_-]*={0,2}$/;

export type ImportResult =
  | { ok: true; theme: Theme }
  | { ok: false; error: 'too-large' | 'unreadable' | 'invalid' | 'unsupported-version'; details?: string[] };

function encodeBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeBase64Url(encoded: string): string {
  if (!BASE64URL_RE.test(encoded)) throw new Error('invalid base64url');
  const unpadded = encoded.replace(/=+$/, '');
  if (unpadded.length % 4 === 1) throw new Error('invalid base64url length');
  const padded = unpadded.padEnd(unpadded.length + ((4 - (unpadded.length % 4)) % 4), '=');
  const base64 = padded.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

function dedupeName(name: string, existingNames: string[]): string {
  const taken = new Set(existingNames.map((n) => n.trim().toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  for (let n = 2; ; n++) {
    const suffix = ` (${n})`;
    const base = name.slice(0, NAME_MAX - suffix.length).trimEnd();
    const candidate = `${base}${suffix}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

export function exportThemeJson(theme: Theme): string {
  return JSON.stringify(theme, null, 2);
}

export function exportThemeCode(theme: Theme): string {
  return CODE_PREFIX + encodeBase64Url(JSON.stringify(theme));
}

export function importTheme(text: string, existingNames: string[]): ImportResult {
  if (text.length > MAX_IMPORT_CHARS) return { ok: false, error: 'too-large' };

  const trimmed = text.trim();
  let jsonText: string;

  if (trimmed.startsWith(CODE_PREFIX)) {
    try {
      jsonText = decodeBase64Url(trimmed.slice(CODE_PREFIX.length));
    } catch {
      return { ok: false, error: 'unreadable' };
    }
  } else if (OTHER_CODE_PREFIX_RE.test(trimmed)) {
    return { ok: false, error: 'unsupported-version' };
  } else {
    jsonText = trimmed;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return { ok: false, error: 'unreadable' };
  }

  const candidate =
    typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? { ...parsed, id: `user:${crypto.randomUUID()}` }
      : parsed;

  const result = validateTheme(candidate);
  if (!result.ok) {
    if (result.errors.length === 1 && result.errors[0] === 'unsupported-version') {
      return { ok: false, error: 'unsupported-version' };
    }
    return { ok: false, error: 'invalid', details: result.errors };
  }

  return {
    ok: true,
    theme: {
      ...result.theme,
      name: dedupeName(result.theme.name, existingNames),
    },
  };
}
