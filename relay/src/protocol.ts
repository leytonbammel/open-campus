export const HEARTBEAT_PING = '{"type":"ping"}';
export const HEARTBEAT_PONG = '{"type":"pong"}';

export const DEFAULT_SPIKE_USER_ID = 'spike-default';

const USER_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export interface ToolCallRequestMessage {
  type: 'tool_call';
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export type ToolResultMessage =
  | { type: 'tool_result'; id: string; ok: true; result: unknown }
  | { type: 'tool_result'; id: string; ok: false; error: string };

export type ToolCallOutcome =
  | { ok: true; resultJson: string }
  | { ok: false; code: 'offline' | 'timeout' | 'extension_error'; error: string };

export function parseUserId(raw: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return USER_ID_RE.test(trimmed) ? trimmed : null;
}

/** Validates an incoming tool_result frame from the extension without logging its payload. */
export function parseExtensionMessage(raw: unknown): ToolResultMessage | null {
  if (typeof raw !== 'string') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  if (record.type !== 'tool_result') return null;
  if (typeof record.id !== 'string' || record.id.length === 0 || record.id.length > 128) return null;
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
