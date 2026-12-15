const DEV_DEFAULT_RELAY_URL = 'http://localhost:8787';

const rawRelayUrl =
  (typeof import.meta.env.VITE_MCP_RELAY_URL === 'string' && import.meta.env.VITE_MCP_RELAY_URL.trim()) ||
  (import.meta.env.MODE === 'development' ? DEV_DEFAULT_RELAY_URL : '');

/** Build-time MCP relay base URL (defaults to local wrangler dev in development builds). */
export const MCP_RELAY_URL: string = rawRelayUrl.replace(/\/+$/, '');

/**
 * True when `url` is a valid relay base URL:
 * - any `https://` URL without embedded credentials, or
 * - `http://localhost` / `http://127.0.0.1` without embedded credentials (local dev).
 */
export function isMcpRelayConfigured(url: string = MCP_RELAY_URL): boolean {
  const trimmed = url.trim();
  if (trimmed.length === 0) return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.username !== '' || parsed.password !== '') return false;
  if (parsed.protocol === 'https:') return true;
  if (parsed.protocol === 'http:') {
    return parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  }
  return false;
}

/** Resolves `path` against `baseUrl` and converts `https:` -> `wss:` and `http:` -> `ws:`. */
export function relayWebSocketUrl(baseUrl: string, path: string): string {
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const parsed = new URL(path, normalizedBase);
  if (parsed.protocol === 'https:') {
    parsed.protocol = 'wss:';
  } else if (parsed.protocol === 'http:') {
    parsed.protocol = 'ws:';
  } else {
    throw new Error(`Unsupported relay protocol: ${parsed.protocol}`);
  }
  return parsed.toString();
}
