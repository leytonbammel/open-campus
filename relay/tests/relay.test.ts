import { SELF, env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { HEARTBEAT_PING, HEARTBEAT_PONG } from '../src/protocol';
import type { Env } from '../src/relay-session';

const typedEnv = env as unknown as Env;

interface JsonRpcResponse {
  jsonrpc?: string;
  id?: number | string | null;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}

async function parseMcpResponse(response: Response): Promise<JsonRpcResponse> {
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    return (await response.json()) as JsonRpcResponse;
  }
  const text = await response.text();
  if (contentType.includes('text/event-stream')) {
    let last: JsonRpcResponse | null = null;
    for (const line of text.split(/\r?\n/)) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (!data) continue;
      try {
        last = JSON.parse(data) as JsonRpcResponse;
      } catch {
        // Ignore non-JSON SSE keepalive lines.
      }
    }
    if (last) return last;
  }
  throw new Error(`Unexpected MCP response (${response.status}, ${contentType}): ${text.slice(0, 200)}`);
}

async function mcpPost(
  path: string,
  body: Record<string, unknown>,
  sessionId?: string,
): Promise<{ status: number; body: JsonRpcResponse; sessionId: string | null }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  };
  if (sessionId) headers['Mcp-Session-Id'] = sessionId;

  const response = await SELF.fetch(`https://relay.example${path}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  return {
    status: response.status,
    body: await parseMcpResponse(response),
    sessionId: response.headers.get('Mcp-Session-Id'),
  };
}

async function connectExtensionSocket(userId: string): Promise<WebSocket> {
  const res = await SELF.fetch(`https://relay.example/ws?userId=${encodeURIComponent(userId)}`, {
    headers: { Upgrade: 'websocket' },
  });
  expect(res.status).toBe(101);
  const ws = res.webSocket;
  if (!ws) throw new Error('Expected WebSocket from /ws upgrade');
  ws.accept();
  return ws;
}

describe('open-campus relay spike', () => {
  it('serves /health and CORS preflight on /mcp', async () => {
    const health = await SELF.fetch('https://relay.example/health');
    expect(health.status).toBe(200);
    expect(health.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(await health.json()).toEqual({ ok: true, mode: 'spike' });

    const preflight = await SELF.fetch('https://relay.example/mcp', { method: 'OPTIONS' });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(preflight.headers.get('Access-Control-Allow-Headers')).toContain('Mcp-Session-Id');
  });

  it('auto-responds to heartbeat ping with pong over WebSocket', async () => {
    const ws = await connectExtensionSocket('ping-user');
    try {
      const pongPromise = new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('pong timeout')), 2000);
        ws.addEventListener(
          'message',
          (event) => {
            clearTimeout(timer);
            resolve(String(event.data));
          },
          { once: true },
        );
      });

      ws.send(HEARTBEAT_PING);
      expect(await pongPromise).toBe(HEARTBEAT_PONG);
    } finally {
      ws.close(1000, 'done');
    }
  });

  it('routes Streamable HTTP initialize, tools/list, and tools/call ping_extension over the user WebSocket', async () => {
    const userId = 'roundtrip-user';
    const ws = await connectExtensionSocket(userId);
    const seenCalls: Array<{ name: string; args: Record<string, unknown> }> = [];

    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data)) as {
        type?: string;
        id?: string;
        name?: string;
        args?: Record<string, unknown>;
      };
      if (msg.type === 'tool_call' && msg.id && msg.name) {
        seenCalls.push({ name: msg.name, args: msg.args ?? {} });
        ws.send(
          JSON.stringify({
            type: 'tool_result',
            id: msg.id,
            ok: true,
            result: { pong: true, echo: msg.args?.message ?? '' },
          }),
        );
      }
    });

    try {
      const init = await mcpPost(`/mcp?userId=${userId}`, {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'relay-test', version: '0.1.0' },
        },
      });
      expect(init.status).toBe(200);
      expect(init.body.error).toBeUndefined();

      const list = await mcpPost(
        `/mcp?userId=${userId}`,
        { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
        init.sessionId ?? undefined,
      );
      expect(list.status).toBe(200);
      const tools = (list.body.result?.tools ?? []) as Array<{ name: string }>;
      expect(tools.map((t) => t.name)).toContain('ping_extension');

      const call = await mcpPost(
        `/mcp?userId=${userId}`,
        {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: 'ping_extension', arguments: { message: 'hello-relay' } },
        },
        init.sessionId ?? undefined,
      );
      expect(call.status).toBe(200);
      expect(call.body.result?.isError).not.toBe(true);
      const content = (call.body.result?.content ?? []) as Array<{ type: string; text: string }>;
      expect(JSON.parse(content[0]?.text ?? '{}')).toEqual({ pong: true, echo: 'hello-relay' });
      expect(seenCalls).toEqual([{ name: 'ping_extension', args: { message: 'hello-relay' } }]);
    } finally {
      ws.close(1000, 'done');
    }
  });

  it('returns an offline MCP tool error when no extension socket is connected', async () => {
    const call = await mcpPost('/mcp?userId=offline-user', {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'ping_extension', arguments: { message: 'anyone?' } },
    });
    expect(call.status).toBe(200);
    expect(call.body.result?.isError).toBe(true);
    const content = (call.body.result?.content ?? []) as Array<{ type: string; text: string }>;
    expect(content[0]?.text.toLowerCase()).toContain('offline');
  });

  it('fails fast with offline when the extension disconnects mid-call', async () => {
    const userId = 'disconnect-mid-call';
    const ws = await connectExtensionSocket(userId);

    ws.addEventListener(
      'message',
      () => {
        ws.close(1001, 'going away');
      },
      { once: true },
    );

    const call = await mcpPost(`/mcp?userId=${userId}`, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'ping_extension', arguments: { message: 'drop' } },
    });
    expect(call.status).toBe(200);
    expect(call.body.result?.isError).toBe(true);
    const content = (call.body.result?.content ?? []) as Array<{ type: string; text: string }>;
    expect(content[0]?.text.toLowerCase()).toContain('disconnected');
  });

  it('times out cleanly when the extension does not respond', async () => {
    const userId = 'timeout-user';
    const ws = await connectExtensionSocket(userId);
    try {
      const stub = typedEnv.RELAY_SESSION.get(typedEnv.RELAY_SESSION.idFromName(userId));
      const outcome = await stub.callTool('ping_extension', { message: 'slow' }, 50);
      expect(outcome).toEqual({
        ok: false,
        code: 'timeout',
        error: 'Timed out waiting for browser extension.',
      });
    } finally {
      ws.close(1000, 'done');
    }
  });

  it('closes the previous socket when the same user reconnects', async () => {
    const userId = 'replace-user';
    const first = await connectExtensionSocket(userId);
    const firstClosed = new Promise<number>((resolve) => {
      first.addEventListener('close', (ev) => resolve(ev.code), { once: true });
    });

    const second = await connectExtensionSocket(userId);
    try {
      expect(await firstClosed).toBe(4000);
      const stub = typedEnv.RELAY_SESSION.get(typedEnv.RELAY_SESSION.idFromName(userId));
      expect(await stub.isConnected()).toBe(true);
    } finally {
      second.close(1000, 'done');
    }
  });
});
