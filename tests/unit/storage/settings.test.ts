import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  DEFAULT_CARD_SETTINGS,
  DEFAULT_SETTINGS,
  SettingsTooLargeError,
  getCardSettings,
  getSettings,
  updateCardSettings,
  updateSettings,
  watchSettings,
} from '../../../src/lib/storage/settings';

beforeEach(() => {
  fakeBrowser.reset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('settings', () => {
  test('defaults', async () => expect(await getSettings()).toEqual(DEFAULT_SETTINGS));

  test('updateSettings merges a patch over stored values and persists it', async () => {
    await updateSettings({ themingEnabled: true });
    const next = await updateSettings({ darkMode: 'always' });
    expect(next).toEqual({ ...DEFAULT_SETTINGS, themingEnabled: true, darkMode: 'always' });
    expect(await getSettings()).toEqual(next);
  });

  test('drops corrupt stored values key by key instead of throwing', async () => {
    await fakeBrowser.storage.sync.set({
      settings: {
        themingEnabled: 'yes',
        lightThemeId: 'preset:meadow',
        darkThemeId: 42,
        darkMode: 'sometimes',
        darkSchedule: { start: '25:00', end: '07:00' },
      },
    });
    expect(await getSettings()).toEqual({ ...DEFAULT_SETTINGS, lightThemeId: 'preset:meadow' });
  });

  test('non-object stored settings fall back to defaults', async () => {
    await fakeBrowser.storage.sync.set({ settings: 'garbage' });
    expect(await getSettings()).toEqual(DEFAULT_SETTINGS);
  });

  test('updateSettings ignores invalid patch values', async () => {
    const next = await updateSettings({
      darkMode: 'nope' as never,
      darkSchedule: { start: '9:00', end: '07:00' },
      themingEnabled: true,
    });
    expect(next).toEqual({ ...DEFAULT_SETTINGS, themingEnabled: true });
  });
});

describe('card settings', () => {
  test('defaults', async () => {
    expect(await getCardSettings()).toEqual(DEFAULT_CARD_SETTINGS);
    expect(DEFAULT_CARD_SETTINGS).toEqual({
      perCardColors: {},
      perCardImages: {},
      useThemePalette: true,
      useThemeImages: true,
      gradient: false,
      condensed: false,
      hideOverlay: false,
      showGrades: false,
      gradesOnHover: false,
      showCounts: false,
      showAssignments: false,
      assignmentCount: 3,
      showPastDue: false,
      fullWidth: false,
      font: null,
      fontSize: 12,
    });
  });

  test('validates card font and clamps card fontSize to 10-18', async () => {
    await updateCardSettings({ font: 'Inter', fontSize: 16.4 });
    expect(await getCardSettings()).toMatchObject({ font: 'Inter', fontSize: 16 });

    await updateCardSettings({ font: 'system-mono', fontSize: 99 });
    expect(await getCardSettings()).toMatchObject({ font: 'system-mono', fontSize: 18 });

    await updateCardSettings({ font: 'BadFont' as never, fontSize: 2 });
    expect(await getCardSettings()).toMatchObject({ font: 'system-mono', fontSize: 10 });

    await updateCardSettings({ font: null });
    expect(await getCardSettings()).toMatchObject({ font: null });
  });

  test('card settings size guard', async () => {
    const huge = Object.fromEntries(
      Array.from({ length: 200 }, (_, i) => [String(i), 'https://example.com/' + 'a'.repeat(60)]),
    );
    await expect(updateCardSettings({ perCardImages: huge })).rejects.toBeInstanceOf(SettingsTooLargeError);
    expect(await getCardSettings()).toEqual(DEFAULT_CARD_SETTINGS);
  });

  test('assignmentCount clamped', async () =>
    expect((await updateCardSettings({ assignmentCount: 50 })).assignmentCount).toBe(10));

  test('assignmentCount clamped from below and rounded', async () => {
    expect((await updateCardSettings({ assignmentCount: 0 })).assignmentCount).toBe(1);
    expect((await updateCardSettings({ assignmentCount: 4.6 })).assignmentCount).toBe(5);
    expect((await updateCardSettings({ assignmentCount: Number.NaN })).assignmentCount).toBe(5);
  });

  test('drops invalid colors and image URLs', async () => {
    const next = await updateCardSettings({
      perCardColors: { '1': '#aabbcc', '2': 'red', '3': '#abc' },
      perCardImages: { '1': 'https://example.com/a.png', '2': 'http://example.com/b.png', '3': 'javascript:alert(1)' },
    });
    expect(next.perCardColors).toEqual({ '1': '#aabbcc' });
    expect(next.perCardImages).toEqual({ '1': 'https://example.com/a.png' });
  });

  test('concurrent updates to different keys all land', async () => {
    await Promise.all([
      updateCardSettings({ gradient: true }),
      updateCardSettings({ condensed: true }),
      updateCardSettings({ hideOverlay: true }),
      updateCardSettings({ showGrades: true }),
      updateCardSettings({ assignmentCount: 7 }),
    ]);
    expect(await getCardSettings()).toEqual({
      ...DEFAULT_CARD_SETTINGS,
      gradient: true,
      condensed: true,
      hideOverlay: true,
      showGrades: true,
      assignmentCount: 7,
    });
  });

  test('concurrent settings updates all land', async () => {
    await Promise.all([
      updateSettings({ themingEnabled: true }),
      updateSettings({ darkMode: 'always' }),
      updateSettings({ lightThemeId: 'preset:dune' }),
    ]);
    expect(await getSettings()).toEqual({
      ...DEFAULT_SETTINGS,
      themingEnabled: true,
      darkMode: 'always',
      lightThemeId: 'preset:dune',
    });
  });

  test('drops corrupt stored card values', async () => {
    await fakeBrowser.storage.sync.set({
      cardSettings: { gradient: true, condensed: 'true', perCardColors: ['#aabbcc'], assignmentCount: '5' },
    });
    expect(await getCardSettings()).toEqual({ ...DEFAULT_CARD_SETTINGS, gradient: true });
  });
});

describe('watchSettings', () => {
  test('fires with fresh merged values on settings or card settings changes, until unsubscribed', async () => {
    const cb = vi.fn();
    const unsubscribe = watchSettings(cb);

    await updateSettings({ themingEnabled: true });
    await vi.waitFor(() => expect(cb).toHaveBeenCalledTimes(1));
    expect(cb).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, themingEnabled: true }, DEFAULT_CARD_SETTINGS);

    await updateCardSettings({ gradient: true });
    await vi.waitFor(() => expect(cb).toHaveBeenCalledTimes(2));
    expect(cb).toHaveBeenLastCalledWith(
      { ...DEFAULT_SETTINGS, themingEnabled: true },
      { ...DEFAULT_CARD_SETTINGS, gradient: true },
    );

    await fakeBrowser.storage.sync.set({ unrelated: 1 });
    await fakeBrowser.storage.local.set({ settings: {} });
    unsubscribe();
    await updateSettings({ themingEnabled: false });
    await new Promise((r) => setTimeout(r, 10));
    expect(cb).toHaveBeenCalledTimes(2);
  });
});

describe('watchSettings read failures', () => {
  test('logs and skips the callback instead of leaving an unhandled rejection', async () => {
    const cb = vi.fn();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    watchSettings(cb);
    vi.spyOn(fakeBrowser.storage.sync, 'get').mockRejectedValue(new Error('read failed'));

    await fakeBrowser.storage.sync.set({ settings: { themingEnabled: true } });
    await vi.waitFor(() => expect(error).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 10));
    expect(cb).not.toHaveBeenCalled();
  });
});
