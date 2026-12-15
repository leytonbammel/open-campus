import { SELF } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';

const EXPECTED_TOOLS = [
  'list_courses',
  'get_course_syllabus',
  'list_assignments',
  'get_assignment',
  'list_modules',
  'list_course_files',
  'read_file',
  'list_announcements',
  'list_discussions',
  'get_grades',
  'get_upcoming',
];

interface RegisteredUser {
  userId: string;
  secret: string;
}

interface JsonRpcResponse {
  jsonrpc?: string;
  id?: number | string | null;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function createPkcePair(): Promise<{ verifier: string; challenge: string }> {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const verifier = base64UrlEncode(bytes);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const challenge = base64UrlEncode(new Uint8Array(digest));
  return { verifier, challenge };
}

async function registerUser(): Promise<RegisteredUser> {
  const res = await SELF.fetch('https://relay.example/api/register', { method: 'POST' });
  expect(res.status).toBe(201);
  const body = (await res.json()) as { user_id: string; secret: string };
  return { userId: body.user_id, secret: body.secret };
}

async function connectExtension(user: RegisteredUser): Promise<{
  ws: WebSocket;
  messages: Array<Record<string, unknown>>;
  waitForMessage: (
    predicate: (msg: Record<string, unknown>) => boolean,
    timeoutMs?: number,
  ) => Promise<Record<string, unknown>>;
}> {
  const ticketRes = await SELF.fetch('https://relay.example/api/ws-ticket', {
    method: 'POST',
    headers: { Authorization: `Bearer ${user.userId}:${user.secret}` },
  });
  expect(ticketRes.status).toBe(200);
  const { ticket } = (await ticketRes.json()) as { ticket: string };

  const wsRes = await SELF.fetch(
    `https://relay.example/ws?userId=${encodeURIComponent(user.userId)}&ticket=${encodeURIComponent(ticket)}`,
    { headers: { Upgrade: 'websocket' } },
  );
  expect(wsRes.status).toBe(101);
  const ws = wsRes.webSocket!;

  const messages: Array<Record<string, unknown>> = [];
  const waiters: Array<{
    predicate: (msg: Record<string, unknown>) => boolean;
    resolve: (msg: Record<string, unknown>) => void;
  }> = [];

  ws.addEventListener('message', (event) => {
    const raw = String(event.data);
    if (!raw.startsWith('{')) return;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    messages.push(parsed);
    for (let i = waiters.length - 1; i >= 0; i--) {
      if (waiters[i]!.predicate(parsed)) {
        const [waiter] = waiters.splice(i, 1);
        waiter!.resolve(parsed);
      }
    }
  });

  ws.accept();

  const waitForMessage = (
    predicate: (msg: Record<string, unknown>) => boolean,
    timeoutMs = 2000,
  ): Promise<Record<string, unknown>> => {
    const existing = messages.find(predicate);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for WS message')), timeoutMs);
      waiters.push({
        predicate,
        resolve: (msg) => {
          clearTimeout(timer);
          resolve(msg);
        },
      });
    });
  };

  await waitForMessage((m) => m.type === 'session_status');
  return { ws, messages, waitForMessage };
}

function extractPairingConfig(html: string): {
  requestId: string;
  pollToken: string;
  statusUrl: string;
  completeUrl: string;
} {
  const match = /const cfg = (\{[\s\S]*?\});/.exec(html);
  if (!match?.[1]) throw new Error('Could not extract pairing cfg from authorize HTML');
  return JSON.parse(match[1]) as {
    requestId: string;
    pollToken: string;
    statusUrl: string;
    completeUrl: string;
  };
}

async function registerOAuthClient(userId: string, clientName = 'Test AI Client'): Promise<string> {
  const res = await SELF.fetch(`https://relay.example/u/${userId}/oauth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: clientName,
      redirect_uris: ['https://client.example/callback'],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    }),
  });
  expect(res.status).toBe(201);
  const body = (await res.json()) as { client_id: string };
  expect(typeof body.client_id).toBe('string');
  return body.client_id;
}

async function authorizeAndGetAccessToken(
  user: RegisteredUser,
  ws: WebSocket,
  waitForMessage: (predicate: (msg: Record<string, unknown>) => boolean) => Promise<Record<string, unknown>>,
): Promise<string> {
  const clientId = await registerOAuthClient(user.userId);
  const { verifier, challenge } = await createPkcePair();
  const redirectUri = 'https://client.example/callback';
  const resource = `https://relay.example/u/${user.userId}/mcp`;
  const state = 'state-xyz-123';

  const authUrl = new URL(`https://relay.example/u/${user.userId}/authorize`);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('scope', 'canvas:read');
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('code_challenge', challenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');
  authUrl.searchParams.set('resource', resource);

  const authRes = await SELF.fetch(authUrl.toString());
  expect(authRes.status).toBe(200);
  expect(authRes.headers.get('X-Frame-Options')).toBe('DENY');
  const html = await authRes.text();
  const cfg = extractPairingConfig(html);

  const pairingMsg = await waitForMessage(
    (m) => m.type === 'pairing_request' && m.requestId === cfg.requestId,
  );
  const code = String(pairingMsg.code);
  expect(code).toMatch(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/);
  expect(html).toContain(code);

  // Pending before decision
  const pendingRes = await SELF.fetch(`https://relay.example${cfg.statusUrl}`);
  expect(pendingRes.status).toBe(200);
  expect(await pendingRes.json()).toEqual({ status: 'pending' });

  // Extension approves over WebSocket
  ws.send(JSON.stringify({ type: 'pairing_decision', requestId: cfg.requestId, approve: true }));

  // Poll until approved
  const approvedRes = await SELF.fetch(`https://relay.example${cfg.statusUrl}`);
  expect(approvedRes.status).toBe(200);
  expect(await approvedRes.json()).toEqual({ status: 'approved' });

  // Complete authorization
  const completeRes = await SELF.fetch(`https://relay.example${cfg.completeUrl}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestId: cfg.requestId, pollToken: cfg.pollToken }),
  });
  expect(completeRes.status).toBe(200);
  const { redirectTo } = (await completeRes.json()) as { redirectTo: string };
  const callbackUrl = new URL(redirectTo);
  expect(callbackUrl.origin + callbackUrl.pathname).toBe(redirectUri);
  expect(callbackUrl.searchParams.get('state')).toBe(state);
  const authCode = callbackUrl.searchParams.get('code');
  expect(authCode).toBeTruthy();

  // Exchange authorization code + PKCE verifier for access token
  const tokenBody = new URLSearchParams({
    grant_type: 'authorization_code',
    code: authCode!,
    redirect_uri: redirectUri,
    client_id: clientId,
    code_verifier: verifier,
    resource,
  });
  const tokenRes = await SELF.fetch(`https://relay.example/u/${user.userId}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: tokenBody.toString(),
  });
  expect(tokenRes.status).toBe(200);
  const tokenJson = (await tokenRes.json()) as { access_token: string; token_type: string };
  expect(tokenJson.token_type.toLowerCase()).toBe('bearer');
  expect(typeof tokenJson.access_token).toBe('string');
  return tokenJson.access_token;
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
        // Ignore SSE keepalive lines.
      }
    }
    if (last) return last;
  }
  throw new Error(`Unexpected MCP response (${response.status}, ${contentType}): ${text.slice(0, 200)}`);
}

async function mcpPost(
  userId: string,
  accessToken: string,
  body: Record<string, unknown>,
  sessionId?: string,
): Promise<{ status: number; body: JsonRpcResponse; sessionId: string | null }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    Authorization: `Bearer ${accessToken}`,
  };
  if (sessionId) headers['Mcp-Session-Id'] = sessionId;

  const response = await SELF.fetch(`https://relay.example/u/${userId}/mcp`, {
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

describe('open-campus relay OAuth 2.1 pairing, 11 MCP tools, isolation, and revocation', () => {
  it('serves RFC 9728, RFC 8414, and RFC 7591 metadata and challenges unauthenticated MCP requests', async () => {
    const user = await registerUser();

    const unauthMcp = await SELF.fetch(`https://relay.example/u/${user.userId}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    });
    expect(unauthMcp.status).toBe(401);
    const wwwAuth = unauthMcp.headers.get('WWW-Authenticate') ?? '';
    expect(wwwAuth).toContain('Bearer');
    expect(wwwAuth).toContain(`/.well-known/oauth-protected-resource/u/${user.userId}/mcp`);

    const prmRes = await SELF.fetch(
      `https://relay.example/.well-known/oauth-protected-resource/u/${user.userId}/mcp`,
    );
    expect(prmRes.status).toBe(200);
    const prm = (await prmRes.json()) as {
      resource: string;
      authorization_servers: string[];
    };
    expect(prm.resource).toBe(`https://relay.example/u/${user.userId}/mcp`);
    expect(prm.authorization_servers).toContain(`https://relay.example/u/${user.userId}`);

    const asRes = await SELF.fetch(
      `https://relay.example/.well-known/oauth-authorization-server/u/${user.userId}`,
    );
    expect(asRes.status).toBe(200);
    const asMeta = (await asRes.json()) as {
      issuer: string;
      authorization_endpoint: string;
      token_endpoint: string;
      registration_endpoint: string;
      code_challenge_methods_supported: string[];
    };
    expect(asMeta.issuer).toBe(`https://relay.example/u/${user.userId}`);
    expect(asMeta.authorization_endpoint).toBe(`https://relay.example/u/${user.userId}/authorize`);
    expect(asMeta.token_endpoint).toBe(`https://relay.example/u/${user.userId}/oauth/token`);
    expect(asMeta.registration_endpoint).toBe(`https://relay.example/u/${user.userId}/oauth/register`);
    expect(asMeta.code_challenge_methods_supported).toContain('S256');

    const aliasRes = await SELF.fetch(
      `https://relay.example/u/${user.userId}/.well-known/oauth-authorization-server`,
    );
    expect(aliasRes.status).toBe(200);
    expect((await aliasRes.json()) as Record<string, unknown>).toEqual(asMeta);
  });

  it('returns 503 on /authorize when the extension is offline and rejects denied pairings with 403', async () => {
    const user = await registerUser();
    const clientId = await registerOAuthClient(user.userId, 'Deny Test Client');
    const { challenge } = await createPkcePair();

    const authUrl = new URL(`https://relay.example/u/${user.userId}/authorize`);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('client_id', clientId);
    authUrl.searchParams.set('redirect_uri', 'https://client.example/callback');
    authUrl.searchParams.set('scope', 'canvas:read');
    authUrl.searchParams.set('state', 'deny-state');
    authUrl.searchParams.set('code_challenge', challenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');
    authUrl.searchParams.set('resource', `https://relay.example/u/${user.userId}/mcp`);

    // Offline -> 503
    const offlineRes = await SELF.fetch(authUrl.toString());
    expect(offlineRes.status).toBe(503);

    // Online -> deny flow
    const { ws, waitForMessage } = await connectExtension(user);
    try {
      const res = await SELF.fetch(authUrl.toString());
      expect(res.status).toBe(200);
      const html = await res.text();
      const cfg = extractPairingConfig(html);
      await waitForMessage((m) => m.type === 'pairing_request' && m.requestId === cfg.requestId);

      ws.send(JSON.stringify({ type: 'pairing_decision', requestId: cfg.requestId, approve: false }));

      const statusRes = await SELF.fetch(`https://relay.example${cfg.statusUrl}`);
      expect(statusRes.status).toBe(200);
      expect(await statusRes.json()).toEqual({ status: 'denied' });

      const completeRes = await SELF.fetch(`https://relay.example${cfg.completeUrl}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId: cfg.requestId, pollToken: cfg.pollToken }),
      });
      expect(completeRes.status).toBe(403);
    } finally {
      ws.close(1000, 'done');
    }
  });

  it('completes OAuth 2.1 pairing, serves all 11 read-only MCP tools, isolates users, and revokes all sessions', async () => {
    const logSpy = vi.spyOn(console, 'log');
    const infoSpy = vi.spyOn(console, 'info');

    const userA = await registerUser();
    const userB = await registerUser();
    const { ws: wsA, waitForMessage: waitA } = await connectExtension(userA);
    const { ws: wsB } = await connectExtension(userB);

    const seenCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
    wsA.addEventListener('message', (event) => {
      const raw = String(event.data);
      if (!raw.startsWith('{')) return;
      const msg = JSON.parse(raw) as {
        type?: string;
        id?: string;
        name?: string;
        args?: Record<string, unknown>;
      };
      if (msg.type === 'tool_call' && msg.id && msg.name) {
        seenCalls.push({ name: msg.name, args: msg.args ?? {} });
        const result =
          msg.name === 'list_courses'
            ? { courses: [{ id: '101', name: 'CONFIDENTIAL_BIO_101' }] }
            : { text: 'CONFIDENTIAL_SYLLABUS_TEXT', truncated: false };
        wsA.send(JSON.stringify({ type: 'tool_result', id: msg.id, ok: true, result }));
      }
    });

    try {
      const accessTokenA = await authorizeAndGetAccessToken(userA, wsA, waitA);

      // Verify extension was notified of active session count = 1
      await waitA((m) => m.type === 'session_status' && m.activeSessionCount === 1);

      // Initialize MCP
      const init = await mcpPost(userA.userId, accessTokenA, {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'oauth-test-client', version: '0.1.0' },
        },
      });
      expect(init.status).toBe(200);
      expect(init.body.error).toBeUndefined();

      // List tools -> exact 11 read-only tools
      const list = await mcpPost(
        userA.userId,
        accessTokenA,
        { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
        init.sessionId ?? undefined,
      );
      expect(list.status).toBe(200);
      const tools = (list.body.result?.tools ?? []) as Array<{
        name: string;
        annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
      }>;
      expect(tools.map((t) => t.name)).toEqual(EXPECTED_TOOLS);
      for (const tool of tools) {
        expect(tool.annotations?.readOnlyHint).toBe(true);
        expect(tool.annotations?.destructiveHint).toBe(false);
      }

      // Call list_courses & read_file through authenticated MCP endpoint
      const coursesCall = await mcpPost(
        userA.userId,
        accessTokenA,
        { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'list_courses', arguments: {} } },
        init.sessionId ?? undefined,
      );
      expect(coursesCall.status).toBe(200);
      expect(coursesCall.body.result?.isError).not.toBe(true);
      const coursesContent = (coursesCall.body.result?.content ?? []) as Array<{ text: string }>;
      expect(JSON.parse(coursesContent[0]?.text ?? '{}')).toEqual({
        courses: [{ id: '101', name: 'CONFIDENTIAL_BIO_101' }],
      });

      const readFileCall = await mcpPost(
        userA.userId,
        accessTokenA,
        {
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: { name: 'read_file', arguments: { course_id: '101', file_id: '555', max_chars: 1000 } },
        },
        init.sessionId ?? undefined,
      );
      expect(readFileCall.status).toBe(200);
      expect(readFileCall.body.result?.isError).not.toBe(true);
      expect(seenCalls).toEqual([
        { name: 'list_courses', args: {} },
        { name: 'read_file', args: { course_id: '101', file_id: '555', max_chars: 1000 } },
      ]);

      // Cross-user isolation: userA's token MUST be rejected on userB's MCP endpoint
      const crossUserRes = await SELF.fetch(`https://relay.example/u/${userB.userId}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          Authorization: `Bearer ${accessTokenA}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 5,
          method: 'tools/call',
          params: { name: 'list_courses', arguments: {} },
        }),
      });
      expect([401, 403]).toContain(crossUserRes.status);

      // Revoke all sessions for userA
      const revokeRes = await SELF.fetch('https://relay.example/api/revoke-all', {
        method: 'POST',
        headers: { Authorization: `Bearer ${userA.userId}:${userA.secret}` },
      });
      expect(revokeRes.status).toBe(200);
      expect(await revokeRes.json()).toEqual({ ok: true, revokedCount: 1 });

      // Extension receives activeSessionCount = 0
      await waitA((m) => m.type === 'session_status' && m.activeSessionCount === 0);

      // Previously valid Bearer token is now rejected with 401
      const afterRevoke = await SELF.fetch(`https://relay.example/u/${userA.userId}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          Authorization: `Bearer ${accessTokenA}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 6,
          method: 'tools/call',
          params: { name: 'list_courses', arguments: {} },
        }),
      });
      expect(afterRevoke.status).toBe(401);

      // Zero tool content logged
      const logged = [...logSpy.mock.calls, ...infoSpy.mock.calls].flat().map(String).join(' ');
      expect(logged).not.toContain('CONFIDENTIAL_BIO_101');
      expect(logged).not.toContain('CONFIDENTIAL_SYLLABUS_TEXT');
    } finally {
      wsA.close(1000, 'done');
      wsB.close(1000, 'done');
      logSpy.mockRestore();
      infoSpy.mockRestore();
    }
  });
});
