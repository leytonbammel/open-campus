import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import background from '../../src/entrypoints/background';
import { PREVIEW_PORT_NAME } from '../../src/lib/messages';
import { updateCardSettings, updateSettings } from '../../src/lib/storage/settings';
import { refreshThemeCache } from '../../src/lib/storage/theme-cache-store';
import { saveTheme } from '../../src/lib/storage/themes-store';
import { DEFAULT_DARK_ID, DEFAULT_LIGHT_ID, PRESETS } from '../../src/lib/themes/presets';
import { resolveTheme, type ThemeCache } from '../../src/lib/themes/theme-cache';

const USER_A = 'user:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

async function storedCache(): Promise<ThemeCache | undefined> {
  return (await fakeBrowser.storage.local.get('themeCache')).themeCache as ThemeCache | undefined;
}

let onConnectListeners: Array<(port: unknown) => void> = [];

beforeEach(() => {
  fakeBrowser.reset();
  onConnectListeners = [];
  vi.spyOn(browser.runtime.onConnect, 'addListener').mockImplementation((fn) => {
    onConnectListeners.push(fn as (port: unknown) => void);
  });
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

    await fakeBrowser.storage.local.remove('themeCache');
    await updateCardSettings({ gradient: true });
    await vi.waitFor(async () => expect(await storedCache()).toBeDefined());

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
});
