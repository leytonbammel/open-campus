import { SELF, env, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';
import { HEARTBEAT_PING, HEARTBEAT_PONG } from '../src/protocol';
import type { Env } from '../src/relay-session';

const typedEnv = env as unknown as Env;

interface RegisteredUser {
  userId: string;
  secret: string;
}

async function registerUser(): Promise<RegisteredUser> {
  const res = await SELF.fetch('https://relay.example/api/register', { method: 'POST' });
  expect(res.status).toBe(201);
  expect(res.headers.get('Cache-Control')).toBe('no-store');
  const body = (await res.json()) as { user_id: string; secret: string };
  expect(body.user_id).toMatch(/^[a-zA-Z0-9_-]{8,64}$/);
  expect(body.secret.length).toBeGreaterThanOrEqual(32);
  return { userId: body.user_id, secret: body.secret };
}

async function getWsTicket(user: RegisteredUser): Promise<string> {
  const res = await SELF.fetch('https://relay.example/api/ws-ticket', {
    method: 'POST',
    headers: { Authorization: `Bearer ${user.userId}:${user.secret}` },
  });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { ticket: string };
  expect(typeof body.ticket).toBe('string');
  return body.ticket;
}

async function connectExtensionSocket(user: RegisteredUser): Promise<{
  ws: WebSocket;
  initialMessage: Promise<Record<string, unknown>>;
}> {
  const ticket = await getWsTicket(user);
  const res = await SELF.fetch(
    `https://relay.example/ws?userId=${encodeURIComponent(user.userId)}&ticket=${encodeURIComponent(ticket)}`,
    { headers: { Upgrade: 'websocket' } },
  );
  expect(res.status).toBe(101);
  const ws = res.webSocket;
  if (!ws) throw new Error('Expected WebSocket from /ws upgrade');

  const initialMessage = new Promise<Record<string, unknown>>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('initial session_status timeout')), 2000);
    ws.addEventListener(
      'message',
      (event) => {
        clearTimeout(timer);
        resolve(JSON.parse(String(event.data)) as Record<string, unknown>);
      },
      { once: true },
    );
  });

  ws.accept();
  return { ws, initialMessage };
}

describe('open-campus relay registration, WebSocket, and DO session controls', () => {
  it('serves /health and CORS preflight', async () => {
    const health = await SELF.fetch('https://relay.example/health');
    expect(health.status).toBe(200);
    expect(health.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(await health.json()).toEqual({ ok: true });

    const preflight = await SELF.fetch('https://relay.example/u/example-user/mcp', {
      method: 'OPTIONS',
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(preflight.headers.get('Access-Control-Allow-Headers')).toContain('Authorization');
    expect(preflight.headers.get('Access-Control-Allow-Headers')).toContain('Mcp-Session-Id');
  });

  it('registers a user and stores only a salted SHA-256 hash of the secret in DO SQLite', async () => {
    const user = await registerUser();
    const stub = typedEnv.RELAY_SESSION.get(typedEnv.RELAY_SESSION.idFromName(user.userId));

    expect(await stub.isRegistered()).toBe(true);
    expect(await stub.verifySecret(user.secret)).toBe(true);
    expect(await stub.verifySecret('wrong-secret-value')).toBe(false);

    const rows = await runInDurableObject(stub, async (_instance, state) => {
      return state.storage.sql
        .exec<{ user_id: string; salt_hex: string; secret_hash_hex: string }>(
          'SELECT user_id, salt_hex, secret_hash_hex FROM registration',
        )
        .toArray();
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]?.user_id).toBe(user.userId);
    expect(rows[0]?.salt_hex).toMatch(/^[0-9a-f]{32}$/);
    expect(rows[0]?.secret_hash_hex).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(rows)).not.toContain(user.secret);
  });

  it('enforces single-use WebSocket ticket authentication, heartbeat pong, and reconnect replacement', async () => {
    const user = await registerUser();

    // Bad secret rejected on /api/ws-ticket
    const badTicketRes = await SELF.fetch('https://relay.example/api/ws-ticket', {
      method: 'POST',
      headers: { Authorization: `Bearer ${user.userId}:wrong-secret` },
    });
    expect(badTicketRes.status).toBe(401);

    // Missing or invalid ticket rejected on /ws
    const missingTicketRes = await SELF.fetch(
      `https://relay.example/ws?userId=${encodeURIComponent(user.userId)}`,
      { headers: { Upgrade: 'websocket' } },
    );
    expect(missingTicketRes.status).toBe(401);

    const badWsTicketRes = await SELF.fetch(
      `https://relay.example/ws?userId=${encodeURIComponent(user.userId)}&ticket=bogus-ticket`,
      { headers: { Upgrade: 'websocket' } },
    );
    expect(badWsTicketRes.status).toBe(401);

    // Valid single-use ticket connects and sends initial session_status
    const ticket = await getWsTicket(user);
    const firstRes = await SELF.fetch(
      `https://relay.example/ws?userId=${encodeURIComponent(user.userId)}&ticket=${encodeURIComponent(ticket)}`,
      { headers: { Upgrade: 'websocket' } },
    );
    expect(firstRes.status).toBe(101);
    const firstWs = firstRes.webSocket!;
    const received: string[] = [];
    const gotStatus = new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('session_status timeout')), 2000);
      firstWs.addEventListener(
        'message',
        (ev) => {
          clearTimeout(timer);
          resolve(JSON.parse(String(ev.data)) as Record<string, unknown>);
        },
        { once: true },
      );
    });
    firstWs.accept();

    try {
      expect(await gotStatus).toEqual({ type: 'session_status', activeSessionCount: 0 });

      // Reusing the same ticket is rejected
      const reuseRes = await SELF.fetch(
        `https://relay.example/ws?userId=${encodeURIComponent(user.userId)}&ticket=${encodeURIComponent(ticket)}`,
        { headers: { Upgrade: 'websocket' } },
      );
      expect(reuseRes.status).toBe(401);

      // Heartbeat ping -> pong
      const pongPromise = new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('pong timeout')), 2000);
        firstWs.addEventListener(
          'message',
          (ev) => {
            clearTimeout(timer);
            const data = String(ev.data);
            received.push(data);
            resolve(data);
          },
          { once: true },
        );
      });
      firstWs.send(HEARTBEAT_PING);
      expect(await pongPromise).toBe(HEARTBEAT_PONG);

      // Reconnect closes previous socket with 4000
      const firstClosed = new Promise<number>((resolve) => {
        firstWs.addEventListener('close', (ev) => resolve(ev.code), { once: true });
      });

      const { ws: secondWs, initialMessage } = await connectExtensionSocket(user);
      try {
        expect(await firstClosed).toBe(4000);
        expect(await initialMessage).toEqual({ type: 'session_status', activeSessionCount: 0 });
        const stub = typedEnv.RELAY_SESSION.get(typedEnv.RELAY_SESSION.idFromName(user.userId));
        expect(await stub.isConnected()).toBe(true);
      } finally {
        secondWs.close(1000, 'done');
      }
    } finally {
      try {
        firstWs.close(1000, 'done');
      } catch {
        // Already closed by reconnect.
      }
    }
  });

  it('handles offline, timeout, disconnect-mid-call, rate limiting, and logs zero tool content', async () => {
    const logSpy = vi.spyOn(console, 'log');
    const infoSpy = vi.spyOn(console, 'info');

    try {
      const user = await registerUser();
      const stub = typedEnv.RELAY_SESSION.get(typedEnv.RELAY_SESSION.idFromName(user.userId));

      // Offline when no socket connected
      const offline = await stub.callTool('list_courses', {});
      expect(offline.ok).toBe(false);
      if (!offline.ok) expect(offline.code).toBe('offline');

      // Connect and test timeout
      const { ws: timeoutWs, initialMessage: init1 } = await connectExtensionSocket(user);
      try {
        await init1;
        const timedOut = await stub.callTool('list_courses', { secretArg: 'DO_NOT_LOG_ARG' }, 50);
        expect(timedOut).toEqual({
          ok: false,
          code: 'timeout',
          error: 'Timed out waiting for browser extension.',
        });
      } finally {
        timeoutWs.close(1000, 'done');
      }

      // Disconnect mid-call fails fast
      const { ws: dropWs, initialMessage: init2 } = await connectExtensionSocket(user);
      await init2;
      dropWs.addEventListener(
        'message',
        () => {
          dropWs.close(1001, 'going away');
        },
        { once: true },
      );
      const dropped = await stub.callTool('list_courses', {});
      expect(dropped.ok).toBe(false);
      if (!dropped.ok) {
        expect(dropped.code).toBe('offline');
        expect(dropped.error.toLowerCase()).toContain('disconnected');
      }

      // Per-user rate limit: override limit to 2 calls/min on a fresh user
      const rlUser = await registerUser();
      const rlStub = typedEnv.RELAY_SESSION.get(typedEnv.RELAY_SESSION.idFromName(rlUser.userId));
      const { ws: rlWs, initialMessage: init3 } = await connectExtensionSocket(rlUser);
      await init3;
      rlWs.addEventListener('message', (ev) => {
        const raw = String(ev.data);
        if (raw === HEARTBEAT_PONG) return;
        const msg = JSON.parse(raw) as { type?: string; id?: string };
        if (msg.type === 'tool_call' && msg.id) {
          rlWs.send(
            JSON.stringify({
              type: 'tool_result',
              id: msg.id,
              ok: true,
              result: { secretResult: 'SENSITIVE_GRADE_98_PERCENT' },
            }),
          );
        }
      });

      try {
        const r1 = await rlStub.callTool('get_grades', { course_id: '101' }, undefined, 2);
        const r2 = await rlStub.callTool('get_grades', { course_id: '101' }, undefined, 2);
        const r3 = await rlStub.callTool('get_grades', { course_id: '101' }, undefined, 2);
        expect(r1.ok).toBe(true);
        expect(r2.ok).toBe(true);
        expect(r3).toEqual({
          ok: false,
          code: 'rate_limited',
          error: 'Rate limit exceeded. Try again shortly.',
        });
      } finally {
        rlWs.close(1000, 'done');
      }

      const logged = [...logSpy.mock.calls, ...infoSpy.mock.calls].flat().map(String).join(' ');
      expect(logged).not.toContain('DO_NOT_LOG_ARG');
      expect(logged).not.toContain('SENSITIVE_GRADE_98_PERCENT');
    } finally {
      logSpy.mockRestore();
      infoSpy.mockRestore();
    }
  });
});
