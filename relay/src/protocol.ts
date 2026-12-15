export const HEARTBEAT_PING = '{"type":"ping"}';
export const HEARTBEAT_PONG = '{"type":"pong"}';

const USER_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const PAIRING_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

export interface ToolCallRequestMessage {
  type: 'tool_call';
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface PairingRequestMessage {
  type: 'pairing_request';
  requestId: string;
  code: string;
  clientName: string;
  expiresAt: number;
}

export interface PairingClearedMessage {
  type: 'pairing_cleared';
  requestId: string;
}

export interface SessionStatusMessage {
  type: 'session_status';
  activeSessionCount: number;
}

export type RelayToExtensionMessage =
  | ToolCallRequestMessage
  | PairingRequestMessage
  | PairingClearedMessage
  | SessionStatusMessage;

export type ExtensionToRelayMessage =
  | { type: 'tool_result'; id: string; ok: true; result: unknown }
  | { type: 'tool_result'; id: string; ok: false; error: string }
  | { type: 'pairing_decision'; requestId: string; approve: boolean };

export type ToolCallOutcome =
  | { ok: true; resultJson: string }
  | { ok: false; code: 'offline' | 'timeout' | 'rate_limited' | 'extension_error'; error: string };

export function parseUserId(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return USER_ID_RE.test(trimmed) ? trimmed : null;
}

/** Validates an incoming WebSocket frame from the extension without logging its payload. */
export function parseExtensionMessage(raw: unknown): ExtensionToRelayMessage | null {
  if (typeof raw !== 'string') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;

  if (record.type === 'tool_result') {
    if (typeof record.id !== 'string' || record.id.length === 0 || record.id.length > 128) {
      return null;
    }
    if (typeof record.ok !== 'boolean') return null;
    if (record.ok) {
      return { type: 'tool_result', id: record.id, ok: true, result: record.result };
    }
    const error =
      typeof record.error === 'string' && record.error.trim().length > 0
        ? record.error.slice(0, 500)
        : 'Extension tool call failed.';
    return { type: 'tool_result', id: record.id, ok: false, error };
  }

  if (record.type === 'pairing_decision') {
    if (
      typeof record.requestId !== 'string' ||
      record.requestId.length === 0 ||
      record.requestId.length > 128 ||
      typeof record.approve !== 'boolean'
    ) {
      return null;
    }
    return { type: 'pairing_decision', requestId: record.requestId, approve: record.approve };
  }

  return null;
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function generateRandomToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

/** Generates a 24-char lowercase hex user ID (no colons, safe for OAuthProvider userId). */
export function generateUserId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

/** Generates a human-friendly 6-char pairing code formatted as XXX-XXX. */
export function generatePairingCode(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const chars = Array.from(bytes, (b) => PAIRING_ALPHABET[b % PAIRING_ALPHABET.length]!);
  return `${chars.slice(0, 3).join('')}-${chars.slice(3, 6).join('')}`;
}

export function parseBearerCredentials(
  authHeader: string | null,
): { userId: string; secret: string } | null {
  if (!authHeader) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
  if (!match?.[1]) return null;
  const token = match[1];
  const colon = token.indexOf(':');
  if (colon <= 0 || colon === token.length - 1) return null;
  const userId = parseUserId(token.slice(0, colon));
  const secret = token.slice(colon + 1);
  if (!userId || secret.length < 16 || secret.length > 256) return null;
  return { userId, secret };
}

export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

export function constantTimeEqualString(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  return constantTimeEqual(encoder.encode(a), encoder.encode(b));
}

export async function hashSecretHex(saltHex: string, secret: string): Promise<string> {
  const data = new TextEncoder().encode(`${saltHex}:${secret}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}
