import { describe, expect, test } from 'vitest';
import { DEFAULT_SETTINGS } from '../../../src/lib/storage/settings';
import { themeToVars, varsToCss } from '../../../src/lib/themes/css-vars';
import { fontHref } from '../../../src/lib/themes/fonts';
import { DEFAULT_DARK_ID, DEFAULT_LIGHT_ID, PRESETS } from '../../../src/lib/themes/presets';
import { buildThemeCache, resolveTheme } from '../../../src/lib/themes/theme-cache';

describe('DEFAULT_SETTINGS', () => {
  test('uses default preset IDs and expected defaults', () => {
    expect(DEFAULT_SETTINGS).toEqual({
      themingEnabled: false,
      lightThemeId: DEFAULT_LIGHT_ID,
      darkThemeId: DEFAULT_DARK_ID,
      darkMode: 'device',
      darkSchedule: { start: '20:00', end: '07:00' },
    });
  });
});

describe('resolveTheme', () => {
  test('precomputes varsCss, fontHref, and copies arrays without sharing references', () => {
    const input = {
      ...PRESETS[0]!,
      font: 'Source Serif 4',
      cardPalette: ['#112233', '#445566'],
      cardImages: ['https://example.com/a.png'],
    };
    const resolved = resolveTheme(input);

    expect(resolved.id).toBe(input.id);
    expect(resolved.dark).toBe(input.dark);
    expect(resolved.varsCss).toBe(varsToCss(themeToVars(input)));
    expect(resolved.fontHref).toBe(fontHref(input.font!));
    expect(resolved.cardPalette).toEqual(input.cardPalette);
    expect(resolved.cardImages).toEqual(input.cardImages);
    expect(resolved.cardPalette).not.toBe(input.cardPalette);
    expect(resolved.cardImages).not.toBe(input.cardImages);

    input.cardPalette.push('#778899');
    input.cardImages.push('https://example.com/b.png');
    expect(resolved.cardPalette).toEqual(['#112233', '#445566']);
    expect(resolved.cardImages).toEqual(['https://example.com/a.png']);
  });

  test('sets fontHref to null when theme font is null', () => {
    const noFont = { ...PRESETS[4]!, font: null };
    const resolved = resolveTheme(noFont);
    expect(resolved.fontHref).toBeNull();
  });
});

describe('buildThemeCache', () => {
  test('builds cache from settings and light/dark themes', () => {
    const light = PRESETS[0]!;
    const dark = PRESETS[4]!;
    const settings = { ...DEFAULT_SETTINGS, themingEnabled: true };
    const c = buildThemeCache(settings, light, dark);

    expect(c.enabled).toBe(true);
    expect(c.mode).toBe(settings.darkMode);
    expect(c.schedule).toEqual(settings.darkSchedule);
    expect(c.schedule).not.toBe(settings.darkSchedule);
    expect(c.light.id).toBe(light.id);
    expect(c.dark.id).toBe(dark.id);
    expect(c.light.varsCss).toBe(varsToCss(themeToVars(light)));
    expect(c.dark.varsCss).toBe(varsToCss(themeToVars(dark)));
    expect(c.light.fontHref).toBe(light.font ? fontHref(light.font) : null);
    expect(c.dark.fontHref).toBe(dark.font ? fontHref(dark.font) : null);
  });
});
