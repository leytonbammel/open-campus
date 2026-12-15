import { createMcpHandler } from 'agents/mcp/server';
import { createSpikeMcpServer } from './mcp-server';
import { DEFAULT_SPIKE_USER_ID, parseUserId } from './protocol';
import { RelaySession, type Env } from './relay-session';

export { RelaySession };
export type { Env };

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers':
    'Content-Type, Accept, Authorization, MCP-Protocol-Version, Mcp-Session-Id',
  'Access-Control-Expose-Headers': 'Mcp-Session-Id',
};

function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(CORS_HEADERS)) {
    if (!headers.has(key)) headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function resolveUserId(url: URL): { ok: true; userId: string } | { ok: false } {
  const raw = url.searchParams.get('userId');
  if (raw === null) return { ok: true, userId: DEFAULT_SPIKE_USER_ID };
  const parsed = parseUserId(raw);
  return parsed ? { ok: true, userId: parsed } : { ok: false };
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (url.pathname === '/health' && request.method === 'GET') {
      return withCors(Response.json({ ok: true, mode: 'spike' }));
    }

    if (url.pathname === '/ws') {
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
        return withCors(new Response('Expected Upgrade: websocket', { status: 426 }));
      }
      const user = resolveUserId(url);
      if (!user.ok) {
        return withCors(Response.json({ error: 'invalid-user-id' }, { status: 400 }));
      }
      const stub = env.RELAY_SESSION.get(env.RELAY_SESSION.idFromName(user.userId));
      return stub.fetch(request);
    }

    if (url.pathname === '/mcp') {
      const user = resolveUserId(url);
      if (!user.ok) {
        return withCors(Response.json({ error: 'invalid-user-id' }, { status: 400 }));
      }
      const handler = createMcpHandler(() => createSpikeMcpServer(env, user.userId), {
        route: '/mcp',
        corsOptions: {
          origin: '*',
          methods: 'GET, POST, DELETE, OPTIONS',
          headers: 'Content-Type, Accept, Authorization, MCP-Protocol-Version, Mcp-Session-Id',
          exposeHeaders: 'Mcp-Session-Id',
        },
        // Spike mode accepts requests from Chrome extension origins (`chrome-extension://...`).
        allowedOriginHostnames: '*',
      });
      const response = await handler(request, env, ctx);
      return withCors(response);
    }

    return withCors(Response.json({ error: 'not-found' }, { status: 404 }));
  },
} satisfies ExportedHandler<Env>;
