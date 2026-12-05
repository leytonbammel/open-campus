import { describe, expect, test } from 'vitest';
import { contrastRatio } from '../../../src/lib/color';
import { DEFAULT_DARK_ID, DEFAULT_LIGHT_ID, PRESETS } from '../../../src/lib/themes/presets';
import { validateTheme } from '../../../src/lib/themes/schema';

describe('PRESETS', () => {
  test('8 presets, unique ids, 4 light + 4 dark', () => {
    expect(PRESETS).toHaveLength(8);
    expect(new Set(PRESETS.map((p) => p.id)).size).toBe(8);
    expect(PRESETS.filter((p) => p.dark)).toHaveLength(4);
  });

  test('expected preset ids and names', () => {
    expect(PRESETS.map((p) => [p.id, p.name, p.dark])).toEqual([
      ['preset:paper', 'Paper', false],
      ['preset:meadow', 'Meadow', false],
      ['preset:dune', 'Dune', false],
      ['preset:harbor', 'Harbor', false],
      ['preset:midnight', 'Midnight', true],
      ['preset:graphite', 'Graphite', true],
      ['preset:pine', 'Pine', true],
      ['preset:plum', 'Plum', true],
    ]);
  });

  test('defaults reference existing light and dark presets', () => {
    expect(DEFAULT_LIGHT_ID).toBe('preset:paper');
    expect(DEFAULT_DARK_ID).toBe('preset:midnight');
    expect(PRESETS.find((p) => p.id === DEFAULT_LIGHT_ID)?.dark).toBe(false);
    expect(PRESETS.find((p) => p.id === DEFAULT_DARK_ID)?.dark).toBe(true);
  });

  test('includes one light and one dark gradient sidebar preset', () => {
    const gradients = PRESETS.filter((p) => p.sidebarStyle.kind === 'gradient');
    expect(gradients).toHaveLength(2);
    expect(gradients.filter((p) => !p.dark)).toHaveLength(1);
    expect(gradients.filter((p) => p.dark)).toHaveLength(1);
  });

  test('only Harbor and Graphite load a Google Font', () => {
    expect(PRESETS.filter((p) => p.font !== null).map((p) => [p.name, p.font])).toEqual([
      ['Harbor', 'Inter'],
      ['Graphite', 'Work Sans'],
    ]);
  });

  test('the default presets load no font, so nothing is fetched until the user picks one', () => {
    expect(PRESETS.find((p) => p.id === DEFAULT_LIGHT_ID)?.font).toBeNull();
    expect(PRESETS.find((p) => p.id === DEFAULT_DARK_ID)?.font).toBeNull();
  });

  test.each(PRESETS.map((p) => [p.name, p]))('%s is valid and readable', (_n, p) => {
    expect(validateTheme(p).ok).toBe(true);
    expect(p.cardPalette.length).toBeGreaterThanOrEqual(6);
    expect(p.cardPalette.length).toBeLessThanOrEqual(8);
    expect(p.cardImages).toEqual([]);

    for (const bg of [p.colors.bg0, p.colors.bg1, p.colors.bg2]) {
      expect(contrastRatio(p.colors.text0, bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.colors.text1, bg)).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(p.colors.links, bg)).toBeGreaterThanOrEqual(3);
    }
    expect(contrastRatio(p.colors.sidebarText, p.colors.sidebar)).toBeGreaterThanOrEqual(4.5);
    if (p.sidebarStyle.kind === 'gradient') {
      expect(contrastRatio(p.colors.sidebarText, p.sidebarStyle.from)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.colors.sidebarText, p.sidebarStyle.to)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
