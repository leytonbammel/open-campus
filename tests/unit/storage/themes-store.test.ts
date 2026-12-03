import { beforeEach, describe, expect, test } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { getSettings, updateSettings } from '../../../src/lib/storage/settings';
import { refreshThemeCache } from '../../../src/lib/storage/theme-cache-store';
import {
  applyTheme,
  deleteTheme,
  duplicateTheme,
  getTheme,
  listThemes,
  saveTheme,
} from '../../../src/lib/storage/themes-store';
import { DEFAULT_DARK_ID, DEFAULT_LIGHT_ID, PRESETS } from '../../../src/lib/themes/presets';
import type { Theme } from '../../../src/lib/themes/schema';

const USER_A = 'user:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_B = 'user:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function userTheme(id: string, name: string): Theme {
  return { ...PRESETS[0]!, id, name };
}

beforeEach(() => {
  fakeBrowser.reset();
});

describe('themes store', () => {
  test('presets are read-only', async () => {
    await expect(saveTheme(PRESETS[0]!)).rejects.toThrow();
    await expect(deleteTheme(PRESETS[0]!.id)).rejects.toThrow();
  });

  test('duplicate + list order', async () => {
    const copy = await duplicateTheme('preset:paper');
    expect(copy.name).toBe('Paper copy');
    expect((await listThemes()).map((t) => t.id)).toEqual([...PRESETS.map((p) => p.id), copy.id]);
  });

  test('saved themes are listed after presets, sorted by name', async () => {
    await saveTheme(userTheme(USER_A, 'zebra'));
    await saveTheme(userTheme(USER_B, 'Apple'));
    const names = (await listThemes()).map((t) => t.name);
    expect(names).toEqual([...PRESETS.map((p) => p.name), 'Apple', 'zebra']);
  });

  test('saveTheme validates, returns the stored theme, and overwrites an existing id', async () => {
    await expect(saveTheme({ ...userTheme(USER_A, 'Bad'), colors: { ...PRESETS[0]!.colors, bg0: 'red' } })).rejects.toThrow();
    expect(await saveTheme(userTheme(USER_A, '  Mine  '))).toMatchObject({ id: USER_A, name: 'Mine' });
    await saveTheme(userTheme(USER_A, 'Renamed'));
    expect((await getTheme(USER_A))?.name).toBe('Renamed');
    expect((await listThemes()).filter((t) => t.id === USER_A)).toHaveLength(1);
  });

  test('getTheme returns presets, saved themes, or null', async () => {
    expect(await getTheme('preset:pine')).toEqual(PRESETS.find((p) => p.id === 'preset:pine'));
    expect(await getTheme(USER_A)).toBeNull();
  });

  test('invalid saved entries are skipped on read but kept in storage', async () => {
    const corrupt = { ...userTheme(USER_B, 'Corrupt'), colors: 'nope' };
    await fakeBrowser.storage.local.set({ savedThemes: { [USER_B]: corrupt } });
    await saveTheme(userTheme(USER_A, 'Good'));

    expect(await getTheme(USER_B)).toBeNull();
    expect((await listThemes()).map((t) => t.id)).toEqual([...PRESETS.map((p) => p.id), USER_A]);
    const { savedThemes } = await fakeBrowser.storage.local.get('savedThemes');
    expect((savedThemes as Record<string, unknown>)[USER_B]).toEqual(corrupt);
  });

  test('returned themes are copies: mutating them does not affect later reads', async () => {
    const paper = await getTheme('preset:paper');
    paper!.name = 'Hacked';
    paper!.colors.bg0 = '#000000';
    paper!.cardPalette.push('#000000');
    const listed = await listThemes();
    listed[0]!.colors.text0 = '#000000';

    expect(await getTheme('preset:paper')).toEqual(PRESETS[0]);
    expect(PRESETS[0]!.name).toBe('Paper');
    expect((await listThemes())[0]).toEqual(PRESETS[0]);

    await saveTheme(userTheme(USER_A, 'Mine'));
    const mine = await getTheme(USER_A);
    mine!.colors.bg0 = '#000000';
    expect((await getTheme(USER_A))!.colors.bg0).toBe(PRESETS[0]!.colors.bg0);
  });

  test('concurrent save and delete both take effect', async () => {
    await saveTheme(userTheme(USER_B, 'B'));
    await Promise.all([saveTheme(userTheme(USER_A, 'A')), deleteTheme(USER_B)]);
    expect(await getTheme(USER_A)).not.toBeNull();
    expect(await getTheme(USER_B)).toBeNull();
  });

  test('concurrent delete (with settings reset) and save both take effect', async () => {
    await saveTheme(userTheme(USER_B, 'B'));
    await updateSettings({ darkThemeId: USER_B });
    await Promise.all([deleteTheme(USER_B), saveTheme(userTheme(USER_A, 'A'))]);
    expect(await getTheme(USER_A)).not.toBeNull();
    expect(await getTheme(USER_B)).toBeNull();
    expect((await getSettings()).darkThemeId).toBe(DEFAULT_DARK_ID);
  });

  test('concurrent duplicates get distinct names', async () => {
    const [a, b] = await Promise.all([duplicateTheme('preset:paper'), duplicateTheme('preset:paper')]);
    expect([a.name, b.name].sort()).toEqual(['Paper copy', 'Paper copy 2']);
    expect(await listThemes()).toHaveLength(PRESETS.length + 2);
  });

  test('concurrent applyTheme and updateSettings both land', async () => {
    await updateSettings({ darkMode: 'never' });
    await Promise.all([applyTheme('preset:dune', new Date(), false), updateSettings({ darkThemeId: 'preset:pine' })]);
    expect(await getSettings()).toMatchObject({
      lightThemeId: 'preset:dune',
      darkThemeId: 'preset:pine',
      themingEnabled: true,
    });
  });

  test('a saved entry whose id does not match its key is skipped', async () => {
    await fakeBrowser.storage.local.set({ savedThemes: { [USER_A]: userTheme(USER_B, 'Mismatch') } });
    expect(await getTheme(USER_A)).toBeNull();
    expect(await getTheme(USER_B)).toBeNull();
    expect(await listThemes()).toHaveLength(PRESETS.length);
  });

  test('deleting the active theme falls back to default', async () => {
    const copy = await duplicateTheme('preset:midnight');
    await updateSettings({ darkThemeId: copy.id, themingEnabled: true });
    await deleteTheme(copy.id);
    expect((await getSettings()).darkThemeId).toBe(DEFAULT_DARK_ID);
    expect((await refreshThemeCache()).dark.id).toBe(DEFAULT_DARK_ID);
  });

  test('deleting a theme used in both slots resets both and removes only that theme', async () => {
    await saveTheme(userTheme(USER_A, 'A'));
    await saveTheme(userTheme(USER_B, 'B'));
    await updateSettings({ lightThemeId: USER_A, darkThemeId: USER_A, themingEnabled: true });
    await deleteTheme(USER_A);
    expect(await getSettings()).toMatchObject({
      lightThemeId: DEFAULT_LIGHT_ID,
      darkThemeId: DEFAULT_DARK_ID,
      themingEnabled: true,
    });
    expect(await getTheme(USER_A)).toBeNull();
    expect(await getTheme(USER_B)).not.toBeNull();
  });

  test('deleting an unknown id is a no-op', async () => {
    await saveTheme(userTheme(USER_A, 'A'));
    await expect(deleteTheme(USER_B)).resolves.toBeUndefined();
    expect(await getTheme(USER_A)).not.toBeNull();
  });

  test('duplicate names are deduped case-insensitively', async () => {
    const first = await duplicateTheme('preset:paper');
    await saveTheme(userTheme(USER_A, 'PAPER COPY 2'));
    const third = await duplicateTheme('preset:paper');
    expect(first.name).toBe('Paper copy');
    expect(third.name).toBe('Paper copy 3');
    expect(third.id).toMatch(/^user:[0-9a-f-]{36}$/);
    expect(third.id).not.toBe(first.id);
    expect({ ...third, id: '', name: '' }).toEqual({ ...PRESETS[0]!, id: '', name: '' });
  });

  test('duplicate names are capped at 40 characters by truncating the base', async () => {
    const long = 'x'.repeat(40);
    await saveTheme(userTheme(USER_A, long));
    const a = await duplicateTheme(USER_A);
    const b = await duplicateTheme(USER_A);
    expect(a.name).toBe('x'.repeat(35) + ' copy');
    expect(b.name).toBe('x'.repeat(33) + ' copy 2');
  });

  test('duplicating an unknown theme throws', async () => {
    await expect(duplicateTheme(USER_A)).rejects.toThrow();
  });

  test('applyTheme fills the active slot', async () => {
    await updateSettings({ darkMode: 'never' });
    await applyTheme('preset:meadow', new Date(), false);
    expect(await getSettings()).toMatchObject({ lightThemeId: 'preset:meadow', themingEnabled: true });
  });

  test('applyTheme fills the dark slot when dark is active', async () => {
    await updateSettings({ darkMode: 'schedule', darkSchedule: { start: '20:00', end: '07:00' } });
    await applyTheme('preset:plum', new Date(2026, 11, 3, 22, 0), false);
    expect(await getSettings()).toMatchObject({
      lightThemeId: DEFAULT_LIGHT_ID,
      darkThemeId: 'preset:plum',
      themingEnabled: true,
    });
  });

  test('applyTheme throws for an unknown id and changes nothing', async () => {
    await expect(applyTheme(USER_A, new Date(), false)).rejects.toThrow();
    expect((await getSettings()).themingEnabled).toBe(false);
  });
});
