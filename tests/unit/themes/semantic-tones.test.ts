import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { contrastRatio } from '../../../src/lib/color';
import { CARD_EXTRAS_CSS } from '../../../src/content/cards/card-extras';
import { PRESETS } from '../../../src/lib/themes/presets';

/**
 * Semantic tones (card titles, overdue labels, InstUI status pills, success text) are
 * color-mix()es of a status color with --oc-text-0. These tests recompute each mix the way
 * the browser does (`in srgb` interpolates the gamma-encoded channels) and check 4.5:1
 * against the surfaces the text actually sits on.
 */

const styles = (name: string) =>
  readFileSync(resolve(process.cwd(), 'src/content/styles', name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

function channels(hex: string): number[] {
  return [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
}

function mixSrgb(color: string, other: string, colorWeight: number): string {
  const a = channels(color);
  const b = channels(other);
  return `#${a
    .map((v, i) => Math.round(v * colorWeight + b[i]! * (1 - colorWeight)).toString(16).padStart(2, '0'))
    .join('')}`;
}

/** Reads the color weight of `color-mix(in srgb, <first> N%, var(--oc-text-0))` from a declaration. */
function mixWeight(css: string, declaration: RegExp): number {
  const decl = declaration.exec(css)?.[0];
  expect(decl, `declaration ${declaration} not found`).toBeTruthy();
  const pct = /color-mix\(in srgb, [^,]+ (\d+)%, var\(--oc-text-0\)\)/.exec(decl!)?.[1];
  expect(pct, `color-mix toward --oc-text-0 in ${decl}`).toBeTruthy();
  return Number(pct) / 100;
}

const DARK = PRESETS.filter((p) => p.dark);

// InstUI status colors Canvas uses on pills and status text: danger (missing), info (late),
// success (two shades), warning (two shades).
const STATUS_COLORS = ['#e0061f', '#2b7abc', '#027634', '#03893d', '#fc5e13', '#cf4a00'];

describe('card titles with the theme palette', () => {
  test.each(PRESETS.map((p) => [p.name, p] as const))('%s palette titles reach 4.5 on bg-1', (_n, p) => {
    const weight = mixWeight(
      styles('cards.css'),
      /html\.oc-themed \.oc-card-colored \.ic-DashboardCard__header-title span \{[^}]*\}/,
    );
    for (const color of p.cardPalette) {
      const title = mixSrgb(color, p.colors.text0, weight);
      expect(contrastRatio(title, p.colors.bg1), `${color} -> ${title}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('dark-preset semantic tones', () => {
  const base = styles('base.css');
  const darkBlock = /html\.oc-themed\.oc-dark \{[^}]*--oc-overdue-color[^}]*\}/.exec(base)?.[0] ?? '';

  test('overdue label in card extras reads the theme-aware variable', () => {
    expect(CARD_EXTRAS_CSS).toMatch(/\.assignment-due\.overdue \{[^}]*color: var\(--oc-overdue-color, #c62828\)/);
  });

  test.each(DARK.map((p) => [p.name, p] as const))('%s overdue label reaches 4.5 on the card (bg-1)', (_n, p) => {
    const weight = mixWeight(darkBlock, /--oc-overdue-color: color-mix\(in srgb, #c62828 \d+%, var\(--oc-text-0\)\)/);
    const tone = mixSrgb('#c62828', p.colors.text0, weight);
    expect(contrastRatio(tone, p.colors.bg1)).toBeGreaterThanOrEqual(4.5);
  });

  test.each(DARK.map((p) => [p.name, p] as const))('%s success tone reaches 4.5 on every surface', (_n, p) => {
    const weight = mixWeight(darkBlock, /--oc-success-color: color-mix\(in srgb, #03893d \d+%, var\(--oc-text-0\)\)/);
    const tone = mixSrgb('#03893d', p.colors.text0, weight);
    for (const bg of [p.colors.bg0, p.colors.bg1, p.colors.bg2]) {
      expect(contrastRatio(tone, bg)).toBeGreaterThanOrEqual(4.5);
    }
  });

  test.each(DARK.map((p) => [p.name, p] as const))(
    '%s status pill and status text tones reach 4.5 on every surface',
    (_n, p) => {
      const weight = mixWeight(
        base,
        /html\.oc-themed\.oc-dark \[class\*="pill__text"\][^{]*\{[^}]*\}/,
      );
      for (const status of STATUS_COLORS) {
        const tone = mixSrgb(status, p.colors.text0, weight);
        for (const bg of [p.colors.bg0, p.colors.bg1, p.colors.bg2]) {
          expect(contrastRatio(tone, bg), `${status} -> ${tone} on ${bg}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    },
  );
});
