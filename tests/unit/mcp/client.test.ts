import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  configureMcpClientForTest,
  enableMcpAccess,
  getMcpStatusReply,
  HEARTBEAT_PING,
  MCP_RECONNECT_ALARM,
  onMcpAlarm,
  respondToPairingApproval,
  revokeAllMcpSessions,
  type RelayWebSocket,
} from '../../../src/lib/mcp/client';
import { getMcpCredentials, getMcpSettings, getMcpState } from '../../../src/lib/storage/mcp-store';

class MockRelaySocket implements RelayWebSocket {
  readyState = 0;
  sent: string[] = [];
  closed = false;
  private listeners = new Map<string, Set<{ fn: (ev: any) => void; once?: boolean }>>();

  constructor(public readonly url: string) {
    queueMicrotask(() => {
      if (this.closed) return;
      this.readyState = 1;
      this.emit('open', {});
    });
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

  emit(type: string, ev: any): void {
    const set = this.listeners.get(type);
    if (!set) return;
    for (const entry of [...set]) {
      if (entry.once) set.delete(entry);
      entry.fn(ev);
    }
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.readyState = 3;
    this.emit('close', { code: 1000 });
  }
}

const RELAY = 'https://relay.opencampus.dev';
const CANVAS = 'https://school.instructure.com';

let setBadgeText: ReturnType<typeof vi.fn>;
let setBadgeBackgroundColor: ReturnType<typeof vi.fn>;
let alarmsCreate: ReturnType<typeof vi.fn>;
let alarmsClear: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fakeBrowser.reset();
  setBadgeText = vi.fn(async () => {});
  setBadgeBackgroundColor = vi.fn(async () => {});
  alarmsCreate = vi.fn(async () => {});
  alarmsClear = vi.fn(async () => true);

  Object.defineProperty(browser, 'action', {
    value: { setBadgeText, setBadgeBackgroundColor, setIcon: vi.fn(async () => {}) },
    configurable: true,
    writable: true,
  });
  Object.defineProperty(browser, 'alarms', {
    value: { create: alarmsCreate, clear: alarmsClear, onAlarm: { addListener: vi.fn() } },
    configurable: true,
    writable: true,
  });
  vi.spyOn(browser.tabs, 'query').mockResolvedValue([
    { id: 1, url: `${CANVAS}/courses/101` },
  ] as never);
});

afterEach(() => {
  configureMcpClientForTest();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('MCP relay client', () => {
  test('registers, seeds allowlist, connects via ticket, handles pairing + tool calls + revoke + disable', async () => {
    const sockets: MockRelaySocket[] = [];
    const executeTool = vi.fn(async (name: string) => ({
      ok: true as const,
      result: { tool: name, courses: [{ id: '101' }] },
    }));
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === `${RELAY}/api/register` && init?.method === 'POST') {
        return new Response(JSON.stringify({ user_id: 'usr_123', secret: 'sec_abc' }), { status: 201 });
      }
      if (url === `${RELAY}/api/ws-ticket` && init?.method === 'POST') {
        expect(new Headers(init.headers).get('Authorization')).toBe('Bearer usr_123:sec_abc');
        return new Response(JSON.stringify({ ticket: 'tkt_xyz' }), { status: 200 });
      }
      if (url === `${RELAY}/api/revoke-all` && init?.method === 'POST') {
        expect(new Headers(init.headers).get('Authorization')).toBe('Bearer usr_123:sec_abc');
        return new Response(JSON.stringify({ ok: true, revokedCount: 1 }), { status: 200 });
      }
      throw new Error(`unexpected fetch ${url}`);
    });

    configureMcpClientForTest({
      relayUrl: RELAY,
      fetch: fetchMock as unknown as typeof fetch,
      createWebSocket: (url) => {
        const ws = new MockRelaySocket(url);
        sockets.push(ws);
        return ws;
      },
      executeTool,
      listCustomSites: async () => [],
      fetchActiveCourses: async () => [{ courseId: '101', name: 'CS 101', courseCode: 'CS101' }],
      now: () => 1_700_000_000_000,
    });

    expect(await enableMcpAccess(true)).toEqual({ ok: true });
    expect(alarmsCreate).toHaveBeenCalledWith(MCP_RECONNECT_ALARM, { periodInMinutes: 1 });
    expect(await getMcpCredentials()).toEqual({
      userId: 'usr_123',
      secret: 'sec_abc',
      relayUrl: RELAY,
    });
    expect((await getMcpSettings()).allowedCourses).toEqual({ [`${CANVAS}|101`]: true });

    await vi.waitFor(async () => expect((await getMcpState()).status).toBe('connected'));
    expect(sockets[0]!.url).toBe('wss://relay.opencampus.dev/ws?userId=usr_123&ticket=tkt_xyz');

    const status = await getMcpStatusReply();
    expect(status.connectorUrl).toBe(`${RELAY}/u/usr_123/mcp`);

    // Pairing request updates state & badge, Approve sends pairing_decision over WS
    sockets[0]!.emit('message', {
      data: JSON.stringify({
        type: 'pairing_request',
        requestId: 'pair-1',
        code: 'K7M-4NP',
        clientName: 'Claude',
        expiresAt: 1_700_000_300_000,
      }),
    });
    await vi.waitFor(async () => expect((await getMcpState()).pendingApproval?.code).toBe('K7M-4NP'));
    expect(setBadgeText).toHaveBeenLastCalledWith({ text: '!' });

    expect(await respondToPairingApproval('pair-1', true)).toEqual({ ok: true });
    expect(JSON.parse(sockets[0]!.sent.at(-1)!)).toEqual({
      type: 'pairing_decision',
      requestId: 'pair-1',
      approve: true,
    });

    // Session status updates badge to 'AI'
    sockets[0]!.emit('message', {
      data: JSON.stringify({ type: 'session_status', activeSessionCount: 1 }),
    });
    await vi.waitFor(async () => expect((await getMcpState()).hasActiveSessions).toBe(true));
    expect(setBadgeText).toHaveBeenLastCalledWith({ text: 'AI' });

    // Tool call forwarded to executeTool and returned over WS
    sockets[0]!.emit('message', {
      data: JSON.stringify({ type: 'tool_call', id: 'tc-1', name: 'list_courses', args: {} }),
    });
    await vi.waitFor(() => expect(sockets[0]!.sent.length).toBeGreaterThanOrEqual(2));
    expect(JSON.parse(sockets[0]!.sent.at(-1)!)).toEqual({
      type: 'tool_result',
      id: 'tc-1',
      ok: true,
      result: { tool: 'list_courses', courses: [{ id: '101' }] },
    });

    // Revoke all sessions clears active sessions & badge
    expect(await revokeAllMcpSessions()).toEqual({ ok: true });
    expect((await getMcpState()).hasActiveSessions).toBe(false);
    expect(setBadgeText).toHaveBeenLastCalledWith({ text: '' });

    // Disable closes socket and clears alarm
    expect(await enableMcpAccess(false)).toEqual({ ok: true });
    expect(sockets[0]!.closed).toBe(true);
    expect(alarmsClear).toHaveBeenCalledWith(MCP_RECONNECT_ALARM);
    expect((await getMcpState()).status).toBe('disabled');
  });

  test('reconnect alarm restores disconnected socket when enabled and heartbeat sends ping', async () => {
    vi.useFakeTimers();
    const sockets: MockRelaySocket[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/register')) {
        return new Response(JSON.stringify({ user_id: 'usr_1', secret: 'sec_1' }), { status: 201 });
      }
      if (url.endsWith('/api/ws-ticket')) {
        return new Response(JSON.stringify({ ticket: `tkt_${sockets.length}` }), { status: 200 });
      }
      throw new Error(`unexpected ${url}`);
    });

    configureMcpClientForTest({
      relayUrl: RELAY,
      fetch: fetchMock as unknown as typeof fetch,
      createWebSocket: (url) => {
        const ws = new MockRelaySocket(url);
        sockets.push(ws);
        return ws;
      },
      listCustomSites: async () => [],
      fetchActiveCourses: async () => [],
    });

    await enableMcpAccess(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(sockets).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(20_000);
    expect(sockets[0]!.sent).toContain(HEARTBEAT_PING);

    // Simulate eviction / close then alarm fire
    sockets[0]!.close();
    await vi.advanceTimersByTimeAsync(1);
    await onMcpAlarm(MCP_RECONNECT_ALARM);
    await vi.advanceTimersByTimeAsync(1);
    expect(sockets.length).toBeGreaterThanOrEqual(2);
  });
});
