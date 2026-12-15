import { DurableObject } from 'cloudflare:workers';
import {
  bytesToHex,
  constantTimeEqualString,
  generateRandomToken,
  hashSecretHex,
  HEARTBEAT_PING,
  HEARTBEAT_PONG,
  parseExtensionMessage,
  type PairingClearedMessage,
  type PairingRequestMessage,
  type SessionStatusMessage,
  type ToolCallOutcome,
  type ToolCallRequestMessage,
} from './protocol';

export interface Env {
  RELAY_SESSION: DurableObjectNamespace<RelaySession>;
  OAUTH_KV: KVNamespace;
  TOOL_TIMEOUT_MS?: string;
  RATE_LIMIT_PER_MINUTE?: string;
}

const DEFAULT_TOOL_TIMEOUT_MS = 20_000;
const MIN_TOOL_TIMEOUT_MS = 25;
const MAX_TOOL_TIMEOUT_MS = 60_000;
const DEFAULT_RATE_LIMIT_PER_MINUTE = 60;
const RATE_LIMIT_WINDOW_MS = 60_000;
const WS_TICKET_TTL_MS = 30_000;
const DEFAULT_PAIRING_TTL_MS = 5 * 60_000;
const EXTENSION_TAG = 'extension';

interface PendingCall {
  resolve: (outcome: ToolCallOutcome) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface PairingRecord {
  requestId: string;
  pollToken: string;
  code: string;
  clientName: string;
  authRequestJson: string;
  status: 'pending' | 'approved' | 'denied';
  expiresAt: number;
}

export type PairingStatus = 'pending' | 'approved' | 'denied' | 'expired' | 'invalid';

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
  private readonly wsTickets = new Map<string, number>();
  private readonly pairings = new Map<string, PairingRecord>();
  private callTimestamps: number[] = [];
  private activeSessionCount = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair(HEARTBEAT_PING, HEARTBEAT_PONG),
    );
    this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS registration (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          user_id TEXT NOT NULL,
          salt_hex TEXT NOT NULL,
          secret_hash_hex TEXT NOT NULL,
          created_at INTEGER NOT NULL
        )
      `);
    });
  }

  private getRegistrationRow(): {
    user_id: string;
    salt_hex: string;
    secret_hash_hex: string;
  } | null {
    const rows = this.ctx.storage.sql
      .exec<{ user_id: string; salt_hex: string; secret_hash_hex: string }>(
        'SELECT user_id, salt_hex, secret_hash_hex FROM registration WHERE id = 1',
      )
      .toArray();
    return rows[0] ?? null;
  }

  async register(userId: string, secret: string): Promise<boolean> {
    if (this.getRegistrationRow() !== null) return false;
    const saltBytes = new Uint8Array(16);
    crypto.getRandomValues(saltBytes);
    const saltHex = bytesToHex(saltBytes);
    const secretHashHex = await hashSecretHex(saltHex, secret);
    this.ctx.storage.sql.exec(
      'INSERT INTO registration (id, user_id, salt_hex, secret_hash_hex, created_at) VALUES (1, ?, ?, ?, ?)',
      userId,
      saltHex,
      secretHashHex,
      Date.now(),
    );
    return true;
  }

  isRegistered(): boolean {
    return this.getRegistrationRow() !== null;
  }

  async verifySecret(secret: string): Promise<boolean> {
    const row = this.getRegistrationRow();
    if (!row) return false;
    const computed = await hashSecretHex(row.salt_hex, secret);
    return constantTimeEqualString(computed, row.secret_hash_hex);
  }

  async issueWsTicket(secret: string): Promise<{ ok: true; ticket: string } | { ok: false }> {
    const valid = await this.verifySecret(secret);
    if (!valid) return { ok: false };
    const now = Date.now();
    for (const [k, exp] of this.wsTickets) {
      if (exp <= now) this.wsTickets.delete(k);
    }
    const ticket = generateRandomToken(24);
    this.wsTickets.set(ticket, now + WS_TICKET_TTL_MS);
    return { ok: true, ticket };
  }

  private consumeWsTicket(ticket: string | null): boolean {
    if (!ticket) return false;
    const now = Date.now();
    const exp = this.wsTickets.get(ticket);
    this.wsTickets.delete(ticket);
    return exp !== undefined && exp > now;
  }

  private failAllPending(error: string): void {
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      this.pending.delete(id);
      entry.resolve({ ok: false, code: 'offline', error });
    }
  }

  private prunePairings(now: number): void {
    for (const [id, rec] of this.pairings) {
      if (rec.expiresAt <= now) this.pairings.delete(id);
    }
  }

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected Upgrade: websocket', { status: 426 });
    }

    const url = new URL(request.url);
    const ticket = url.searchParams.get('ticket');
    if (!this.consumeWsTicket(ticket)) {
      return new Response('Unauthorized WebSocket ticket', { status: 401 });
    }

    const activeSessionsParam = url.searchParams.get('activeSessions');
    if (activeSessionsParam !== null) {
      const parsedCount = Number.parseInt(activeSessionsParam, 10);
      if (Number.isFinite(parsedCount) && parsedCount >= 0) {
        this.activeSessionCount = parsedCount;
      }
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

    const statusMsg: SessionStatusMessage = {
      type: 'session_status',
      activeSessionCount: this.activeSessionCount,
    };
    try {
      server.send(JSON.stringify(statusMsg));
    } catch {
      // Ignore send error during handshake.
    }

    return new Response(null, { status: 101, webSocket: client });
  }

  isConnected(): boolean {
    return this.ctx.getWebSockets(EXTENSION_TAG).length > 0;
  }

  setActiveSessionCount(count: number): void {
    this.activeSessionCount = Math.max(0, Math.round(count));
    const msg: SessionStatusMessage = {
      type: 'session_status',
      activeSessionCount: this.activeSessionCount,
    };
    const serialized = JSON.stringify(msg);
    for (const socket of this.ctx.getWebSockets(EXTENSION_TAG)) {
      try {
        socket.send(serialized);
      } catch {
        // Ignore broken sockets.
      }
    }
  }

  createPairingRequest(params: {
    code: string;
    clientName: string;
    authRequestJson: string;
    ttlMs?: number;
  }):
    | { ok: true; requestId: string; pollToken: string; expiresAt: number }
    | { ok: false; reason: 'offline' } {
    const sockets = this.ctx.getWebSockets(EXTENSION_TAG);
    const socket = sockets[sockets.length - 1];
    if (!socket) {
      return { ok: false, reason: 'offline' };
    }

    const now = Date.now();
    this.prunePairings(now);

    const requestId = crypto.randomUUID();
    const pollToken = generateRandomToken(24);
    const expiresAt = now + Math.max(10_000, Math.min(10 * 60_000, params.ttlMs ?? DEFAULT_PAIRING_TTL_MS));
    this.pairings.set(requestId, {
      requestId,
      pollToken,
      code: params.code,
      clientName: params.clientName,
      authRequestJson: params.authRequestJson,
      status: 'pending',
      expiresAt,
    });

    const msg: PairingRequestMessage = {
      type: 'pairing_request',
      requestId,
      code: params.code,
      clientName: params.clientName,
      expiresAt,
    };
    try {
      socket.send(JSON.stringify(msg));
    } catch {
      this.pairings.delete(requestId);
      return { ok: false, reason: 'offline' };
    }

    return { ok: true, requestId, pollToken, expiresAt };
  }

  getPairingStatus(requestId: string, pollToken: string): PairingStatus {
    const rec = this.pairings.get(requestId);
    if (!rec) return 'invalid';
    if (!constantTimeEqualString(rec.pollToken, pollToken)) return 'invalid';
    if (rec.expiresAt <= Date.now()) {
      this.pairings.delete(requestId);
      return 'expired';
    }
    return rec.status;
  }

  consumeApprovedPairing(
    requestId: string,
    pollToken: string,
  ): { ok: true; authRequestJson: string; clientName: string } | { ok: false; status: PairingStatus } {
    const rec = this.pairings.get(requestId);
    if (!rec || !constantTimeEqualString(rec.pollToken, pollToken)) {
      return { ok: false, status: 'invalid' };
    }
    if (rec.expiresAt <= Date.now()) {
      this.pairings.delete(requestId);
      return { ok: false, status: 'expired' };
    }
    if (rec.status !== 'approved') {
      return { ok: false, status: rec.status };
    }
    this.pairings.delete(requestId);

    // Notify extension to clear any lingering prompt.
    const cleared: PairingClearedMessage = { type: 'pairing_cleared', requestId };
    const serialized = JSON.stringify(cleared);
    for (const socket of this.ctx.getWebSockets(EXTENSION_TAG)) {
      try {
        socket.send(serialized);
      } catch {
        // Ignore broken sockets.
      }
    }

    return { ok: true, authRequestJson: rec.authRequestJson, clientName: rec.clientName };
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
    timeoutMs?: number,
    rateLimitOverride?: number,
  ): Promise<ToolCallOutcome> {
    const now = Date.now();
    this.callTimestamps = this.callTimestamps.filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
    const envLimit = Number(this.env.RATE_LIMIT_PER_MINUTE);
    const maxPerMinute =
      typeof rateLimitOverride === 'number' && Number.isFinite(rateLimitOverride) && rateLimitOverride > 0
        ? Math.floor(rateLimitOverride)
        : Number.isFinite(envLimit) && envLimit > 0
          ? Math.floor(envLimit)
          : DEFAULT_RATE_LIMIT_PER_MINUTE;

    if (this.callTimestamps.length >= maxPerMinute) {
      return {
        ok: false,
        code: 'rate_limited',
        error: 'Rate limit exceeded. Try again shortly.',
      };
    }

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

    this.callTimestamps.push(now);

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

    if (parsed.type === 'pairing_decision') {
      const rec = this.pairings.get(parsed.requestId);
      if (rec && rec.status === 'pending' && rec.expiresAt > Date.now()) {
        rec.status = parsed.approve ? 'approved' : 'denied';
      }
      return;
    }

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
