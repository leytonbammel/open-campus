import {
  AuthorizationError,
  OAuthAuthorizationServer,
  OAuthResourceServer,
  type AuthRequest,
  type OAuthHelpers,
} from '@cloudflare/workers-oauth-provider';
import { createMcpHandler } from 'agents/mcp/server';
import { renderErrorPage, renderPairingPage } from './authorize-page';
import { createRelayMcpServer } from './mcp-server';
import {
  generatePairingCode,
  generateRandomToken,
  generateUserId,
  parseBearerCredentials,
  parseUserId,
} from './protocol';
import { RelaySession, type Env } from './relay-session';

export { RelaySession };
export type { Env };

interface AuthProps {
  userId: string;
}

const SCOPES = ['canvas:read'];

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

function createUserAuthServer(origin: string, userId: string): OAuthAuthorizationServer<Env> {
  const issuer = `${origin}/u/${userId}`;
  const resource = `${origin}/u/${userId}/mcp`;
  return new OAuthAuthorizationServer<Env>({
    issuer,
    resources: [resource],
    defaultResource: resource,
    authorizeEndpoint: `${issuer}/authorize`,
    tokenEndpoint: `${issuer}/oauth/token`,
    clientRegistrationEndpoint: `${issuer}/oauth/register`,
    scopesSupported: SCOPES,
    allowPrivateUseRedirectUris: true,
    clientIdMetadataDocumentEnabled: true,
  });
}

function createUserResourceServer(
  origin: string,
  userId: string,
  authServer: OAuthAuthorizationServer<Env>,
): OAuthResourceServer<Env, AuthProps> {
  const issuer = `${origin}/u/${userId}`;
  const resource = `${origin}/u/${userId}/mcp`;
  return new OAuthResourceServer<Env, AuthProps>({
    resourceMetadata: {
      resource,
      authorization_servers: [issuer],
      resource_name: 'OpenCampus Canvas MCP',
    },
    requiredScopes: SCOPES,
    validateToken: (env) => (res, token) => authServer.validateToken<AuthProps>(res, token, env),
    handler: {
      async fetch(request, env, ctx) {
        if (ctx.props?.userId !== userId || (ctx.auth.userId && ctx.auth.userId !== userId)) {
          return Response.json({ error: 'forbidden' }, { status: 403 });
        }
        const mcpHandler = createMcpHandler(() => createRelayMcpServer(env, userId), {
          route: `/u/${userId}/mcp`,
          corsOptions: {
            origin: '*',
            methods: 'GET, POST, DELETE, OPTIONS',
            headers: 'Content-Type, Accept, Authorization, MCP-Protocol-Version, Mcp-Session-Id',
            exposeHeaders: 'Mcp-Session-Id',
          },
          allowedOriginHostnames: '*',
        });
        return mcpHandler(request, env, ctx);
      },
    },
  });
}

async function countUserGrants(oauth: OAuthHelpers, userId: string): Promise<number> {
  let count = 0;
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const res = await oauth.listUserGrants(userId, { limit: 100, cursor });
    count += res.items.length;
    if (!res.cursor) break;
    cursor = res.cursor;
  }
  return count;
}

async function revokeAllUserGrants(oauth: OAuthHelpers, userId: string): Promise<number> {
  let revoked = 0;
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const res = await oauth.listUserGrants(userId, { limit: 100, cursor });
    for (const grant of res.items) {
      await oauth.revokeGrant(grant.id, userId);
      revoked += 1;
    }
    if (!res.cursor) break;
    cursor = res.cursor;
  }
  return revoked;
}

function buildErrorRedirectUrl(
  redirectUri: string,
  code: string,
  description: string,
  state?: string,
  issuer?: string,
): string | null {
  try {
    const url = new URL(redirectUri);
    url.searchParams.set('error', code);
    url.searchParams.set('error_description', description);
    if (state) url.searchParams.set('state', state);
    if (issuer) url.searchParams.set('iss', issuer);
    return url.toString();
  } catch {
    return null;
  }
}

const PROTECTED_RESOURCE_RE = /^\/\.well-known\/oauth-protected-resource\/u\/([^/]+)\/mcp$/;
const AUTH_SERVER_META_RE = /^\/\.well-known\/oauth-authorization-server\/u\/([^/]+)$/;
const USER_ROUTE_RE = /^\/u\/([^/]+)(\/.*)$/;

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const origin = url.origin;

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (url.pathname === '/health' && request.method === 'GET') {
      return withCors(Response.json({ ok: true }));
    }

    // -------------------------------------------------------------------------
    // Extension registration, WS ticket issuance, and session revocation
    // -------------------------------------------------------------------------
    if (url.pathname === '/api/register' && request.method === 'POST') {
      const userId = generateUserId();
      const secret = generateRandomToken(32);
      const stub = env.RELAY_SESSION.get(env.RELAY_SESSION.idFromName(userId));
      const created = await stub.register(userId, secret);
      if (!created) {
        return withCors(Response.json({ error: 'registration-conflict' }, { status: 409 }));
      }
      return withCors(
        Response.json(
          { user_id: userId, secret },
          { status: 201, headers: { 'Cache-Control': 'no-store' } },
        ),
      );
    }

    if (url.pathname === '/api/ws-ticket' && request.method === 'POST') {
      const creds = parseBearerCredentials(request.headers.get('Authorization'));
      if (!creds) {
        return withCors(Response.json({ error: 'unauthorized' }, { status: 401 }));
      }
      const stub = env.RELAY_SESSION.get(env.RELAY_SESSION.idFromName(creds.userId));
      const issued = await stub.issueWsTicket(creds.secret);
      if (!issued.ok) {
        return withCors(Response.json({ error: 'unauthorized' }, { status: 401 }));
      }
      return withCors(
        Response.json(
          { ticket: issued.ticket },
          { status: 200, headers: { 'Cache-Control': 'no-store' } },
        ),
      );
    }

    if (url.pathname === '/api/revoke-all' && request.method === 'POST') {
      const creds = parseBearerCredentials(request.headers.get('Authorization'));
      if (!creds) {
        return withCors(Response.json({ error: 'unauthorized' }, { status: 401 }));
      }
      const stub = env.RELAY_SESSION.get(env.RELAY_SESSION.idFromName(creds.userId));
      const valid = await stub.verifySecret(creds.secret);
      if (!valid) {
        return withCors(Response.json({ error: 'unauthorized' }, { status: 401 }));
      }
      const oauth = createUserAuthServer(origin, creds.userId).getOAuthApi(env);
      const revokedCount = await revokeAllUserGrants(oauth, creds.userId);
      await stub.setActiveSessionCount(0);
      return withCors(
        Response.json(
          { ok: true, revokedCount },
          { status: 200, headers: { 'Cache-Control': 'no-store' } },
        ),
      );
    }

    // -------------------------------------------------------------------------
    // Authenticated Extension WebSocket upgrade
    // -------------------------------------------------------------------------
    if (url.pathname === '/ws') {
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
        return withCors(new Response('Expected Upgrade: websocket', { status: 426 }));
      }
      const userId = parseUserId(url.searchParams.get('userId'));
      if (!userId) {
        return withCors(Response.json({ error: 'invalid-user-id' }, { status: 400 }));
      }
      const stub = env.RELAY_SESSION.get(env.RELAY_SESSION.idFromName(userId));
      if (!(await stub.isRegistered())) {
        return withCors(Response.json({ error: 'unauthorized' }, { status: 401 }));
      }
      let activeSessions = 0;
      try {
        const oauth = createUserAuthServer(origin, userId).getOAuthApi(env);
        activeSessions = await countUserGrants(oauth, userId);
      } catch {
        activeSessions = 0;
      }
      const forwardUrl = new URL(request.url);
      forwardUrl.searchParams.set('activeSessions', String(activeSessions));
      return stub.fetch(new Request(forwardUrl.toString(), request));
    }

    // -------------------------------------------------------------------------
    // RFC 9728 Protected Resource Metadata & RFC 8414 Authorization Server Metadata
    // -------------------------------------------------------------------------
    const prMatch = PROTECTED_RESOURCE_RE.exec(url.pathname);
    if (prMatch?.[1]) {
      const userId = parseUserId(prMatch[1]);
      if (!userId) return withCors(Response.json({ error: 'invalid-user-id' }, { status: 400 }));
      const authServer = createUserAuthServer(origin, userId);
      const resourceServer = createUserResourceServer(origin, userId, authServer);
      return withCors(await resourceServer.fetch(request, env, ctx));
    }

    const asMatch = AUTH_SERVER_META_RE.exec(url.pathname);
    if (asMatch?.[1]) {
      const userId = parseUserId(asMatch[1]);
      if (!userId) return withCors(Response.json({ error: 'invalid-user-id' }, { status: 400 }));
      const authServer = createUserAuthServer(origin, userId);
      return withCors(await authServer.fetch(request, env, ctx));
    }

    // -------------------------------------------------------------------------
    // Per-user OAuth & MCP routes: /u/<userId>/...
    // -------------------------------------------------------------------------
    const userRoute = USER_ROUTE_RE.exec(url.pathname);
    if (userRoute?.[1] && userRoute[2]) {
      const userId = parseUserId(userRoute[1]);
      const subpath = userRoute[2];
      if (!userId) {
        return withCors(Response.json({ error: 'invalid-user-id' }, { status: 400 }));
      }

      const authServer = createUserAuthServer(origin, userId);

      // Compatibility alias if a client requests /u/<userId>/.well-known/oauth-authorization-server
      if (subpath === '/.well-known/oauth-authorization-server' && request.method === 'GET') {
        const canonical = new URL(request.url);
        canonical.pathname = `/.well-known/oauth-authorization-server/u/${userId}`;
        return withCors(await authServer.fetch(new Request(canonical.toString(), request), env, ctx));
      }

      // Dynamic client registration & token endpoint
      if (subpath === '/oauth/register' || subpath === '/oauth/token') {
        return withCors(await authServer.fetch(request, env, ctx));
      }

      // Protected MCP endpoint
      if (subpath === '/mcp') {
        const resourceServer = createUserResourceServer(origin, userId, authServer);
        return withCors(await resourceServer.fetch(request, env, ctx));
      }

      // Interactive pairing-code OAuth authorize endpoint
      if (subpath === '/authorize' && request.method === 'GET') {
        const stub = env.RELAY_SESSION.get(env.RELAY_SESSION.idFromName(userId));
        if (!(await stub.isRegistered())) {
          return renderErrorPage(
            'Unknown OpenCampus connector',
            'This connector URL is not registered. Copy the latest Connector URL from the OpenCampus AI access tab.',
            404,
          );
        }

        const oauth = authServer.getOAuthApi(env);
        let authRequest: AuthRequest;
        try {
          authRequest = await oauth.parseAuthRequest(request);
        } catch (err) {
          if (err instanceof AuthorizationError) {
            if (err.redirectUri) {
              const target = buildErrorRedirectUrl(
                err.redirectUri,
                err.code,
                err.description,
                err.state,
                err.issuer,
              );
              if (target) return Response.redirect(target, 302);
            }
            return renderErrorPage('Invalid authorization request', err.description, 400);
          }
          return renderErrorPage('Invalid authorization request', 'Could not parse OAuth request.', 400);
        }

        let clientName = authRequest.clientId;
        try {
          const client = await oauth.lookupClient(authRequest.clientId);
          if (client?.clientName) clientName = client.clientName;
        } catch {
          // Keep clientId as display fallback.
        }

        const code = generatePairingCode();
        const pairing = await stub.createPairingRequest({
          code,
          clientName,
          authRequestJson: JSON.stringify(authRequest),
        });

        if (!pairing.ok) {
          return renderErrorPage(
            'Browser extension offline',
            'Open Chrome with OpenCampus AI access turned on, then refresh this page to pair your AI client.',
            503,
          );
        }

        const denyRedirectUrl = buildErrorRedirectUrl(
          authRequest.redirectUri,
          'access_denied',
          'The user denied the authorization request in OpenCampus.',
          authRequest.state,
          authRequest.issuer,
        );

        return renderPairingPage({
          userId,
          requestId: pairing.requestId,
          pollToken: pairing.pollToken,
          code,
          clientName,
          expiresAt: pairing.expiresAt,
          denyRedirectUrl,
        });
      }

      // Pairing status poll (scoped to browser tab's pollToken)
      if (subpath === '/oauth/pairing-status' && request.method === 'GET') {
        const requestId = url.searchParams.get('requestId') ?? '';
        const pollToken = url.searchParams.get('pollToken') ?? '';
        if (!requestId || !pollToken) {
          return Response.json(
            { status: 'invalid' },
            { status: 400, headers: { 'Cache-Control': 'no-store' } },
          );
        }
        const stub = env.RELAY_SESSION.get(env.RELAY_SESSION.idFromName(userId));
        const status = await stub.getPairingStatus(requestId, pollToken);
        return Response.json({ status }, { status: 200, headers: { 'Cache-Control': 'no-store' } });
      }

      // Pairing completion after extension approval
      if (subpath === '/oauth/complete' && request.method === 'POST') {
        let body: { requestId?: unknown; pollToken?: unknown };
        try {
          body = (await request.json()) as { requestId?: unknown; pollToken?: unknown };
        } catch {
          return Response.json(
            { error: 'Invalid JSON body.' },
            { status: 400, headers: { 'Cache-Control': 'no-store' } },
          );
        }
        const requestId = typeof body.requestId === 'string' ? body.requestId : '';
        const pollToken = typeof body.pollToken === 'string' ? body.pollToken : '';
        if (!requestId || !pollToken) {
          return Response.json(
            { error: 'Missing requestId or pollToken.' },
            { status: 400, headers: { 'Cache-Control': 'no-store' } },
          );
        }

        const stub = env.RELAY_SESSION.get(env.RELAY_SESSION.idFromName(userId));
        const consumed = await stub.consumeApprovedPairing(requestId, pollToken);
        if (!consumed.ok) {
          return Response.json(
            { error: `Pairing request is ${consumed.status}.` },
            { status: consumed.status === 'denied' ? 403 : 400, headers: { 'Cache-Control': 'no-store' } },
          );
        }

        const authRequest = JSON.parse(consumed.authRequestJson) as AuthRequest;
        const oauth = authServer.getOAuthApi(env);
        const { redirectTo } = await oauth.completeAuthorization({
          request: authRequest,
          userId,
          scope: SCOPES,
          metadata: { clientName: consumed.clientName },
          props: { userId } satisfies AuthProps,
        });

        try {
          const activeCount = await countUserGrants(oauth, userId);
          await stub.setActiveSessionCount(activeCount);
        } catch {
          // Best-effort badge sync.
        }

        return Response.json(
          { redirectTo },
          { status: 200, headers: { 'Cache-Control': 'no-store' } },
        );
      }
    }

    return withCors(Response.json({ error: 'not-found' }, { status: 404 }));
  },
} satisfies ExportedHandler<Env>;
