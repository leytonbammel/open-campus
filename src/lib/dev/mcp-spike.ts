import { browser, type Browser } from 'wxt/browser';
import { isMcpRelayConfigured, MCP_RELAY_URL, relayWebSocketUrl } from '../mcp/config';
import { isCanvasOriginUrl, listCustomSites } from '../sites';
import { readKnownCourses } from '../storage/known-courses';

// Dev-only probe for Phase 1 MCP spikes:
// - Spike 1: Service-worker cookie fetch against a real logged-in Canvas session
// - Spike 2: File discovery + public_url host + download redirect host/CORS behavior
// - Spike 3: Extension offscreen extraction decision sanity check
// - Spike 4: Cloudflare Worker + Durable Object WebSocket & Streamable HTTP MCP round trip
//
// Security rule: the report MUST NEVER include response bodies, user IDs/names/emails,
// course names/codes/grades, file names, file bytes/text, or pre-signed URL paths/queries.

const HEARTBEAT_PING = '{"type":"ping"}';
const HEARTBEAT_PONG = '{"type":"pong"}';
const HEARTBEAT_INTERVAL_MS = 20_000;
const WS_CONNECT_TIMEOUT_MS = 5_000;
const MAX_COURSES_TO_SCAN_FOR_FILES = 10;
const MAX_SPIKE_FILE_BYTES = 25 * 1024 * 1024;
const PREFERRED_CONTENT_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
];
const USER_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const NUMERIC_ID_RE = /^\d+$/;

export interface McpSpikeStepResult {
  step: string;
  ok: boolean;
  status?: number;
  detail: Record<string, unknown>;
}

export interface McpSpikeReport {
  startedAt: string;
  finishedAt: string;
  context: 'service-worker' | 'extension-page';
  hostPermissionHasAllUrls: boolean | null;
  canvasOrigin: string | null;
  hasCanvasOriginPermission: boolean | null;
  openCanvasTabCount: number | null;
  spike3Decision: 'extension-offscreen';
  offscreenDocumentOpen: boolean | null;
  relayUrl: string;
  ok: boolean;
  steps: McpSpikeStepResult[];
}

export interface McpSpikeOptions {
  canvasOrigin?: string;
  courseId?: string;
  fileId?: string;
  relayUrl?: string;
}

export interface SpikeWebSocket {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: string, listener: (event: any) => void, options?: { once?: boolean }): void;
  removeEventListener(type: string, listener: (event: any) => void): void;
}

export interface McpSpikeDeps {
  fetch: typeof globalThis.fetch;
  createWebSocket: (url: string) => SpikeWebSocket;
  listCustomSites: () => Promise<string[]>;
  queryTabs: (queryInfo: { url: string[] }) => Promise<Browser.tabs.Tab[]>;
  readKnownOrigins: () => Promise<string[]>;
  permissionsContains: (permissions: { origins: string[] }) => Promise<boolean>;
  hasOffscreenDocument: () => Promise<boolean | null>;
  context: 'service-worker' | 'extension-page';
  now: () => Date;
  randomId: () => string;
  sleep: (ms: number) => Promise<void>;
}

export interface McpSpikeSocketStatus {
  ok: boolean;
  connected: boolean;
  userId: string;
  relayUrl: string;
  error?: string;
}

interface CanvasFileCandidate {
  id: string;
  url: string;
  contentType: string | null;
  sizeBytes: number | null;
}

interface JsonRpcResponse {
  jsonrpc?: string;
  id?: number | string | null;
  result?: Record<string, unknown>;
  error?: { code?: number; message?: string };
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function extractHostInfo(rawUrl: string | undefined | null): { host: string | null; origin: string | null } {
  if (!rawUrl) return { host: null, origin: null };
  try {
    const parsed = new URL(rawUrl);
    return { host: parsed.host || null, origin: parsed.origin === 'null' ? null : parsed.origin };
  } catch {
    return { host: null, origin: null };
  }
}

function parseCanvasJson(text: string): { ok: true; data: unknown } | { ok: false } {
  try {
    return { ok: true, data: JSON.parse(text.replace(/^while\(1\);/, '')) };
  } catch {
    return { ok: false };
  }
}

function normalizeOriginInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`);
    if (parsed.protocol !== 'https:' || parsed.username !== '' || parsed.password !== '') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function moreRecentTab(a: Browser.tabs.Tab, b: Browser.tabs.Tab): number {
  if (a.active !== b.active) return a.active ? -1 : 1;
  const accessedA = a.lastAccessed ?? 0;
  const accessedB = b.lastAccessed ?? 0;
  if (accessedA !== accessedB) return accessedB - accessedA;
  return (b.id ?? 0) - (a.id ?? 0);
}

function toNumericId(value: unknown): string | null {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) return String(value);
  if (typeof value === 'string' && NUMERIC_ID_RE.test(value.trim())) return value.trim();
  return null;
}

function isPreferredFile(candidate: CanvasFileCandidate): boolean {
  const ct = (candidate.contentType ?? '').toLowerCase();
  return PREFERRED_CONTENT_TYPES.some((pref) => ct.startsWith(pref));
}

function parseFileCandidate(raw: unknown): CanvasFileCandidate | null {
  const rec = asRecord(raw);
  if (rec.locked === true || rec.locked_for_user === true) return null;
  const id = toNumericId(rec.id);
  const url = typeof rec.url === 'string' && rec.url.startsWith('https://') ? rec.url : null;
  if (!id || !url) return null;
  const sizeBytes = typeof rec.size === 'number' && Number.isFinite(rec.size) ? rec.size : null;
  if (sizeBytes !== null && sizeBytes > MAX_SPIKE_FILE_BYTES) return null;
  const contentType =
    typeof rec['content-type'] === 'string'
      ? rec['content-type']
      : typeof rec.content_type === 'string'
        ? rec.content_type
        : null;
  return { id, url, contentType, sizeBytes };
}

async function parseMcpHttpResponse(response: Response): Promise<JsonRpcResponse> {
  const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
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
  throw new Error(`Unexpected MCP HTTP response (${response.status}, ${contentType || 'no content-type'})`);
}

function waitForSocketOpen(ws: SpikeWebSocket, timeoutMs: number): Promise<void> {
  if (ws.readyState === 1) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('WebSocket open timeout'));
    }, timeoutMs);
    const onOpen = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error('WebSocket failed to open'));
    };
    const onClose = (ev: { code?: number }) => {
      cleanup();
      reject(new Error(`WebSocket closed before open (code ${ev?.code ?? 'unknown'})`));
    };
    const cleanup = () => {
      clearTimeout(timer);
      ws.removeEventListener('open', onOpen);
      ws.removeEventListener('error', onError);
      ws.removeEventListener('close', onClose);
    };
    ws.addEventListener('open', onOpen, { once: true });
    ws.addEventListener('error', onError, { once: true });
    ws.addEventListener('close', onClose, { once: true });
  });
}

function defaultDeps(): McpSpikeDeps {
  return {
    fetch: globalThis.fetch.bind(globalThis),
    createWebSocket: (url: string) => new WebSocket(url) as unknown as SpikeWebSocket,
    listCustomSites,
    queryTabs: (queryInfo) => browser.tabs.query(queryInfo),
    readKnownOrigins: async () => (await readKnownCourses()).map((g) => g.origin),
    permissionsContains: (permissions) => browser.permissions.contains(permissions),
    hasOffscreenDocument: async () => {
      const offscreen = browser.offscreen;
      if (!offscreen?.hasDocument) return null;
      return offscreen.hasDocument();
    },
    context: typeof document === 'undefined' ? 'service-worker' : 'extension-page',
    now: () => new Date(),
    randomId: () => crypto.randomUUID(),
    sleep: (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
}

export async function runMcpSpike(
  options: McpSpikeOptions = {},
  depOverrides: Partial<McpSpikeDeps> = {},
): Promise<McpSpikeReport> {
  const deps: McpSpikeDeps = { ...defaultDeps(), ...depOverrides };
  const startedAt = deps.now().toISOString();
  const steps: McpSpikeStepResult[] = [];
  const relayUrl = (options.relayUrl?.trim() || MCP_RELAY_URL).replace(/\/+$/, '');

  let hostPermissionHasAllUrls: boolean | null = null;
  let canvasOrigin: string | null = null;
  let hasCanvasOriginPermission: boolean | null = null;
  let openCanvasTabCount: number | null = null;
  let offscreenDocumentOpen: boolean | null = null;

  try {
    hostPermissionHasAllUrls = await deps.permissionsContains({ origins: ['<all_urls>'] });
  } catch {
    hostPermissionHasAllUrls = null;
  }

  let customSites: string[] = [];
  try {
    customSites = await deps.listCustomSites();
  } catch {
    customSites = [];
  }

  // Resolve and validate Canvas origin (must be *.instructure.com or a granted custom site).
  let openTabs: Browser.tabs.Tab[] = [];
  try {
    openTabs = await deps.queryTabs({ url: ['https://*.instructure.com/*', ...customSites] });
  } catch {
    openTabs = [];
  }

  let originError: string | null = null;
  if (options.canvasOrigin && options.canvasOrigin.trim().length > 0) {
    const normalized = normalizeOriginInput(options.canvasOrigin);
    if (!normalized || !isCanvasOriginUrl(normalized, customSites)) {
      originError = 'Provided Canvas origin is not a permitted Canvas origin (*.instructure.com or granted custom site).';
    } else {
      canvasOrigin = normalized;
    }
  } else {
    const sortedTabs = [...openTabs].sort(moreRecentTab);
    for (const tab of sortedTabs) {
      const origin = extractHostInfo(tab.url).origin;
      if (origin && isCanvasOriginUrl(origin, customSites)) {
        canvasOrigin = origin;
        break;
      }
    }
    if (!canvasOrigin) {
      try {
        const known = await deps.readKnownOrigins();
        canvasOrigin = known.find((origin) => isCanvasOriginUrl(origin, customSites)) ?? null;
      } catch {
        canvasOrigin = null;
      }
    }
    if (!canvasOrigin) {
      originError = 'No Canvas origin detected. Open a Canvas tab or enter your Canvas origin (e.g. https://school.instructure.com).';
    }
  }

  if (canvasOrigin) {
    openCanvasTabCount = openTabs.filter((t) => extractHostInfo(t.url).origin === canvasOrigin).length;
    try {
      hasCanvasOriginPermission = await deps.permissionsContains({ origins: [`${canvasOrigin}/*`] });
    } catch {
      hasCanvasOriginPermission = null;
    }
  } else {
    openCanvasTabCount = openTabs.length;
  }

  // ---------------------------------------------------------------------------
  // Spike 1 & Spike 2: Service-worker cookie fetch and file download redirect hosts
  // ---------------------------------------------------------------------------
  let activeCourseIds: string[] = [];
  let discoveredFile: CanvasFileCandidate | null = null;
  let publicDownloadUrl: string | null = null;

  if (!canvasOrigin) {
    steps.push({
      step: 'spike1-canvas-origin',
      ok: false,
      detail: { error: originError ?? 'No Canvas origin available.' },
    });
  } else {
    // Step 1a: /api/v1/users/self
    try {
      const res = await deps.fetch(`${canvasOrigin}/api/v1/users/self`, {
        method: 'GET',
        credentials: 'include',
        headers: { Accept: 'application/json' },
      });
      const text = await res.text();
      const parsed = parseCanvasJson(text);
      const rec = parsed.ok ? asRecord(parsed.data) : {};
      const hasNumericId = toNumericId(rec.id) !== null;
      const finalInfo = extractHostInfo(res.url);
      steps.push({
        step: 'spike1-sw-fetch-self',
        ok: res.ok && parsed.ok && hasNumericId,
        status: res.status,
        detail: {
          redirected: res.redirected,
          finalHost: finalInfo.host,
          isJson: parsed.ok,
          hasNumericId,
        },
      });
    } catch (err) {
      steps.push({
        step: 'spike1-sw-fetch-self',
        ok: false,
        detail: { error: errorMessage(err) },
      });
    }

    // Step 1b: /api/v1/courses
    try {
      const res = await deps.fetch(
        `${canvasOrigin}/api/v1/courses?enrollment_state=active&per_page=10`,
        {
          method: 'GET',
          credentials: 'include',
          headers: { Accept: 'application/json' },
        },
      );
      const text = await res.text();
      const parsed = parseCanvasJson(text);
      const isList = parsed.ok && Array.isArray(parsed.data);
      if (isList) {
        activeCourseIds = (parsed.data as unknown[])
          .map((item) => toNumericId(asRecord(item).id))
          .filter((id): id is string => id !== null);
      }
      const finalInfo = extractHostInfo(res.url);
      steps.push({
        step: 'spike1-sw-fetch-courses',
        ok: res.ok && isList,
        status: res.status,
        detail: {
          redirected: res.redirected,
          finalHost: finalInfo.host,
          isJson: parsed.ok,
          courseCount: isList ? activeCourseIds.length : 0,
          ...(res.ok
            ? {}
            : {
                fallbackNote:
                  'SW cookie fetch did not return 200; routing through a Canvas tab content script may be required.',
              }),
        },
      });
    } catch (err) {
      steps.push({
        step: 'spike1-sw-fetch-courses',
        ok: false,
        detail: {
          error: errorMessage(err),
          fallbackNote:
            'SW cookie fetch threw; routing through a Canvas tab content script may be required.',
        },
      });
    }

    // Step 2a: Discover one real course file
    const explicitFileId = options.fileId ? toNumericId(options.fileId) : null;
    const explicitCourseId = options.courseId ? toNumericId(options.courseId) : null;

    try {
      let coursesScanned = 0;
      if (explicitFileId) {
        const res = await deps.fetch(`${canvasOrigin}/api/v1/files/${encodeURIComponent(explicitFileId)}`, {
          method: 'GET',
          credentials: 'include',
          headers: { Accept: 'application/json' },
        });
        const parsed = parseCanvasJson(await res.text());
        if (res.ok && parsed.ok) {
          discoveredFile = parseFileCandidate(parsed.data);
        }
      } else {
        const courseIdsToScan = explicitCourseId
          ? [explicitCourseId]
          : activeCourseIds.slice(0, MAX_COURSES_TO_SCAN_FOR_FILES);
        let fallbackCandidate: CanvasFileCandidate | null = null;
        for (const cid of courseIdsToScan) {
          coursesScanned++;
          const res = await deps.fetch(
            `${canvasOrigin}/api/v1/courses/${encodeURIComponent(cid)}/files?per_page=10`,
            {
              method: 'GET',
              credentials: 'include',
              headers: { Accept: 'application/json' },
            },
          );
          if (res.status === 401 || res.status === 403 || res.status === 404) continue;
          if (!res.ok) continue;
          const parsed = parseCanvasJson(await res.text());
          if (!parsed.ok || !Array.isArray(parsed.data)) continue;
          const candidates = (parsed.data as unknown[])
            .map(parseFileCandidate)
            .filter((c): c is CanvasFileCandidate => c !== null);
          const preferred = candidates.find(isPreferredFile);
          if (preferred) {
            discoveredFile = preferred;
            break;
          }
          if (!fallbackCandidate && candidates[0]) {
            fallbackCandidate = candidates[0];
          }
        }
        discoveredFile ??= fallbackCandidate;
      }

      const fileUrlInfo = extractHostInfo(discoveredFile?.url);
      steps.push({
        step: 'spike2-file-discovery',
        ok: discoveredFile !== null,
        detail: {
          coursesScanned,
          found: discoveredFile !== null,
          contentType: discoveredFile?.contentType ?? null,
          sizeBytes: discoveredFile?.sizeBytes ?? null,
          fileUrlHost: fileUrlInfo.host,
          fileUrlSameOriginAsCanvas:
            fileUrlInfo.origin !== null ? fileUrlInfo.origin === canvasOrigin : null,
          ...(discoveredFile === null
            ? {
                hint: 'No accessible course file found automatically. Enter a Course ID or File ID and retry.',
              }
            : {}),
        },
      });
    } catch (err) {
      steps.push({
        step: 'spike2-file-discovery',
        ok: false,
        detail: { error: errorMessage(err) },
      });
    }

    if (discoveredFile) {
      // Step 2b: /api/v1/files/:id/public_url (reveals CDN/S3 host even if direct download hits CORS)
      try {
        const res = await deps.fetch(
          `${canvasOrigin}/api/v1/files/${encodeURIComponent(discoveredFile.id)}/public_url`,
          {
            method: 'GET',
            credentials: 'include',
            headers: { Accept: 'application/json' },
          },
        );
        const parsed = parseCanvasJson(await res.text());
        const rawPublicUrl = parsed.ok ? asRecord(parsed.data).public_url : undefined;
        if (typeof rawPublicUrl === 'string' && rawPublicUrl.startsWith('https://')) {
          publicDownloadUrl = rawPublicUrl;
        }
        const info = extractHostInfo(publicDownloadUrl);
        steps.push({
          step: 'spike2-file-public-url',
          ok: res.ok && info.host !== null,
          status: res.status,
          detail: {
            publicUrlHost: info.host,
            publicUrlOrigin: info.origin,
            sameOriginAsCanvas: info.origin !== null ? info.origin === canvasOrigin : null,
          },
        });
      } catch (err) {
        steps.push({
          step: 'spike2-file-public-url',
          ok: false,
          detail: { error: errorMessage(err) },
        });
      }

      // Step 2c: Download with credentials: 'include'
      try {
        const res = await deps.fetch(discoveredFile.url, {
          method: 'GET',
          credentials: 'include',
          redirect: 'follow',
        });
        const buf = await res.arrayBuffer();
        const finalInfo = extractHostInfo(res.url);
        steps.push({
          step: 'spike2-file-download-include',
          ok: res.ok && buf.byteLength > 0,
          status: res.status,
          detail: {
            responseType: res.type,
            redirected: res.redirected,
            finalHost: finalInfo.host,
            finalOrigin: finalInfo.origin,
            sameOriginAsCanvas: finalInfo.origin !== null ? finalInfo.origin === canvasOrigin : null,
            contentType: res.headers.get('content-type'),
            bytesRead: buf.byteLength,
          },
        });
      } catch (err) {
        steps.push({
          step: 'spike2-file-download-include',
          ok: false,
          detail: { error: errorMessage(err) },
        });
      }

      // Step 2d: Download public_url (or file.url) with credentials: 'omit'
      try {
        const target = publicDownloadUrl ?? discoveredFile.url;
        const res = await deps.fetch(target, {
          method: 'GET',
          credentials: 'omit',
          redirect: 'follow',
        });
        const buf = await res.arrayBuffer();
        const finalInfo = extractHostInfo(res.url);
        steps.push({
          step: 'spike2-file-download-omit',
          ok: res.ok && buf.byteLength > 0,
          status: res.status,
          detail: {
            usedPublicUrl: publicDownloadUrl !== null,
            responseType: res.type,
            redirected: res.redirected,
            finalHost: finalInfo.host,
            finalOrigin: finalInfo.origin,
            sameOriginAsCanvas: finalInfo.origin !== null ? finalInfo.origin === canvasOrigin : null,
            contentType: res.headers.get('content-type'),
            bytesRead: buf.byteLength,
          },
        });
      } catch (err) {
        steps.push({
          step: 'spike2-file-download-omit',
          ok: false,
          detail: {
            usedPublicUrl: publicDownloadUrl !== null,
            error: errorMessage(err),
          },
        });
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Spike 3: Extension offscreen extraction sanity check (settled decision)
  // ---------------------------------------------------------------------------
  try {
    offscreenDocumentOpen = await deps.hasOffscreenDocument();
  } catch {
    offscreenDocumentOpen = null;
  }
  steps.push({
    step: 'spike3-offscreen-check',
    ok: true,
    detail: {
      decided: 'extension-offscreen',
      offscreenDocumentOpen,
    },
  });

  // ---------------------------------------------------------------------------
  // Spike 4: Relay health + DO WebSocket + Streamable HTTP MCP round trip
  // ---------------------------------------------------------------------------
  if (!isMcpRelayConfigured(relayUrl)) {
    steps.push({
      step: 'spike4-relay-health',
      ok: false,
      detail: {
        error: 'Relay URL is missing or invalid. Use https://... or http://localhost:8787.',
      },
    });
  } else {
    let relayHealthy = false;
    try {
      const res = await deps.fetch(`${relayUrl}/health`, { method: 'GET' });
      let json: Record<string, unknown> = {};
      try {
        json = asRecord(await res.json());
      } catch {
        json = {};
      }
      relayHealthy = res.ok && json.ok === true;
      steps.push({
        step: 'spike4-relay-health',
        ok: relayHealthy,
        status: res.status,
        detail: {
          mode: typeof json.mode === 'string' ? json.mode : null,
        },
      });
    } catch (err) {
      steps.push({
        step: 'spike4-relay-health',
        ok: false,
        detail: {
          error: errorMessage(err),
          hint: 'Start local relay with: pnpm --dir relay dev',
        },
      });
    }

    if (relayHealthy) {
      const spikeUserId = `spike-${deps.randomId().replace(/[^a-zA-Z0-9]/g, '').slice(0, 12)}`;
      const wsUrl = relayWebSocketUrl(relayUrl, `/ws?userId=${encodeURIComponent(spikeUserId)}`);
      const mcpEndpoint = `${relayUrl}/mcp?userId=${encodeURIComponent(spikeUserId)}`;
      let ws: SpikeWebSocket | null = null;

      try {
        ws = deps.createWebSocket(wsUrl);
        await waitForSocketOpen(ws, WS_CONNECT_TIMEOUT_MS);

        // 1. Test heartbeat ping -> pong (DO WebSocket Hibernation auto-response)
        const pongOk = await new Promise<boolean>((resolve) => {
          const timer = setTimeout(() => {
            ws?.removeEventListener('message', onPong);
            resolve(false);
          }, WS_CONNECT_TIMEOUT_MS);
          const onPong = (event: { data?: unknown }) => {
            if (String(event.data) !== HEARTBEAT_PONG) return;
            clearTimeout(timer);
            ws?.removeEventListener('message', onPong);
            resolve(true);
          };
          ws!.addEventListener('message', onPong);
          ws!.send(HEARTBEAT_PING);
        });

        // 2. Attach stub tool_call handler on the SW socket
        let receivedToolCall = false;
        const onToolCall = (event: { data?: unknown }) => {
          if (typeof event.data !== 'string' || event.data === HEARTBEAT_PONG) return;
          let msg: Record<string, unknown>;
          try {
            msg = asRecord(JSON.parse(event.data));
          } catch {
            return;
          }
          if (msg.type === 'tool_call' && typeof msg.id === 'string' && msg.name === 'ping_extension') {
            receivedToolCall = true;
            const args = asRecord(msg.args);
            ws?.send(
              JSON.stringify({
                type: 'tool_result',
                id: msg.id,
                ok: true,
                result: {
                  pong: true,
                  context: deps.context,
                  echo: typeof args.message === 'string' ? args.message : '',
                },
              }),
            );
          }
        };
        ws.addEventListener('message', onToolCall);

        // 3. Streamable HTTP MCP sequence: initialize -> tools/list -> tools/call
        const postMcp = async (body: Record<string, unknown>, sessionId?: string | null) => {
          const headers: Record<string, string> = {
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
          };
          if (sessionId) headers['Mcp-Session-Id'] = sessionId;
          const res = await deps.fetch(mcpEndpoint, {
            method: 'POST',
            headers,
            body: JSON.stringify(body),
          });
          return {
            status: res.status,
            sessionId: res.headers.get('Mcp-Session-Id'),
            body: await parseMcpHttpResponse(res),
          };
        };

        const init = await postMcp({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-03-26',
            capabilities: {},
            clientInfo: { name: 'open-campus-mcp-spike', version: '0.1.0' },
          },
        });
        const sessionId = init.sessionId;

        const list = await postMcp(
          { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
          sessionId,
        );
        const tools = Array.isArray(list.body.result?.tools)
          ? (list.body.result.tools as Array<{ name?: unknown }>).map((t) => String(t.name ?? ''))
          : [];
        const hasPingTool = tools.includes('ping_extension');

        const call = await postMcp(
          {
            jsonrpc: '2.0',
            id: 3,
            method: 'tools/call',
            params: { name: 'ping_extension', arguments: { message: 'hello-from-spike' } },
          },
          sessionId,
        );
        const callContent = Array.isArray(call.body.result?.content)
          ? (call.body.result.content as Array<{ text?: unknown }>)
          : [];
        let roundTripResult: Record<string, unknown> = {};
        try {
          roundTripResult = asRecord(JSON.parse(String(callContent[0]?.text ?? '{}')));
        } catch {
          roundTripResult = {};
        }
        const roundTripOk =
          call.status === 200 &&
          call.body.result?.isError !== true &&
          receivedToolCall &&
          roundTripResult.pong === true &&
          roundTripResult.echo === 'hello-from-spike';

        // 4. Close socket and verify relay returns offline error
        ws.removeEventListener('message', onToolCall);
        ws.close(1000, 'spike done');
        ws = null;
        await deps.sleep(50);

        const offlineCall = await postMcp(
          {
            jsonrpc: '2.0',
            id: 4,
            method: 'tools/call',
            params: { name: 'ping_extension', arguments: { message: 'after-close' } },
          },
          sessionId,
        );
        const offlineContent = Array.isArray(offlineCall.body.result?.content)
          ? (offlineCall.body.result.content as Array<{ text?: unknown }>)
          : [];
        const offlineText = String(offlineContent[0]?.text ?? '');
        const offlineErrorOk =
          offlineCall.body.result?.isError === true && offlineText.toLowerCase().includes('offline');

        steps.push({
          step: 'spike4-relay-ws-and-mcp-roundtrip',
          ok: pongOk && init.status === 200 && hasPingTool && roundTripOk && offlineErrorOk,
          detail: {
            heartbeatPongOk: pongOk,
            initializeStatus: init.status,
            toolsListed: tools,
            toolCallRoundTripOk: roundTripOk,
            roundTripContext: typeof roundTripResult.context === 'string' ? roundTripResult.context : null,
            offlineErrorVerified: offlineErrorOk,
          },
        });
      } catch (err) {
        steps.push({
          step: 'spike4-relay-ws-and-mcp-roundtrip',
          ok: false,
          detail: { error: errorMessage(err) },
        });
      } finally {
        if (ws) {
          try {
            ws.close(1000, 'cleanup');
          } catch {
            // Ignore close errors.
          }
        }
      }
    }
  }

  return {
    startedAt,
    finishedAt: deps.now().toISOString(),
    context: deps.context,
    hostPermissionHasAllUrls,
    canvasOrigin,
    hasCanvasOriginPermission,
    openCanvasTabCount,
    spike3Decision: 'extension-offscreen',
    offscreenDocumentOpen,
    relayUrl,
    ok: steps.length > 0 && steps.every((s) => s.ok),
    steps,
  };
}

// -----------------------------------------------------------------------------
// Persistent spike socket for testing with an external MCP client
// -----------------------------------------------------------------------------

interface PersistentSocketState {
  ws: SpikeWebSocket;
  heartbeatTimer: ReturnType<typeof setInterval>;
  userId: string;
  relayUrl: string;
}

let persistentSocket: PersistentSocketState | null = null;

export function disconnectPersistentSpikeSocket(): { ok: true; connected: false } {
  if (persistentSocket) {
    const { ws, heartbeatTimer } = persistentSocket;
    persistentSocket = null;
    clearInterval(heartbeatTimer);
    try {
      ws.close(1000, 'user disconnect');
    } catch {
      // Ignore close errors.
    }
  }
  return { ok: true, connected: false };
}

export async function connectPersistentSpikeSocket(
  options: { relayUrl?: string; userId?: string } = {},
  depOverrides: Partial<Pick<McpSpikeDeps, 'createWebSocket' | 'context'>> = {},
): Promise<McpSpikeSocketStatus> {
  disconnectPersistentSpikeSocket();

  const relayUrl = (options.relayUrl?.trim() || MCP_RELAY_URL).replace(/\/+$/, '');
  const userId = (options.userId?.trim() || 'spike-default');
  if (!isMcpRelayConfigured(relayUrl)) {
    return {
      ok: false,
      connected: false,
      userId,
      relayUrl,
      error: 'Relay URL is missing or invalid.',
    };
  }
  if (!USER_ID_RE.test(userId)) {
    return {
      ok: false,
      connected: false,
      userId,
      relayUrl,
      error: 'Invalid spike userId (use letters, numbers, hyphens, underscores).',
    };
  }

  const createWebSocket =
    depOverrides.createWebSocket ?? ((url: string) => new WebSocket(url) as unknown as SpikeWebSocket);
  const context =
    depOverrides.context ?? (typeof document === 'undefined' ? 'service-worker' : 'extension-page');

  const wsUrl = relayWebSocketUrl(relayUrl, `/ws?userId=${encodeURIComponent(userId)}`);
  const ws = createWebSocket(wsUrl);
  try {
    await waitForSocketOpen(ws, WS_CONNECT_TIMEOUT_MS);
  } catch (err) {
    try {
      ws.close(1000, 'open failed');
    } catch {
      // Ignore close errors.
    }
    return {
      ok: false,
      connected: false,
      userId,
      relayUrl,
      error: errorMessage(err),
    };
  }

  const heartbeatTimer = setInterval(() => {
    try {
      ws.send(HEARTBEAT_PING);
    } catch {
      disconnectPersistentSpikeSocket();
    }
  }, HEARTBEAT_INTERVAL_MS);

  ws.addEventListener('message', (event: { data?: unknown }) => {
    if (typeof event.data !== 'string' || event.data === HEARTBEAT_PONG) return;
    let msg: Record<string, unknown>;
    try {
      msg = asRecord(JSON.parse(event.data));
    } catch {
      return;
    }
    if (msg.type === 'tool_call' && typeof msg.id === 'string' && msg.name === 'ping_extension') {
      const args = asRecord(msg.args);
      ws.send(
        JSON.stringify({
          type: 'tool_result',
          id: msg.id,
          ok: true,
          result: {
            pong: true,
            context,
            echo: typeof args.message === 'string' ? args.message : '',
          },
        }),
      );
    }
  });

  ws.addEventListener(
    'close',
    () => {
      if (persistentSocket?.ws === ws) {
        clearInterval(heartbeatTimer);
        persistentSocket = null;
      }
    },
    { once: true },
  );

  persistentSocket = { ws, heartbeatTimer, userId, relayUrl };
  return { ok: true, connected: true, userId, relayUrl };
}
