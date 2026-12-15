import { browser } from 'wxt/browser';
import { getActiveCourses } from '../canvas/endpoints';
import type { ActiveCourse } from '../canvas/types';
import type { McpActionResult, McpStatusReply } from '../messages';
import { isCanvasOriginUrl, listCustomSites } from '../sites';
import { readKnownCourses } from '../storage/known-courses';
import {
  DEFAULT_MCP_STATE,
  getMcpCredentials,
  getMcpSettings,
  getMcpState,
  mcpCourseKey,
  recordKnownOrigin,
  setMcpCredentials,
  updateMcpSettings,
  updateMcpState,
  type McpCredentials,
  type McpPendingApproval,
} from '../storage/mcp-store';
import { isMcpRelayConfigured, MCP_RELAY_URL, relayWebSocketUrl } from './config';
import { executeMcpTool, type McpToolResult } from './registry';

export const MCP_RECONNECT_ALARM = 'oc-mcp-reconnect';
export const HEARTBEAT_INTERVAL_MS = 20_000;
export const HEARTBEAT_PING = '{"type":"ping"}';
export const HEARTBEAT_PONG = '{"type":"pong"}';

const RECONNECT_DELAYS_MS = [2_000, 5_000, 15_000, 30_000] as const;

export interface RelayWebSocket {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: string, listener: (event: any) => void, options?: { once?: boolean }): void;
  removeEventListener(type: string, listener: (event: any) => void): void;
}

export interface McpClientDeps {
  relayUrl: string;
  fetch: typeof globalThis.fetch;
  createWebSocket: (url: string) => RelayWebSocket;
  executeTool: (name: string, args: unknown) => Promise<McpToolResult>;
  listCustomSites: () => Promise<string[]>;
  fetchActiveCourses: (origin: string) => Promise<ActiveCourse[]>;
  now: () => number;
}

function defaultClientDeps(): McpClientDeps {
  return {
    relayUrl: MCP_RELAY_URL,
    fetch: globalThis.fetch.bind(globalThis),
    createWebSocket: (url: string) => new WebSocket(url) as unknown as RelayWebSocket,
    executeTool: (name, args) => executeMcpTool(name, args),
    listCustomSites,
    fetchActiveCourses: async (origin) =>
      (await getActiveCourses({ origin, credentials: 'include' })).items,
    now: () => Date.now(),
  };
}

let activeDeps: McpClientDeps = defaultClientDeps();
let activeSocket: RelayWebSocket | null = null;
let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectAttempt = 0;
let connectInFlight: Promise<void> | null = null;

/** Test helper to inject dependencies and reset module-level socket state. */
export function configureMcpClientForTest(overrides?: Partial<McpClientDeps>): void {
  teardownSocket(false);
  activeDeps = overrides ? { ...defaultClientDeps(), ...overrides } : defaultClientDeps();
  reconnectAttempt = 0;
  connectInFlight = null;
}

export function connectorUrlFor(relayUrl: string, userId: string): string {
  return `${relayUrl.replace(/\/+$/, '')}/u/${encodeURIComponent(userId)}/mcp`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clearTimers(): void {
  if (heartbeatTimer !== null) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function teardownSocket(closeSocket = true): void {
  clearTimers();
  const ws = activeSocket;
  activeSocket = null;
  if (ws && closeSocket) {
    try {
      ws.close(1000, 'client disconnect');
    } catch {
      // Ignore already-closed sockets.
    }
  }
}

export async function updateMcpActionBadge(): Promise<void> {
  const action = browser.action;
  if (!action?.setBadgeText) return;
  try {
    const [settings, state] = await Promise.all([getMcpSettings(), getMcpState()]);
    const now = activeDeps.now();
    const hasValidPending =
      settings.enabled && state.pendingApproval !== null && state.pendingApproval.expiresAt > now;
    if (hasValidPending) {
      await action.setBadgeText({ text: '!' });
      await action.setBadgeBackgroundColor?.({ color: '#d97706' });
    } else if (settings.enabled && state.status === 'connected' && state.hasActiveSessions) {
      await action.setBadgeText({ text: 'AI' });
      await action.setBadgeBackgroundColor?.({ color: '#0284c7' });
    } else {
      await action.setBadgeText({ text: '' });
    }
  } catch {
    // Ignore badge API errors in environments without toolbar action support.
  }
}

async function seedKnownOriginsFromBrowser(): Promise<string[]> {
  const customSites = await activeDeps.listCustomSites().catch(() => [] as string[]);
  const now = activeDeps.now();

  try {
    const tabs = await browser.tabs.query({ url: ['https://*.instructure.com/*', ...customSites] });
    for (const tab of tabs) {
      if (!tab.url) continue;
      try {
        const origin = new URL(tab.url).origin;
        if (isCanvasOriginUrl(origin, customSites)) {
          await recordKnownOrigin(origin, now);
        }
      } catch {
        // Ignore malformed tab URLs.
      }
    }
  } catch {
    // Tabs query optional.
  }

  try {
    const knownGroups = await readKnownCourses();
    for (const group of knownGroups) {
      if (isCanvasOriginUrl(group.origin, customSites)) {
        const current = await getMcpSettings();
        if (!current.knownOrigins.some((o) => o.origin === group.origin)) {
          await recordKnownOrigin(group.origin, now - 1);
        }
      }
    }
  } catch {
    // Ignore storage read failures.
  }

  const settings = await getMcpSettings();
  return settings.knownOrigins
    .map((o) => o.origin)
    .filter((origin) => isCanvasOriginUrl(origin, customSites));
}

export async function refreshMcpCourses(): Promise<McpActionResult> {
  const permittedOrigins = await seedKnownOriginsFromBrowser();
  const coursesByOrigin: Record<string, ActiveCourse[]> = {};

  for (const origin of permittedOrigins) {
    try {
      const courses = await activeDeps.fetchActiveCourses(origin);
      coursesByOrigin[origin] = courses;
    } catch {
      // Fall back to knownCourses storage if Canvas session is currently signed out.
      try {
        const groups = await readKnownCourses();
        const found = groups.find((g) => g.origin === origin);
        if (found) {
          coursesByOrigin[origin] = found.courses.map((c) => ({
            courseId: c.id,
            name: c.name,
            courseCode: '',
          }));
        }
      } catch {
        // Ignore fallback failure.
      }
    }
  }

  await updateMcpState((prev) => ({
    ...prev,
    coursesByOrigin: { ...prev.coursesByOrigin, ...coursesByOrigin },
  }));

  const settings = await getMcpSettings();
  if (!settings.allowlistInitialized) {
    const seeded: Record<string, true> = {};
    for (const [origin, courses] of Object.entries(coursesByOrigin)) {
      for (const course of courses) {
        seeded[mcpCourseKey(origin, course.courseId)] = true;
      }
    }
    if (Object.keys(seeded).length > 0) {
      await updateMcpSettings({
        allowlistInitialized: true,
        allowedCourses: seeded,
      });
    }
  }

  return { ok: true };
}

async function ensureRegistered(relayUrl: string): Promise<McpCredentials> {
  const existing = await getMcpCredentials();
  if (existing && existing.relayUrl === relayUrl) {
    return existing;
  }
  await updateMcpState({ status: 'registering', lastError: null });
  const response = await activeDeps.fetch(`${relayUrl}/api/register`, {
    method: 'POST',
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    throw new Error(`Relay registration failed (HTTP ${response.status}).`);
  }
  const body = (await response.json()) as unknown;
  if (
    !isRecord(body) ||
    typeof body.user_id !== 'string' ||
    body.user_id.length === 0 ||
    typeof body.secret !== 'string' ||
    body.secret.length === 0
  ) {
    throw new Error('Relay returned an invalid registration payload.');
  }
  const creds: McpCredentials = {
    userId: body.user_id,
    secret: body.secret,
    relayUrl,
  };
  await setMcpCredentials(creds);
  return creds;
}

async function requestWsTicket(creds: McpCredentials): Promise<string> {
  const response = await activeDeps.fetch(`${creds.relayUrl}/api/ws-ticket`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${creds.userId}:${creds.secret}`,
    },
  });
  if (!response.ok) {
    throw new Error(`Could not authenticate with relay (HTTP ${response.status}).`);
  }
  const body = (await response.json()) as unknown;
  if (!isRecord(body) || typeof body.ticket !== 'string' || body.ticket.length === 0) {
    throw new Error('Relay returned an invalid WebSocket ticket.');
  }
  return body.ticket;
}

function scheduleReconnect(): void {
  if (reconnectTimer !== null) return;
  const delay = RECONNECT_DELAYS_MS[Math.min(reconnectAttempt, RECONNECT_DELAYS_MS.length - 1)]!;
  reconnectAttempt += 1;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void connectMcpRelay();
  }, delay);
}

async function handleSocketMessage(ws: RelayWebSocket, raw: unknown): Promise<void> {
  if (typeof raw !== 'string' || raw === HEARTBEAT_PONG) return;
  let msg: Record<string, unknown>;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecord(parsed)) return;
    msg = parsed;
  } catch {
    return;
  }

  switch (msg.type) {
    case 'tool_call': {
      const id = typeof msg.id === 'string' ? msg.id : null;
      const name = typeof msg.name === 'string' ? msg.name : null;
      if (!id || !name) return;
      const outcome = await activeDeps.executeTool(name, msg.args);
      if (activeSocket !== ws || ws.readyState !== 1) return;
      try {
        ws.send(
          JSON.stringify(
            outcome.ok
              ? { type: 'tool_result', id, ok: true, result: outcome.result }
              : { type: 'tool_result', id, ok: false, error: outcome.error },
          ),
        );
      } catch {
        // Socket closed while sending.
      }
      return;
    }

    case 'pairing_request': {
      if (
        typeof msg.requestId !== 'string' ||
        typeof msg.code !== 'string' ||
        typeof msg.clientName !== 'string' ||
        typeof msg.expiresAt !== 'number'
      ) {
        return;
      }
      const pending: McpPendingApproval = {
        requestId: msg.requestId,
        code: msg.code,
        clientName: msg.clientName,
        requestedAt: activeDeps.now(),
        expiresAt: msg.expiresAt,
      };
      await updateMcpState({ pendingApproval: pending });
      await updateMcpActionBadge();
      return;
    }

    case 'pairing_cleared': {
      const reqId = typeof msg.requestId === 'string' ? msg.requestId : null;
      await updateMcpState((prev) => ({
        ...prev,
        pendingApproval:
          reqId === null || prev.pendingApproval?.requestId === reqId ? null : prev.pendingApproval,
      }));
      await updateMcpActionBadge();
      return;
    }

    case 'session_status': {
      const count =
        typeof msg.activeSessionCount === 'number' && Number.isFinite(msg.activeSessionCount)
          ? Math.max(0, Math.round(msg.activeSessionCount))
          : 0;
      await updateMcpState({
        activeSessionCount: count,
        hasActiveSessions: count > 0,
      });
      await updateMcpActionBadge();
      return;
    }
  }
}

export function connectMcpRelay(): Promise<void> {
  if (connectInFlight) return connectInFlight;
  connectInFlight = (async () => {
    const settings = await getMcpSettings();
    const relayUrl = activeDeps.relayUrl;
    if (!settings.enabled || !isMcpRelayConfigured(relayUrl)) {
      teardownSocket();
      await updateMcpState({ status: 'disabled', pendingApproval: null, lastError: null });
      await updateMcpActionBadge();
      return;
    }

    if (activeSocket && activeSocket.readyState === 1) {
      return;
    }

    teardownSocket();
    await updateMcpState({ status: 'connecting', lastError: null });

    let creds: McpCredentials;
    let ticket: string;
    try {
      creds = await ensureRegistered(relayUrl);
      ticket = await requestWsTicket(creds);
    } catch (err) {
      await updateMcpState({
        status: 'error',
        lastError: err instanceof Error ? err.message : 'Could not connect to relay.',
      });
      await updateMcpActionBadge();
      scheduleReconnect();
      return;
    }

    const wsUrl = relayWebSocketUrl(
      creds.relayUrl,
      `/ws?userId=${encodeURIComponent(creds.userId)}&ticket=${encodeURIComponent(ticket)}`,
    );
    const ws = activeDeps.createWebSocket(wsUrl);
    activeSocket = ws;

    ws.addEventListener(
      'open',
      () => {
        if (activeSocket !== ws) return;
        reconnectAttempt = 0;
        if (heartbeatTimer !== null) clearInterval(heartbeatTimer);
        heartbeatTimer = setInterval(() => {
          if (activeSocket !== ws || ws.readyState !== 1) return;
          try {
            ws.send(HEARTBEAT_PING);
          } catch {
            ws.close(1011, 'heartbeat failed');
          }
        }, HEARTBEAT_INTERVAL_MS);
        void updateMcpState({
          status: 'connected',
          lastConnectedAt: activeDeps.now(),
          lastError: null,
        }).then(() => updateMcpActionBadge());
      },
      { once: true },
    );

    ws.addEventListener('message', (event: { data?: unknown }) => {
      void handleSocketMessage(ws, event.data);
    });

    const onClosed = () => {
      if (activeSocket !== ws) return;
      teardownSocket(false);
      void getMcpSettings().then(async (latest) => {
        if (!latest.enabled) {
          await updateMcpState({ status: 'disabled', pendingApproval: null });
        } else {
          await updateMcpState({ status: 'reconnecting' });
          scheduleReconnect();
        }
        await updateMcpActionBadge();
      });
    };

    ws.addEventListener('close', onClosed, { once: true });
    ws.addEventListener('error', onClosed, { once: true });
  })().finally(() => {
    connectInFlight = null;
  });

  return connectInFlight;
}

export async function enableMcpAccess(enabled: boolean): Promise<McpActionResult> {
  if (!enabled) {
    teardownSocket();
    try {
      await browser.alarms?.clear?.(MCP_RECONNECT_ALARM);
    } catch {
      // Ignore if alarms API unavailable.
    }
    await updateMcpSettings({ enabled: false });
    await updateMcpState({
      status: 'disabled',
      pendingApproval: null,
      lastError: null,
    });
    await updateMcpActionBadge();
    return { ok: true };
  }

  const relayUrl = activeDeps.relayUrl;
  if (!isMcpRelayConfigured(relayUrl)) {
    return { ok: false, error: 'AI access relay URL is not configured in this build.' };
  }

  try {
    await ensureRegistered(relayUrl);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not register with relay.';
    await updateMcpState({ status: 'error', lastError: message });
    return { ok: false, error: message };
  }

  await updateMcpSettings({ enabled: true });
  await refreshMcpCourses().catch(() => {});

  try {
    await browser.alarms?.create?.(MCP_RECONNECT_ALARM, { periodInMinutes: 1 });
  } catch {
    // Ignore if alarms API unavailable.
  }

  await connectMcpRelay();
  return { ok: true };
}

export async function respondToPairingApproval(
  requestId: string,
  approve: boolean,
): Promise<McpActionResult> {
  if (!requestId) return { ok: false, error: 'Missing pairing request ID.' };
  const ws = activeSocket;
  if (!ws || ws.readyState !== 1) {
    return { ok: false, error: 'Not connected to the relay. Wait for reconnect and try again.' };
  }
  try {
    ws.send(JSON.stringify({ type: 'pairing_decision', requestId, approve }));
  } catch {
    return { ok: false, error: 'Failed to send decision to relay.' };
  }
  await updateMcpState((prev) => ({
    ...prev,
    pendingApproval: prev.pendingApproval?.requestId === requestId ? null : prev.pendingApproval,
  }));
  await updateMcpActionBadge();
  return { ok: true };
}

export async function revokeAllMcpSessions(): Promise<McpActionResult> {
  const creds = await getMcpCredentials();
  if (!creds) {
    await updateMcpState({ hasActiveSessions: false, activeSessionCount: 0, pendingApproval: null });
    await updateMcpActionBadge();
    return { ok: true };
  }
  try {
    const response = await activeDeps.fetch(`${creds.relayUrl}/api/revoke-all`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${creds.userId}:${creds.secret}`,
      },
    });
    if (!response.ok) {
      return { ok: false, error: `Could not revoke sessions (HTTP ${response.status}).` };
    }
    await updateMcpState({
      hasActiveSessions: false,
      activeSessionCount: 0,
      pendingApproval: null,
      lastError: null,
    });
    await updateMcpActionBadge();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not reach the relay to revoke sessions.',
    };
  }
}

export async function setMcpAllowlist(allowedCourses: Record<string, true>): Promise<McpActionResult> {
  await updateMcpSettings({
    allowlistInitialized: true,
    allowedCourses,
  });
  return { ok: true };
}

export async function getMcpStatusReply(): Promise<McpStatusReply> {
  const [settings, state, creds] = await Promise.all([
    getMcpSettings(),
    getMcpState(),
    getMcpCredentials(),
  ]);
  const relayUrl = activeDeps.relayUrl;
  const configured = isMcpRelayConfigured(relayUrl);
  const connectorUrl =
    creds && configured && creds.relayUrl === relayUrl
      ? connectorUrlFor(creds.relayUrl, creds.userId)
      : null;

  // Expire stale pending approval on read.
  const cleanState =
    state.pendingApproval && state.pendingApproval.expiresAt <= activeDeps.now()
      ? { ...state, pendingApproval: null }
      : state;

  return {
    settings,
    state: cleanState ?? DEFAULT_MCP_STATE,
    connectorUrl,
    configured,
  };
}

export async function onMcpLifecycle(): Promise<void> {
  const settings = await getMcpSettings();
  if (!settings.enabled) {
    await updateMcpActionBadge();
    return;
  }
  try {
    await browser.alarms?.create?.(MCP_RECONNECT_ALARM, { periodInMinutes: 1 });
  } catch {
    // Ignore if alarms API unavailable.
  }
  await connectMcpRelay();
}

export async function onMcpAlarm(alarmName: string): Promise<void> {
  if (alarmName !== MCP_RECONNECT_ALARM) return;
  const settings = await getMcpSettings();
  if (!settings.enabled) {
    await browser.alarms?.clear?.(MCP_RECONNECT_ALARM).catch(() => {});
    return;
  }
  if (!activeSocket || activeSocket.readyState !== 1) {
    await connectMcpRelay();
  }
}
