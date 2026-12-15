import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import background from '../../src/entrypoints/background';
import { PREVIEW_PORT_NAME, type CanvasSnapshot } from '../../src/lib/messages';
import { updateCardSettings, updateSettings } from '../../src/lib/storage/settings';
import { refreshThemeCache } from '../../src/lib/storage/theme-cache-store';
import { saveTheme } from '../../src/lib/storage/themes-store';
import { DEFAULT_DARK_ID, DEFAULT_LIGHT_ID, PRESETS } from '../../src/lib/themes/presets';
import { resolveTheme, type ThemeCache } from '../../src/lib/themes/theme-cache';

const orchestrator = vi.hoisted(() => ({
  connectCalendar: vi.fn(),
  disconnectCalendar: vi.fn(),
  syncSnapshot: vi.fn(),
  hasOpenCanvasTab: vi.fn(),
  requestSyncFromOpenCanvasTabs: vi.fn(),
}));
vi.mock('../../src/lib/calendar/sync-orchestrator', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/lib/calendar/sync-orchestrator')>()),
  ...orchestrator,
}));

const mcpClient = vi.hoisted(() => ({
  getMcpStatusReply: vi.fn(),
  enableMcpAccess: vi.fn(),
  respondToPairingApproval: vi.fn(),
  revokeAllMcpSessions: vi.fn(),
  setMcpAllowlist: vi.fn(),
  refreshMcpCourses: vi.fn(),
  onMcpLifecycle: vi.fn(),
  onMcpAlarm: vi.fn(),
}));
vi.mock('../../src/lib/mcp/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/lib/mcp/client')>()),
  ...mcpClient,
}));

const USER_A = 'user:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

async function storedCache(): Promise<ThemeCache | undefined> {
  return (await fakeBrowser.storage.local.get('themeCache')).themeCache as ThemeCache | undefined;
}

let onConnectListeners: Array<(port: unknown) => void> = [];
let onPermissionsRemoved: Array<() => void> = [];
let onPermissionsAdded: Array<() => void> = [];
let onTabsUpdated: Array<(tabId: number, changeInfo: { status?: string; url?: string }, tab: { url?: string }) => void> = [];
let onAlarms: Array<(alarm: { name: string }) => void> = [];
let sidePanelSetOptions: ReturnType<typeof vi.fn>;

const SCHOOL = 'https://canvas.school.edu/*';

function mockSiteApis(origins: string[] = []) {
  vi.spyOn(browser.runtime, 'getManifest').mockReturnValue({
    manifest_version: 3,
    name: 'OpenCampus',
    version: '0.1.0',
    host_permissions: ['https://*.instructure.com/*'],
  } as ReturnType<typeof browser.runtime.getManifest>);
  const getAll = vi.spyOn(browser.permissions, 'getAll').mockResolvedValue({ origins, permissions: [] } as never);
  vi.spyOn(browser.scripting, 'getRegisteredContentScripts').mockResolvedValue([] as never);
  const register = vi
    .spyOn(browser.scripting, 'registerContentScripts')
    .mockResolvedValue(undefined as never);
  return { getAll, register };
}

beforeEach(() => {
  fakeBrowser.reset();
  onConnectListeners = [];
  onPermissionsRemoved = [];
  onPermissionsAdded = [];
  onTabsUpdated = [];
  onAlarms = [];
  for (const fn of Object.values(mcpClient)) fn.mockReset();
  mcpClient.onMcpLifecycle.mockResolvedValue(undefined);
  mcpClient.onMcpAlarm.mockResolvedValue(undefined);
  mcpClient.getMcpStatusReply.mockResolvedValue({ settings: {}, state: {}, connectorUrl: null, configured: true });
  mcpClient.enableMcpAccess.mockResolvedValue({ ok: true });
  mcpClient.respondToPairingApproval.mockResolvedValue({ ok: true });
  mcpClient.revokeAllMcpSessions.mockResolvedValue({ ok: true });
  mcpClient.setMcpAllowlist.mockResolvedValue({ ok: true });
  mcpClient.refreshMcpCourses.mockResolvedValue({ ok: true });
  sidePanelSetOptions = vi.fn(() => Promise.resolve());
  Object.defineProperty(browser, 'sidePanel', {
    value: { setOptions: sidePanelSetOptions },
    configurable: true,
    writable: true,
  });
  Object.defineProperty(browser, 'alarms', {
    value: {
      onAlarm: {
        addListener: (fn: (alarm: { name: string }) => void) => {
          onAlarms.push(fn);
        },
      },
    },
    configurable: true,
    writable: true,
  });
  vi.spyOn(browser.runtime.onConnect, 'addListener').mockImplementation((fn) => {
    onConnectListeners.push(fn as (port: unknown) => void);
  });
  vi.spyOn(browser.permissions.onRemoved, 'addListener').mockImplementation((fn) => {
    onPermissionsRemoved.push(fn as () => void);
  });
  vi.spyOn(browser.permissions.onAdded, 'addListener').mockImplementation((fn) => {
    onPermissionsAdded.push(fn as () => void);
  });
  vi.spyOn(browser.tabs.onUpdated, 'addListener').mockImplementation((fn) => {
    onTabsUpdated.push(fn as (tabId: number, changeInfo: { status?: string; url?: string }, tab: { url?: string }) => void);
  });
  mockSiteApis();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('refreshThemeCache', () => {
  test('missing saved theme id falls back', async () => {
    await updateSettings({ lightThemeId: 'user:00000000-0000-0000-0000-000000000000' });
    expect((await refreshThemeCache()).light.id).toBe(DEFAULT_LIGHT_ID);
  });

  test('resolves saved themes and writes the cache to local storage', async () => {
    await saveTheme({ ...PRESETS[0]!, id: USER_A, name: 'Mine' });
    await updateSettings({ darkThemeId: USER_A, themingEnabled: true, darkMode: 'always' });
    const cache = await refreshThemeCache();
    expect(cache).toMatchObject({ enabled: true, mode: 'always' });
    expect(cache.light.id).toBe(DEFAULT_LIGHT_ID);
    expect(cache.dark).toEqual(resolveTheme({ ...PRESETS[0]!, id: USER_A, name: 'Mine' }));
    expect(await storedCache()).toEqual(cache);
  });

  test('overlapping refreshes land in call order', async () => {
    const realGet = fakeBrowser.storage.sync.get.bind(fakeBrowser.storage.sync);
    let releaseFirst: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let calls = 0;
    vi.spyOn(fakeBrowser.storage.sync, 'get').mockImplementation((async (keys: unknown) => {
      const result = await realGet(keys as string);
      // The first refresh reads settings, then stalls before it can write.
      if (calls++ === 0) await gate;
      return result;
    }) as typeof fakeBrowser.storage.sync.get);

    const first = refreshThemeCache();
    await updateSettings({ themingEnabled: true });
    const second = refreshThemeCache();
    await new Promise((r) => setTimeout(r, 10));
    releaseFirst();
    await Promise.all([first, second]);

    expect((await storedCache())?.enabled).toBe(true);
  });

  test('a failed refresh does not block later ones', async () => {
    const spy = vi.spyOn(fakeBrowser.storage.sync, 'get').mockRejectedValueOnce(new Error('boom'));
    await expect(refreshThemeCache()).rejects.toThrow('boom');
    spy.mockRestore();
    await updateSettings({ themingEnabled: true });
    expect((await refreshThemeCache()).enabled).toBe(true);
  });

  test('defaults produce the default presets', async () => {
    const cache = await refreshThemeCache();
    expect(cache.light.id).toBe(DEFAULT_LIGHT_ID);
    expect(cache.dark.id).toBe(DEFAULT_DARK_ID);
    expect(cache.enabled).toBe(false);
  });
});

describe('background', () => {
  test('refreshes the cache on install, startup, and relevant storage changes', async () => {
    background.main();

    await fakeBrowser.runtime.onInstalled.trigger({ reason: 'install' });
    await vi.waitFor(async () => expect((await storedCache())?.light.id).toBe(DEFAULT_LIGHT_ID));

    await fakeBrowser.storage.local.remove('themeCache');
    await fakeBrowser.runtime.onStartup.trigger();
    await vi.waitFor(async () => expect(await storedCache()).toBeDefined());

    await updateSettings({ themingEnabled: true });
    await vi.waitFor(async () => expect((await storedCache())?.enabled).toBe(true));

    // Card settings don't feed the theme cache, so they don't rebuild it.
    await fakeBrowser.storage.local.remove('themeCache');
    await updateCardSettings({ gradient: true });
    await new Promise((r) => setTimeout(r, 10));
    expect(await storedCache()).toBeUndefined();

    await fakeBrowser.storage.local.remove('themeCache');
    await updateSettings({ lightThemeId: USER_A });
    await vi.waitFor(async () => expect((await storedCache())?.light.id).toBe(DEFAULT_LIGHT_ID));
    await saveTheme({ ...PRESETS[1]!, id: USER_A, name: 'Mine' });
    await vi.waitFor(async () => expect((await storedCache())?.light.id).toBe(USER_A));
  });

  test('ignores unrelated storage changes', async () => {
    background.main();
    await fakeBrowser.storage.sync.set({ unrelated: 1 });
    await fakeBrowser.storage.local.set({ other: 1 });
    await new Promise((r) => setTimeout(r, 10));
    expect(await storedCache()).toBeUndefined();
  });

  test('sends oc/preview-end to recorded tab ids only when oc-preview port disconnects', async () => {
    background.main();
    const sendMessage = vi.spyOn(browser.tabs, 'sendMessage').mockResolvedValue(undefined);

    const makeMockPort = (name: string, sender?: { tab?: { id: number } }) => {
      const messageListeners: Array<(msg: unknown) => void> = [];
      const disconnectListeners: Array<() => void> = [];
      return {
        name,
        sender,
        onMessage: { addListener: (fn: (msg: unknown) => void) => messageListeners.push(fn) },
        onDisconnect: { addListener: (fn: () => void) => disconnectListeners.push(fn) },
        emitMessage: (msg: unknown) => messageListeners.forEach((fn) => fn(msg)),
        emitDisconnect: () => disconnectListeners.forEach((fn) => fn()),
      };
    };

    // Unrelated port name is ignored
    const otherPort = makeMockPort('other-port');
    onConnectListeners.forEach((fn) => fn(otherPort));
    otherPort.emitMessage({ tabIds: [1] });
    otherPort.emitDisconnect();
    expect(sendMessage).not.toHaveBeenCalled();

    // Content-script sender (has sender.tab) is ignored
    const contentPort = makeMockPort(PREVIEW_PORT_NAME, { tab: { id: 99 } });
    onConnectListeners.forEach((fn) => fn(contentPort));
    contentPort.emitMessage({ tabIds: [99] });
    contentPort.emitDisconnect();
    expect(sendMessage).not.toHaveBeenCalled();

    // Preview port sends preview-end only to valid non-negative integer tab ids on disconnect
    const previewPort = makeMockPort(PREVIEW_PORT_NAME);
    onConnectListeners.forEach((fn) => fn(previewPort));
    previewPort.emitMessage({ tabIds: [10] });
    previewPort.emitMessage({ tabIds: 'not-an-array' });
    previewPort.emitMessage(null);
    previewPort.emitMessage({ tabIds: [20, -1, 1.5, Number.NaN, '30', null, 0] });
    previewPort.emitDisconnect();

    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect(sendMessage).toHaveBeenNthCalledWith(1, 20, { type: 'oc/preview-end' });
    expect(sendMessage).toHaveBeenNthCalledWith(2, 0, { type: 'oc/preview-end' });
  });

  test('syncs custom site scripts on install, startup, sites-changed and permission changes', async () => {
    const { getAll, register } = mockSiteApis([SCHOOL]);
    background.main();

    await fakeBrowser.runtime.onInstalled.trigger({ reason: 'install' });
    await vi.waitFor(() => expect(register).toHaveBeenCalledTimes(1));
    expect(register).toHaveBeenCalledWith([expect.objectContaining({ id: 'oc-custom-sites', matches: [SCHOOL] })]);

    await fakeBrowser.runtime.onStartup.trigger();
    await vi.waitFor(() => expect(register).toHaveBeenCalledTimes(2));

    // The sender waits for the sync to finish before reloading the tab.
    await browser.runtime.sendMessage({ type: 'oc/sites-changed' });
    expect(register).toHaveBeenCalledTimes(3);

    onPermissionsRemoved.forEach((fn) => fn());
    await vi.waitFor(() => expect(register).toHaveBeenCalledTimes(4));

    onPermissionsAdded.forEach((fn) => fn());
    await vi.waitFor(() => expect(register).toHaveBeenCalledTimes(5));
    expect(getAll).toHaveBeenCalledTimes(5);
  });

  test('a failing sync does not throw out of the listeners', async () => {
    vi.spyOn(browser.permissions, 'getAll').mockRejectedValue(new Error('boom'));
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    background.main();

    await expect(fakeBrowser.runtime.onStartup.trigger()).resolves.toBeDefined();
    await expect(browser.runtime.sendMessage({ type: 'oc/sites-changed' })).resolves.toBeUndefined();
    expect(() => onPermissionsRemoved.forEach((fn) => fn())).not.toThrow();
    await vi.waitFor(() =>
      expect(consoleError).toHaveBeenCalledWith('open-campus: failed to sync custom site scripts', expect.any(Error)),
    );
  });

  test('ignores unrelated runtime messages', async () => {
    const { getAll } = mockSiteApis([SCHOOL]);
    background.main();
    await expect(browser.runtime.sendMessage({ type: 'oc/preview-end' })).resolves.toBeUndefined();
    expect(getAll).not.toHaveBeenCalled();
  });
});

describe('calendar message routing', () => {
  const CANVAS = 'https://school.instructure.com';
  const SNAPSHOT: CanvasSnapshot = {
    origin: CANVAS,
    userId: '42',
    fetchedAt: 1,
    windowStartIso: '2026-12-07T06:00:00.000Z',
    windowEndIso: '2027-01-04T06:00:00.000Z',
    complete: true,
    courses: [],
    items: [],
  };
  const CONTENT_SENDER = { tab: { id: 7, url: `${CANVAS}/courses/1` }, url: `${CANVAS}/courses/1` };

  /** Delivers `message` to the background's listeners as `sender`; resolves with the reply, if any. */
  async function deliver(message: unknown, sender: object): Promise<unknown> {
    let respond: (value: unknown) => void = () => {};
    const reply = new Promise((resolve) => {
      respond = resolve;
    });
    const results = await fakeBrowser.runtime.onMessage.trigger(message, sender, respond);
    return results.some((r: unknown) => r === true) ? reply : undefined;
  }

  beforeEach(() => {
    for (const fn of Object.values(orchestrator)) fn.mockReset();
    orchestrator.connectCalendar.mockResolvedValue({ ok: true, email: 'student@gmail.com' });
    orchestrator.disconnectCalendar.mockResolvedValue({ ok: true });
    orchestrator.syncSnapshot.mockResolvedValue({ ok: true, eventCount: 3 });
    orchestrator.hasOpenCanvasTab.mockResolvedValue(true);
    orchestrator.requestSyncFromOpenCanvasTabs.mockResolvedValue({ ok: true, eventCount: 5 });
  });

  test('rejects oc/calendar-connect, oc/calendar-disconnect, oc/calendar-sync-now and oc/calendar-settings-changed from content scripts (sender.tab set)', async () => {
    background.main();
    for (const message of [
      { type: 'oc/calendar-connect' },
      { type: 'oc/calendar-disconnect', deleteCalendar: true },
      { type: 'oc/calendar-sync-now' },
      { type: 'oc/calendar-settings-changed' },
      { type: 'oc/calendar-has-canvas-tab' },
    ]) {
      await expect(deliver(message, CONTENT_SENDER)).resolves.toBeUndefined();
    }
    expect(orchestrator.connectCalendar).not.toHaveBeenCalled();
    expect(orchestrator.disconnectCalendar).not.toHaveBeenCalled();
    expect(orchestrator.requestSyncFromOpenCanvasTabs).not.toHaveBeenCalled();
    expect(orchestrator.hasOpenCanvasTab).not.toHaveBeenCalled();
  });

  test('rejects oc/calendar-snapshot when sender.tab URL origin does not match snapshot.origin', async () => {
    background.main();
    const message = { type: 'oc/calendar-snapshot', snapshot: SNAPSHOT, trigger: 'auto' };
    await expect(
      deliver(message, { tab: { id: 7, url: 'https://evil.instructure.com/x' }, url: `${CANVAS}/x` }),
    ).resolves.toBeUndefined();
    // Not from a tab at all (an extension page), or a tab without a readable URL.
    await expect(deliver(message, { url: `${CANVAS}/x` })).resolves.toBeUndefined();
    await expect(deliver(message, { tab: { id: 7 } })).resolves.toBeUndefined();
    // Malformed snapshot or a trigger other than auto.
    await expect(
      deliver({ ...message, snapshot: { ...SNAPSHOT, items: 'nope' } }, CONTENT_SENDER),
    ).resolves.toBeUndefined();
    await expect(deliver({ ...message, trigger: 'manual' }, CONTENT_SENDER)).resolves.toBeUndefined();
    expect(orchestrator.syncSnapshot).not.toHaveBeenCalled();
  });

  test('routes valid calendar messages to sync-orchestrator and returns replies', async () => {
    background.main();
    const panel = { url: 'chrome-extension://abc/sidepanel.html' };

    await expect(deliver({ type: 'oc/calendar-connect' }, panel)).resolves.toEqual({
      ok: true,
      email: 'student@gmail.com',
    });
    expect(orchestrator.connectCalendar).toHaveBeenCalledTimes(1);
    orchestrator.requestSyncFromOpenCanvasTabs.mockClear();

    await expect(deliver({ type: 'oc/calendar-disconnect', deleteCalendar: true }, panel)).resolves.toEqual({
      ok: true,
    });
    await deliver({ type: 'oc/calendar-disconnect', deleteCalendar: 'yes' }, panel);
    expect(orchestrator.disconnectCalendar.mock.calls).toEqual([[true], [false]]);

    await expect(deliver({ type: 'oc/calendar-sync-now' }, panel)).resolves.toEqual({ ok: true, eventCount: 5 });
    await deliver({ type: 'oc/calendar-settings-changed' }, panel);
    expect(orchestrator.requestSyncFromOpenCanvasTabs.mock.calls).toEqual([
      [true, 'manual'],
      [true, 'settings'],
    ]);

    await expect(deliver({ type: 'oc/calendar-has-canvas-tab' }, panel)).resolves.toEqual({ hasCanvasTab: true });

    const snapshotMessage = { type: 'oc/calendar-snapshot', snapshot: SNAPSHOT, trigger: 'auto' };
    await expect(deliver(snapshotMessage, CONTENT_SENDER)).resolves.toEqual({ ok: true, eventCount: 3 });
    expect(orchestrator.syncSnapshot).toHaveBeenCalledWith(SNAPSHOT, 'auto');
  });

  test('after a successful connect, starts a sync through open Canvas tabs without holding up the reply', async () => {
    background.main();
    const panel = { url: 'chrome-extension://abc/sidepanel.html' };
    let finishSync: (value: unknown) => void = () => {};
    orchestrator.requestSyncFromOpenCanvasTabs.mockReturnValueOnce(
      new Promise((resolve) => {
        finishSync = resolve;
      }),
    );
    // The connect has finished (and released its lock) before the sync is asked for.
    let connectDone = false;
    orchestrator.connectCalendar.mockImplementationOnce(async () => {
      expect(orchestrator.requestSyncFromOpenCanvasTabs).not.toHaveBeenCalled();
      connectDone = true;
      return { ok: true, email: 'student@gmail.com' };
    });

    await expect(deliver({ type: 'oc/calendar-connect' }, panel)).resolves.toEqual({
      ok: true,
      email: 'student@gmail.com',
    });
    expect(connectDone).toBe(true);
    expect(orchestrator.requestSyncFromOpenCanvasTabs.mock.calls).toEqual([[true, 'manual']]);
    finishSync({ ok: true, eventCount: 1 });

    // No sync after a failed connect.
    orchestrator.connectCalendar.mockResolvedValueOnce({ ok: false, reason: 'cancelled' });
    await expect(deliver({ type: 'oc/calendar-connect' }, panel)).resolves.toEqual({ ok: false, reason: 'cancelled' });
    expect(orchestrator.requestSyncFromOpenCanvasTabs).toHaveBeenCalledTimes(1);
  });

  test('replies with an error result when an orchestrator call throws', async () => {
    background.main();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    orchestrator.connectCalendar.mockRejectedValueOnce(new Error('boom'));
    await expect(deliver({ type: 'oc/calendar-connect' }, {})).resolves.toEqual({ ok: false, reason: 'error' });
    expect(consoleError).toHaveBeenCalledWith('open-campus: calendar request failed', expect.any(Error));
  });
});

describe('side panel tab scoping', () => {
  test('disables the global side panel on background startup and install/startup lifecycle', async () => {
    background.main();
    expect(sidePanelSetOptions).toHaveBeenCalledWith({ enabled: false });

    sidePanelSetOptions.mockClear();
    await fakeBrowser.runtime.onInstalled.trigger({ reason: 'install' });
    expect(sidePanelSetOptions).toHaveBeenCalledWith({ enabled: false });
  });

  test('disables tab side panel when a tab navigates away from Canvas, but keeps it on Canvas origins', async () => {
    mockSiteApis([SCHOOL]);
    background.main();
    sidePanelSetOptions.mockClear();

    // Navigating within Instructure Canvas keeps side panel enabled
    for (const listener of onTabsUpdated) {
      listener(10, { status: 'complete' }, { url: 'https://school.instructure.com/courses/1' });
    }
    await new Promise((r) => setTimeout(r, 10));
    expect(sidePanelSetOptions).not.toHaveBeenCalled();

    // Navigating within a granted custom school domain keeps side panel enabled
    for (const listener of onTabsUpdated) {
      listener(11, { status: 'complete' }, { url: 'https://canvas.school.edu/courses/1' });
    }
    await new Promise((r) => setTimeout(r, 10));
    expect(sidePanelSetOptions).not.toHaveBeenCalled();

    // Navigating to a non-Canvas page disables the tab-specific side panel
    for (const listener of onTabsUpdated) {
      listener(10, { status: 'complete' }, { url: 'https://www.youtube.com/' });
    }
    await vi.waitFor(() => {
      expect(sidePanelSetOptions).toHaveBeenCalledWith({ tabId: 10, enabled: false });
    });

    // Unreadable URL (no host permission on non-Canvas tab in production) also disables it
    sidePanelSetOptions.mockClear();
    for (const listener of onTabsUpdated) {
      listener(12, { status: 'complete' }, {});
    }
    await vi.waitFor(() => {
      expect(sidePanelSetOptions).toHaveBeenCalledWith({ tabId: 12, enabled: false });
    });
  });
});

describe('toolbar icon color scheme', () => {
  const OFFSCREEN_URL = browser.runtime.getURL('/offscreen.html');
  let setIcon: ReturnType<typeof vi.fn>;
  let createDocument: ReturnType<typeof vi.fn>;
  let hasDocument: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    setIcon = vi.fn(() => Promise.resolve());
    createDocument = vi.fn(() => Promise.resolve());
    hasDocument = vi.fn(() => Promise.resolve(false));
    Object.defineProperty(browser, 'action', { value: { setIcon }, configurable: true, writable: true });
    Object.defineProperty(browser, 'offscreen', {
      value: {
        createDocument,
        hasDocument,
        Reason: { MATCH_MEDIA: 'MATCH_MEDIA', DOM_PARSER: 'DOM_PARSER', WORKERS: 'WORKERS' },
      },
      configurable: true,
      writable: true,
    });
  });

  test('opens the offscreen watcher when the service worker starts', async () => {
    background.main();
    await vi.waitFor(() =>
      expect(createDocument).toHaveBeenCalledWith(
        expect.objectContaining({
          url: '/offscreen.html',
          reasons: ['MATCH_MEDIA', 'DOM_PARSER', 'WORKERS'],
        }),
      ),
    );
  });

  test('does not open a second watcher when one already exists', async () => {
    hasDocument.mockResolvedValue(true);
    background.main();
    await vi.waitFor(() => expect(hasDocument).toHaveBeenCalled());
    expect(createDocument).not.toHaveBeenCalled();
  });

  test('switches to the white-ring icons in dark mode and back in light mode', async () => {
    background.main();
    await fakeBrowser.runtime.onMessage.trigger({ type: 'oc/color-scheme', dark: true }, { url: OFFSCREEN_URL }, () => {});
    expect(setIcon).toHaveBeenLastCalledWith({
      path: expect.objectContaining({ 16: '/icon-dark/16.png', 32: '/icon-dark/32.png', 128: '/icon-dark/128.png' }),
    });
    await fakeBrowser.runtime.onMessage.trigger({ type: 'oc/color-scheme', dark: false }, { url: OFFSCREEN_URL }, () => {});
    expect(setIcon).toHaveBeenLastCalledWith({
      path: expect.objectContaining({ 16: '/icon/16.png', 32: '/icon/32.png', 128: '/icon/128.png' }),
    });
  });

  test('ignores color-scheme messages from anything but the offscreen document', async () => {
    background.main();
    const message = { type: 'oc/color-scheme', dark: true };
    await fakeBrowser.runtime.onMessage.trigger(message, { tab: { id: 1 }, url: OFFSCREEN_URL } as never, () => {});
    await fakeBrowser.runtime.onMessage.trigger(message, { url: browser.runtime.getURL('/popup.html') }, () => {});
    expect(setIcon).not.toHaveBeenCalled();
  });
});

describe('MCP message routing and alarms', () => {
  const CANVAS = 'https://school.instructure.com';
  const CONTENT_SENDER = { tab: { id: 9, url: `${CANVAS}/courses/1` }, url: `${CANVAS}/courses/1` };
  const PANEL_SENDER = { url: 'chrome-extension://abc/sidepanel.html' };

  async function deliver(message: unknown, sender: object): Promise<unknown> {
    let respond: (value: unknown) => void = () => {};
    const reply = new Promise((resolve) => {
      respond = resolve;
    });
    const results = await fakeBrowser.runtime.onMessage.trigger(message, sender, respond);
    return results.some((r: unknown) => r === true) ? reply : undefined;
  }

  test('rejects all oc/mcp-* control messages from content scripts (sender.tab set)', async () => {
    background.main();
    for (const message of [
      { type: 'oc/mcp-status' },
      { type: 'oc/mcp-set-enabled', enabled: true },
      { type: 'oc/mcp-approve', requestId: 'r1', approve: true },
      { type: 'oc/mcp-revoke-all' },
      { type: 'oc/mcp-set-allowlist', allowedCourses: {} },
      { type: 'oc/mcp-refresh-courses' },
    ]) {
      await expect(deliver(message, CONTENT_SENDER)).resolves.toBeUndefined();
    }
    expect(mcpClient.enableMcpAccess).not.toHaveBeenCalled();
    expect(mcpClient.respondToPairingApproval).not.toHaveBeenCalled();
    expect(mcpClient.revokeAllMcpSessions).not.toHaveBeenCalled();
  });

  test('routes valid oc/mcp-* messages from extension pages and validates oc/canvas-origin-seen', async () => {
    background.main();

    await expect(deliver({ type: 'oc/mcp-set-enabled', enabled: true }, PANEL_SENDER)).resolves.toEqual({ ok: true });
    expect(mcpClient.enableMcpAccess).toHaveBeenCalledWith(true);

    await expect(
      deliver({ type: 'oc/mcp-approve', requestId: 'req-1', approve: true }, PANEL_SENDER),
    ).resolves.toEqual({ ok: true });
    expect(mcpClient.respondToPairingApproval).toHaveBeenCalledWith('req-1', true);

    await expect(deliver({ type: 'oc/mcp-revoke-all' }, PANEL_SENDER)).resolves.toEqual({ ok: true });
    expect(mcpClient.revokeAllMcpSessions).toHaveBeenCalledTimes(1);

    // Mismatched origin rejected
    await expect(
      deliver({ type: 'oc/canvas-origin-seen', origin: 'https://other.instructure.com' }, CONTENT_SENDER),
    ).resolves.toBeUndefined();

    // Matching permitted Canvas origin recorded
    await deliver({ type: 'oc/canvas-origin-seen', origin: CANVAS }, CONTENT_SENDER);
    const stored = (await fakeBrowser.storage.local.get('mcpSettings')).mcpSettings as {
      knownOrigins?: Array<{ origin: string }>;
    };
    expect(stored?.knownOrigins?.[0]?.origin).toBe(CANVAS);
  });

  test('forwards reconnect alarms to onMcpAlarm', async () => {
    background.main();
    for (const listener of onAlarms) {
      listener({ name: 'oc-mcp-reconnect' });
    }
    await vi.waitFor(() => expect(mcpClient.onMcpAlarm).toHaveBeenCalledWith('oc-mcp-reconnect'));
  });
});
