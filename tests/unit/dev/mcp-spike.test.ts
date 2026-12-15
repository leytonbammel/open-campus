import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  connectPersistentSpikeSocket,
  disconnectPersistentSpikeSocket,
  runMcpSpike,
  type McpSpikeDeps,
  type SpikeWebSocket,
} from '../../../src/lib/dev/mcp-spike';

class FakeWebSocket implements SpikeWebSocket {
  readyState = 0;
  sent: string[] = [];
  closed = false;
  closeCode?: number;
  private listeners = new Map<string, Set<{ fn: (ev: any) => void; once?: boolean }>>();

  constructor(
    public readonly url: string,
    private readonly onSend?: (data: string, ws: FakeWebSocket) => void,
    autoOpen = true,
  ) {
    if (autoOpen) {
      queueMicrotask(() => {
        if (this.closed) return;
        this.readyState = 1;
        this.emit('open', {});
      });
    }
  }

  addEventListener(type: string, fn: (ev: any) => void, options?: { once?: boolean }): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add({ fn, once: options?.once });
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, fn: (ev: any) => void): void {
    const set = this.listeners.get(type);
    if (!set) return;
    for (const entry of set) {
      if (entry.fn === fn) set.delete(entry);
    }
  }

  emit(type: string, event: any): void {
    const set = this.listeners.get(type);
    if (!set) return;
    for (const entry of [...set]) {
      if (entry.once) set.delete(entry);
      entry.fn(event);
    }
  }

  send(data: string): void {
    this.sent.push(data);
    this.onSend?.(data, this);
  }

  close(code = 1000, reason = ''): void {
    if (this.closed) return;
    this.closed = true;
    this.closeCode = code;
    this.readyState = 3;
    this.emit('close', { code, reason });
  }
}

function makeResponse(
  body: string | Uint8Array,
  init: { status?: number; headers?: Record<string, string>; url?: string; redirected?: boolean } = {},
): Response {
  const payload = body instanceof Uint8Array ? new Blob([body as BlobPart]) : body;
  const res = new Response(payload, {
    status: init.status ?? 200,
    headers: init.headers,
  });
  if (init.url) {
    Object.defineProperty(res, 'url', { value: init.url });
  }
  if (init.redirected !== undefined) {
    Object.defineProperty(res, 'redirected', { value: init.redirected });
  }
  return res;
}

function baseDeps(overrides: Partial<McpSpikeDeps> = {}): McpSpikeDeps {
  return {
    fetch: vi.fn(),
    createWebSocket: vi.fn(),
    listCustomSites: vi.fn(async () => []),
    queryTabs: vi.fn(async () => []),
    readKnownOrigins: vi.fn(async () => []),
    permissionsContains: vi.fn(async ({ origins }) => !origins.includes('<all_urls>')),
    hasOffscreenDocument: vi.fn(async () => true),
    context: 'service-worker',
    now: () => new Date('2026-12-15T18:00:00.000Z'),
    randomId: () => '11111111-2222-3333-4444-555555555555',
    sleep: vi.fn(async () => {}),
    ...overrides,
  };
}

afterEach(() => {
  disconnectPersistentSpikeSocket();
  vi.restoreAllMocks();
});

describe('runMcpSpike', () => {
  it('refuses a non-Canvas origin without fetching it', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === 'http://localhost:8787/health') {
        throw new Error('ECONNREFUSED');
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const report = await runMcpSpike(
      { canvasOrigin: 'https://evil.example', relayUrl: 'http://localhost:8787' },
      baseDeps({ fetch: fetchMock as unknown as typeof fetch }),
    );

    expect(report.canvasOrigin).toBeNull();
    expect(report.steps.find((s) => s.step === 'spike1-canvas-origin')?.ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('http://localhost:8787/health', { method: 'GET' });
  });

  it('runs Spikes 1-4 end-to-end without leaking PII, course names, filenames, tokens, or file contents', async () => {
    const CANVAS = 'https://school.instructure.com';
    const RELAY = 'http://localhost:8787';
    let activeSocket: FakeWebSocket | null = null;
    let pendingToolCallResolve: ((payload: Record<string, unknown>) => void) | null = null;

    const createWebSocket = vi.fn((url: string) => {
      activeSocket = new FakeWebSocket(url, (data, ws) => {
        if (data === '{"type":"ping"}') {
          queueMicrotask(() => ws.emit('message', { data: '{"type":"pong"}' }));
          return;
        }
        const parsed = JSON.parse(data) as Record<string, unknown>;
        if (parsed.type === 'tool_result' && pendingToolCallResolve) {
          const resolve = pendingToolCallResolve;
          pendingToolCallResolve = null;
          resolve(parsed);
        }
      });
      return activeSocket;
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === `${CANVAS}/api/v1/users/self`) {
        expect(init?.credentials).toBe('include');
        return makeResponse(
          'while(1);{"id":987654,"name":"Jane Secret Student","primary_email":"jane@school.edu"}',
          { url },
        );
      }
      if (url === `${CANVAS}/api/v1/courses?enrollment_state=active&per_page=10`) {
        expect(init?.credentials).toBe('include');
        return makeResponse(
          'while(1);[{"id":101,"name":"TOP SECRET SEMINAR","course_code":"SEC-999"},{"id":202,"name":"BIOLOGY 101"}]',
          { url },
        );
      }
      if (url === `${CANVAS}/api/v1/courses/101/files?per_page=10`) {
        return makeResponse('{"errors":[]}', { status: 403, url });
      }
      if (url === `${CANVAS}/api/v1/courses/202/files?per_page=10`) {
        return makeResponse(
          JSON.stringify([
            {
              id: 555,
              display_name: 'CONFIDENTIAL_EXAM_ANSWERS.pdf',
              filename: 'CONFIDENTIAL_EXAM_ANSWERS.pdf',
              'content-type': 'application/pdf',
              size: 1234,
              url: `${CANVAS}/files/555/download?download_frd=1&verifier=SUPER_SECRET_VERIFIER`,
            },
          ]),
          { url },
        );
      }
      if (url === `${CANVAS}/api/v1/files/555/public_url`) {
        return makeResponse(
          JSON.stringify({
            public_url:
              'https://inst-fs-iad-prod.inscloudgate.net/files/secret-path/CONFIDENTIAL_EXAM_ANSWERS.pdf?token=SIG_TOKEN_XYZ',
          }),
          { url },
        );
      }
      if (url === `${CANVAS}/files/555/download?download_frd=1&verifier=SUPER_SECRET_VERIFIER`) {
        expect(init?.credentials).toBe('include');
        return makeResponse(new TextEncoder().encode('%PDF-1.7 SECRET LECTURE BODY'), {
          url: 'https://inst-fs-iad-prod.inscloudgate.net/files/secret-path/CONFIDENTIAL_EXAM_ANSWERS.pdf?token=SIG_TOKEN_XYZ',
          redirected: true,
          headers: { 'content-type': 'application/pdf' },
        });
      }
      if (url.startsWith('https://inst-fs-iad-prod.inscloudgate.net/')) {
        expect(init?.credentials).toBe('omit');
        return makeResponse(new TextEncoder().encode('%PDF-1.7 SECRET LECTURE BODY'), {
          url,
          redirected: false,
          headers: { 'content-type': 'application/pdf' },
        });
      }
      if (url === `${RELAY}/health`) {
        return makeResponse(JSON.stringify({ ok: true, mode: 'spike' }), {
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.startsWith(`${RELAY}/mcp?userId=`)) {
        const req = JSON.parse(String(init?.body ?? '{}')) as {
          id: number;
          method: string;
          params?: { name?: string; arguments?: Record<string, unknown> };
        };
        if (req.method === 'initialize') {
          return makeResponse(
            `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { protocolVersion: '2025-03-26' } })}\n\n`,
            { headers: { 'content-type': 'text/event-stream', 'Mcp-Session-Id': 'sess-1' } },
          );
        }
        if (req.method === 'tools/list') {
          expect(new Headers(init?.headers).get('Mcp-Session-Id')).toBe('sess-1');
          return makeResponse(
            JSON.stringify({
              jsonrpc: '2.0',
              id: req.id,
              result: { tools: [{ name: 'ping_extension' }] },
            }),
            { headers: { 'content-type': 'application/json' } },
          );
        }
        if (req.method === 'tools/call') {
          if (!activeSocket || activeSocket.closed) {
            return makeResponse(
              JSON.stringify({
                jsonrpc: '2.0',
                id: req.id,
                result: {
                  isError: true,
                  content: [{ type: 'text', text: 'Browser extension is offline.' }],
                },
              }),
              { headers: { 'content-type': 'application/json' } },
            );
          }
          const resultPromise = new Promise<Record<string, unknown>>((resolve) => {
            pendingToolCallResolve = resolve;
          });
          activeSocket.emit('message', {
            data: JSON.stringify({
              type: 'tool_call',
              id: 'call-1',
              name: req.params?.name,
              args: req.params?.arguments ?? {},
            }),
          });
          const toolResult = await resultPromise;
          return makeResponse(
            JSON.stringify({
              jsonrpc: '2.0',
              id: req.id,
              result: {
                content: [{ type: 'text', text: JSON.stringify(toolResult.result) }],
              },
            }),
            { headers: { 'content-type': 'application/json' } },
          );
        }
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const report = await runMcpSpike(
      { relayUrl: RELAY },
      baseDeps({
        fetch: fetchMock as unknown as typeof fetch,
        createWebSocket,
        queryTabs: vi.fn(async () => [{ id: 5, active: true, url: `${CANVAS}/courses/202` } as any]),
      }),
    );

    expect(report.ok).toBe(true);
    expect(report.context).toBe('service-worker');
    expect(report.hostPermissionHasAllUrls).toBe(false);
    expect(report.canvasOrigin).toBe(CANVAS);
    expect(report.hasCanvasOriginPermission).toBe(true);
    expect(report.openCanvasTabCount).toBe(1);
    expect(report.spike3Decision).toBe('extension-offscreen');
    expect(report.offscreenDocumentOpen).toBe(true);

    const byStep = new Map(report.steps.map((s) => [s.step, s]));
    expect(byStep.get('spike1-sw-fetch-self')?.detail).toMatchObject({ isJson: true, hasNumericId: true });
    expect(byStep.get('spike1-sw-fetch-courses')?.detail).toMatchObject({ courseCount: 2 });
    expect(byStep.get('spike2-file-discovery')?.detail).toMatchObject({
      coursesScanned: 2,
      found: true,
      contentType: 'application/pdf',
      fileUrlHost: 'school.instructure.com',
    });
    expect(byStep.get('spike2-file-public-url')?.detail).toMatchObject({
      publicUrlHost: 'inst-fs-iad-prod.inscloudgate.net',
      sameOriginAsCanvas: false,
    });
    expect(byStep.get('spike2-file-download-include')?.detail).toMatchObject({
      redirected: true,
      finalHost: 'inst-fs-iad-prod.inscloudgate.net',
      bytesRead: 28,
    });
    expect(byStep.get('spike2-file-download-omit')?.detail).toMatchObject({
      usedPublicUrl: true,
      finalHost: 'inst-fs-iad-prod.inscloudgate.net',
      bytesRead: 28,
    });
    expect(byStep.get('spike4-relay-ws-and-mcp-roundtrip')?.detail).toMatchObject({
      heartbeatPongOk: true,
      toolCallRoundTripOk: true,
      roundTripContext: 'service-worker',
      offlineErrorVerified: true,
    });

    // Strict PII & secret redaction check across the entire serialized report.
    const serialized = JSON.stringify(report);
    for (const secret of [
      '987654',
      'Jane Secret Student',
      'jane@school.edu',
      'TOP SECRET SEMINAR',
      'SEC-999',
      'BIOLOGY 101',
      'CONFIDENTIAL_EXAM_ANSWERS',
      'SUPER_SECRET_VERIFIER',
      'SIG_TOKEN_XYZ',
      'SECRET LECTURE BODY',
      'secret-path',
    ]) {
      expect(serialized).not.toContain(secret);
    }
  });

  it('records Spike 1 failures and unreachable relay cleanly without aborting other probes', async () => {
    const CANVAS = 'https://school.instructure.com';
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === `${CANVAS}/api/v1/users/self`) {
        return makeResponse('{"status":"unauthenticated"}', { status: 401, url });
      }
      if (url === `${CANVAS}/api/v1/courses?enrollment_state=active&per_page=10`) {
        return makeResponse('{"status":"unauthenticated"}', { status: 401, url });
      }
      if (url === 'http://localhost:8787/health') {
        throw new Error('Failed to fetch');
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const report = await runMcpSpike(
      { canvasOrigin: CANVAS, relayUrl: 'http://localhost:8787' },
      baseDeps({ fetch: fetchMock as unknown as typeof fetch }),
    );

    expect(report.ok).toBe(false);
    const byStep = new Map(report.steps.map((s) => [s.step, s]));
    expect(byStep.get('spike1-sw-fetch-self')?.ok).toBe(false);
    expect(byStep.get('spike1-sw-fetch-courses')?.detail.fallbackNote).toBeTruthy();
    expect(byStep.get('spike3-offscreen-check')?.ok).toBe(true);
    expect(byStep.get('spike4-relay-health')?.ok).toBe(false);
    expect(byStep.get('spike4-relay-health')?.detail.hint).toContain('pnpm --dir relay dev');
    expect(byStep.has('spike4-relay-ws-and-mcp-roundtrip')).toBe(false);
  });
});

describe('persistent spike socket', () => {
  it('connects, handles ping_extension tool calls, and disconnects cleanly', async () => {
    let ws!: FakeWebSocket;
    const status = await connectPersistentSpikeSocket(
      { relayUrl: 'http://localhost:8787', userId: 'spike-default' },
      {
        context: 'service-worker',
        createWebSocket: (url) => {
          ws = new FakeWebSocket(url);
          return ws;
        },
      },
    );

    expect(status).toEqual({
      ok: true,
      connected: true,
      userId: 'spike-default',
      relayUrl: 'http://localhost:8787',
    });
    expect(ws.url).toBe('ws://localhost:8787/ws?userId=spike-default');

    ws.emit('message', {
      data: JSON.stringify({
        type: 'tool_call',
        id: 'req-42',
        name: 'ping_extension',
        args: { message: 'external-client' },
      }),
    });

    expect(ws.sent).toHaveLength(1);
    expect(JSON.parse(ws.sent[0]!)).toEqual({
      type: 'tool_result',
      id: 'req-42',
      ok: true,
      result: { pong: true, context: 'service-worker', echo: 'external-client' },
    });

    expect(disconnectPersistentSpikeSocket()).toEqual({ ok: true, connected: false });
    expect(ws.closed).toBe(true);
  });

  it('rejects invalid relay URLs without opening a socket', async () => {
    const createWebSocket = vi.fn();
    const status = await connectPersistentSpikeSocket(
      { relayUrl: 'http://evil.example' },
      { createWebSocket },
    );
    expect(status.ok).toBe(false);
    expect(status.connected).toBe(false);
    expect(createWebSocket).not.toHaveBeenCalled();
  });
});
