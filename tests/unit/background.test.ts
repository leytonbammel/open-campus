import { beforeEach, describe, expect, test, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import background from '../../src/entrypoints/background';
import { updateCardSettings, updateSettings } from '../../src/lib/storage/settings';
import { refreshThemeCache } from '../../src/lib/storage/theme-cache-store';
import { saveTheme } from '../../src/lib/storage/themes-store';
import { DEFAULT_DARK_ID, DEFAULT_LIGHT_ID, PRESETS } from '../../src/lib/themes/presets';
import { resolveTheme, type ThemeCache } from '../../src/lib/themes/theme-cache';

const USER_A = 'user:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

async function storedCache(): Promise<ThemeCache | undefined> {
  return (await fakeBrowser.storage.local.get('themeCache')).themeCache as ThemeCache | undefined;
}

beforeEach(() => {
  fakeBrowser.reset();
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
});
