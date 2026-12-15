import { browser } from 'wxt/browser';
import type { ActiveCourse } from '../canvas/types';
import { withStorageLock } from './lock';
import { isRecord, mergeValid, type Validators } from './settings';

/**
 * MCP / AI access storage. All keys live strictly in `chrome.storage.local`
 * (never `sync`): the relay secret must never leave this browser profile, and
 * enabling AI access is per-device opt-in.
 */

const MCP_CREDENTIALS_KEY = 'mcpCredentials';
const MCP_SETTINGS_KEY = 'mcpSettings';
const MCP_STATE_KEY = 'mcpState';
const MAX_KNOWN_ORIGINS = 20;

export interface McpCredentials {
  userId: string;
  secret: string;
  relayUrl: string;
}

export interface McpKnownOrigin {
  origin: string;
  lastSeenAt: number;
}

export interface McpSettings {
  /** Off by default. */
  enabled: boolean;
  /** True once the initial course allowlist has been seeded or saved by the user. */
  allowlistInitialized: boolean;
  /** Positive allowlist keyed by `mcpCourseKey(origin, courseId)`. */
  allowedCourses: Record<string, true>;
  /** Canvas origins seen by the extension, most recently seen first. */
  knownOrigins: McpKnownOrigin[];
}

export const DEFAULT_MCP_SETTINGS: McpSettings = {
  enabled: false,
  allowlistInitialized: false,
  allowedCourses: {},
  knownOrigins: [],
};

export type McpConnectionStatus =
  | 'disabled'
  | 'registering'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'error';

export interface McpPendingApproval {
  requestId: string;
  code: string;
  clientName: string;
  requestedAt: number;
  expiresAt: number;
}

export interface McpState {
  status: McpConnectionStatus;
  hasActiveSessions: boolean;
  activeSessionCount: number;
  pendingApproval: McpPendingApproval | null;
  lastConnectedAt: number | null;
  lastError: string | null;
  coursesByOrigin: Record<string, ActiveCourse[]>;
}

export const DEFAULT_MCP_STATE: McpState = {
  status: 'disabled',
  hasActiveSessions: false,
  activeSessionCount: 0,
  pendingApproval: null,
  lastConnectedAt: null,
  lastError: null,
  coursesByOrigin: {},
};

const CONNECTION_STATUSES: readonly McpConnectionStatus[] = [
  'disabled',
  'registering',
  'connecting',
  'connected',
  'reconnecting',
  'error',
];

export function mcpCourseKey(origin: string, courseId: string): string {
  return `${origin}|${courseId}`;
}

function isHttpsOrigin(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0) return false;
  try {
    const parsed = new URL(value);
    return (
      parsed.protocol === 'https:' &&
      parsed.origin === value &&
      parsed.username === '' &&
      parsed.password === ''
    );
  } catch {
    return false;
  }
}

function isMcpCourseKey(key: string): boolean {
  const sep = key.indexOf('|');
  if (sep <= 0) return false;
  const origin = key.slice(0, sep);
  const courseId = key.slice(sep + 1);
  return isHttpsOrigin(origin) && /^\d{1,20}$/.test(courseId);
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const finiteOrNull = (v: unknown) => (v === null ? null : finite(v) ? v : undefined);
const stringOrNull = (v: unknown) => (v === null || typeof v === 'string' ? v : undefined);

function cleanKnownOrigins(v: unknown): McpKnownOrigin[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const byOrigin = new Map<string, number>();
  for (const item of v) {
    if (!isRecord(item) || !isHttpsOrigin(item.origin) || !finite(item.lastSeenAt)) continue;
    const prev = byOrigin.get(item.origin);
    if (prev === undefined || item.lastSeenAt > prev) {
      byOrigin.set(item.origin, item.lastSeenAt);
    }
  }
  return [...byOrigin.entries()]
    .map(([origin, lastSeenAt]) => ({ origin, lastSeenAt }))
    .sort((a, b) => b.lastSeenAt - a.lastSeenAt || a.origin.localeCompare(b.origin))
    .slice(0, MAX_KNOWN_ORIGINS);
}

function cleanActiveCourses(v: unknown): ActiveCourse[] | undefined {
  if (!Array.isArray(v)) return undefined;
  return v.flatMap((c: unknown) =>
    isRecord(c) && typeof c.courseId === 'string' && typeof c.name === 'string' && typeof c.courseCode === 'string'
      ? [{ courseId: c.courseId, name: c.name, courseCode: c.courseCode }]
      : [],
  );
}

function cleanPendingApproval(v: unknown): McpPendingApproval | null | undefined {
  if (v === null) return null;
  if (!isRecord(v)) return undefined;
  if (
    typeof v.requestId !== 'string' ||
    v.requestId.length === 0 ||
    typeof v.code !== 'string' ||
    v.code.length === 0 ||
    typeof v.clientName !== 'string' ||
    !finite(v.requestedAt) ||
    !finite(v.expiresAt)
  ) {
    return undefined;
  }
  return {
    requestId: v.requestId,
    code: v.code,
    clientName: v.clientName,
    requestedAt: v.requestedAt,
    expiresAt: v.expiresAt,
  };
}

const MCP_SETTINGS_VALIDATORS: Validators<McpSettings> = {
  enabled: (v) => (typeof v === 'boolean' ? v : undefined),
  allowlistInitialized: (v) => (typeof v === 'boolean' ? v : undefined),
  allowedCourses: (v) => {
    if (!isRecord(v)) return undefined;
    const out: Record<string, true> = {};
    for (const [key, val] of Object.entries(v)) {
      if (val === true && isMcpCourseKey(key)) out[key] = true;
    }
    return out;
  },
  knownOrigins: cleanKnownOrigins,
};

const MCP_STATE_VALIDATORS: Validators<McpState> = {
  status: (v) => CONNECTION_STATUSES.find((s) => s === v),
  hasActiveSessions: (v) => (typeof v === 'boolean' ? v : undefined),
  activeSessionCount: (v) => (finite(v) && v >= 0 ? Math.round(v) : undefined),
  pendingApproval: cleanPendingApproval,
  lastConnectedAt: finiteOrNull,
  lastError: stringOrNull,
  coursesByOrigin: (v) => {
    if (!isRecord(v)) return undefined;
    const out: Record<string, ActiveCourse[]> = {};
    for (const [origin, list] of Object.entries(v)) {
      if (!isHttpsOrigin(origin)) continue;
      const cleaned = cleanActiveCourses(list);
      if (cleaned !== undefined) out[origin] = cleaned;
    }
    return out;
  },
};

function cleanCredentials(v: unknown): McpCredentials | null {
  if (!isRecord(v)) return null;
  if (
    typeof v.userId !== 'string' ||
    v.userId.length === 0 ||
    typeof v.secret !== 'string' ||
    v.secret.length === 0 ||
    typeof v.relayUrl !== 'string' ||
    v.relayUrl.length === 0
  ) {
    return null;
  }
  return { userId: v.userId, secret: v.secret, relayUrl: v.relayUrl };
}

export async function getMcpCredentials(): Promise<McpCredentials | null> {
  const items = await browser.storage.local.get(MCP_CREDENTIALS_KEY);
  return cleanCredentials(items[MCP_CREDENTIALS_KEY]);
}

export function setMcpCredentials(creds: McpCredentials): Promise<void> {
  return withStorageLock(async () => {
    const cleaned = cleanCredentials(creds);
    if (!cleaned) throw new Error('Invalid MCP credentials');
    await browser.storage.local.set({ [MCP_CREDENTIALS_KEY]: cleaned });
  });
}

export function clearMcpCredentials(): Promise<void> {
  return withStorageLock(async () => {
    await browser.storage.local.remove(MCP_CREDENTIALS_KEY);
  });
}

export async function getMcpSettings(): Promise<McpSettings> {
  const items = await browser.storage.local.get(MCP_SETTINGS_KEY);
  return mergeValid(DEFAULT_MCP_SETTINGS, items[MCP_SETTINGS_KEY], MCP_SETTINGS_VALIDATORS);
}

export function updateMcpSettings(
  updater: Partial<McpSettings> | ((prev: McpSettings) => McpSettings),
): Promise<McpSettings> {
  return withStorageLock(async () => {
    const prev = await getMcpSettings();
    const next =
      typeof updater === 'function'
        ? mergeValid(DEFAULT_MCP_SETTINGS, updater(prev), MCP_SETTINGS_VALIDATORS)
        : mergeValid(prev, updater, MCP_SETTINGS_VALIDATORS);
    await browser.storage.local.set({ [MCP_SETTINGS_KEY]: next });
    return next;
  });
}

export function recordKnownOrigin(origin: string, nowMs: number = Date.now()): Promise<McpSettings> {
  if (!isHttpsOrigin(origin)) return getMcpSettings();
  return updateMcpSettings((prev) => ({
    ...prev,
    knownOrigins: [{ origin, lastSeenAt: nowMs }, ...prev.knownOrigins.filter((o) => o.origin !== origin)].slice(
      0,
      MAX_KNOWN_ORIGINS,
    ),
  }));
}

export async function getMcpState(): Promise<McpState> {
  const items = await browser.storage.local.get(MCP_STATE_KEY);
  return mergeValid(DEFAULT_MCP_STATE, items[MCP_STATE_KEY], MCP_STATE_VALIDATORS);
}

export function updateMcpState(
  updater: Partial<McpState> | ((prev: McpState) => McpState),
): Promise<McpState> {
  return withStorageLock(async () => {
    const prev = await getMcpState();
    const next =
      typeof updater === 'function'
        ? mergeValid(DEFAULT_MCP_STATE, updater(prev), MCP_STATE_VALIDATORS)
        : mergeValid(prev, updater, MCP_STATE_VALIDATORS);
    await browser.storage.local.set({ [MCP_STATE_KEY]: next });
    return next;
  });
}

export function watchMcp(cb: (settings: McpSettings, state: McpState) => void): () => void {
  let active = true;
  const listener = (changes: Record<string, unknown>, area: string) => {
    if (area !== 'local') return;
    if (!(MCP_SETTINGS_KEY in changes || MCP_STATE_KEY in changes)) return;
    Promise.all([getMcpSettings(), getMcpState()])
      .then(([settings, state]) => {
        if (active) cb(settings, state);
      })
      .catch((err: unknown) => {
        console.error('open-campus: mcp watcher failed', err);
      });
  };
  browser.storage.onChanged.addListener(listener);
  return () => {
    active = false;
    browser.storage.onChanged.removeListener(listener);
  };
}
