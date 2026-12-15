import { DurableObject } from 'cloudflare:workers';
import {
  HEARTBEAT_PING,
  HEARTBEAT_PONG,
  parseExtensionMessage,
  type ToolCallOutcome,
  type ToolCallRequestMessage,
} from './protocol';

export interface Env {
  RELAY_SESSION: DurableObjectNamespace<RelaySession>;
  TOOL_TIMEOUT_MS?: string;
}

const DEFAULT_TOOL_TIMEOUT_MS = 20_000;
const MIN_TOOL_TIMEOUT_MS = 25;
const MAX_TOOL_TIMEOUT_MS = 60_000;
const EXTENSION_TAG = 'extension';

interface PendingCall {
  resolve: (outcome: ToolCallOutcome) => void;
  timer: ReturnType<typeof setTimeout>;
}

function clampTimeoutMs(requested: number | undefined, envDefault: string | undefined): number {
  const raw =
    typeof requested === 'number' && Number.isFinite(requested)
      ? requested
      : envDefault
        ? Number(envDefault)
        : DEFAULT_TOOL_TIMEOUT_MS;
  if (!Number.isFinite(raw)) return DEFAULT_TOOL_TIMEOUT_MS;
  return Math.min(MAX_TOOL_TIMEOUT_MS, Math.max(MIN_TOOL_TIMEOUT_MS, Math.round(raw)));
}

export class RelaySession extends DurableObject<Env> {
  private readonly pending = new Map<string, PendingCall>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair(HEARTBEAT_PING, HEARTBEAT_PONG),
    );
  }

  private failAllPending(error: string): void {
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      this.pending.delete(id);
      entry.resolve({ ok: false, code: 'offline', error });
    }
  }

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected Upgrade: websocket', { status: 426 });
    }

    const existing = this.ctx.getWebSockets(EXTENSION_TAG);
    if (existing.length > 0) {
      this.failAllPending('Browser extension reconnected.');
      for (const socket of existing) {
        try {
          socket.close(4000, 'replaced');
        } catch {
          // Socket may already be closing.
        }
      }
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server, [EXTENSION_TAG]);

    return new Response(null, { status: 101, webSocket: client });
  }

  isConnected(): boolean {
    return this.ctx.getWebSockets(EXTENSION_TAG).length > 0;
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
    timeoutMs?: number,
  ): Promise<ToolCallOutcome> {
    const sockets = this.ctx.getWebSockets(EXTENSION_TAG);
    const socket = sockets[sockets.length - 1];
    if (!socket) {
      return {
        ok: false,
        code: 'offline',
        error:
          'Browser extension is offline. Open Chrome with OpenCampus AI access enabled and try again.',
      };
    }

    const id = crypto.randomUUID();
    const limitMs = clampTimeoutMs(timeoutMs, this.env.TOOL_TIMEOUT_MS);
    const payload: ToolCallRequestMessage = { type: 'tool_call', id, name, args };

    return new Promise<ToolCallOutcome>((resolve) => {
      const timer = setTimeout(() => {
        if (!this.pending.delete(id)) return;
        resolve({
          ok: false,
          code: 'timeout',
          error: 'Timed out waiting for browser extension.',
        });
      }, limitMs);

      this.pending.set(id, { resolve, timer });

      try {
        socket.send(JSON.stringify(payload));
      } catch {
        clearTimeout(timer);
        this.pending.delete(id);
        resolve({
          ok: false,
          code: 'offline',
          error:
            'Browser extension is offline. Open Chrome with OpenCampus AI access enabled and try again.',
        });
      }
    });
  }

  override async webSocketMessage(_ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const parsed = parseExtensionMessage(message);
    if (!parsed) return;
    const entry = this.pending.get(parsed.id);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.pending.delete(parsed.id);
    if (parsed.ok) {
      entry.resolve({ ok: true, resultJson: JSON.stringify(parsed.result ?? null) });
    } else {
      entry.resolve({ ok: false, code: 'extension_error', error: parsed.error });
    }
  }

  override async webSocketClose(
    ws: WebSocket,
    code: number,
    reason: string,
    _wasClean: boolean,
  ): Promise<void> {
    try {
      ws.close(code, reason);
    } catch {
      // Ignore close errors on already-closed sockets.
    }
    const remaining = this.ctx.getWebSockets(EXTENSION_TAG).filter((s) => s !== ws);
    if (remaining.length === 0) {
      this.failAllPending('Browser extension disconnected before responding.');
    }
  }

  override async webSocketError(ws: WebSocket, _error: unknown): Promise<void> {
    try {
      ws.close(1011, 'socket error');
    } catch {
      // Ignore close errors.
    }
    const remaining = this.ctx.getWebSockets(EXTENSION_TAG).filter((s) => s !== ws);
    if (remaining.length === 0) {
      this.failAllPending('Browser extension disconnected before responding.');
    }
  }
}
