import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { contrastRatio } from '../../../src/lib/color';
import { CSS_VARS, themeToVars, varsToCss } from '../../../src/lib/themes/css-vars';
import { PRESETS } from '../../../src/lib/themes/presets';

const sample = PRESETS[0]!;

describe('contrastRatio', () => {
  test('contrast', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 1);
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 1);
  });

  test('is symmetric and handles uppercase hex', () => {
    expect(contrastRatio('#FFFFFF', '#000000')).toBeCloseTo(21, 1);
    expect(contrastRatio('#1a2b3c', '#f0e0d0')).toBeCloseTo(
      contrastRatio('#F0E0D0', '#1A2B3C'),
      5,
    );
  });

  test('identical colors have contrast ratio 1', () => {
    expect(contrastRatio('#345678', '#345678')).toBeCloseTo(1, 5);
  });
});

describe('themeToVars', () => {
  test('maps all color fields and solid sidebar', () => {
    const base = {
      ...sample,
      sidebarStyle: { kind: 'solid' as const },
      font: null,
    };
    const v = themeToVars(base);
    expect(Object.keys(v)).toEqual([...CSS_VARS]);
    expect(v['--oc-bg-0']).toBe(base.colors.bg0);
    expect(v['--oc-bg-1']).toBe(base.colors.bg1);
    expect(v['--oc-bg-2']).toBe(base.colors.bg2);
    expect(v['--oc-text-0']).toBe(base.colors.text0);
    expect(v['--oc-text-1']).toBe(base.colors.text1);
    expect(v['--oc-text-2']).toBe(base.colors.text2);
    expect(v['--oc-link']).toBe(base.colors.links);
    expect(v['--oc-border']).toBe(base.colors.borders);
    expect(v['--oc-sidebar-bg']).toBe(base.colors.sidebar);
    expect(v['--oc-sidebar-text']).toBe(base.colors.sidebarText);
    expect(v['--oc-font']).toBe('inherit');
  });

  test('vars for gradient sidebar', () => {
    const v = themeToVars({
      ...sample,
      sidebarStyle: { kind: 'gradient', from: '#112233', to: '#445566' },
    });
    expect(v['--oc-sidebar-bg']).toBe('linear-gradient(#112233, #445566)');
  });

  test('vars for image sidebar', () => {
    const v = themeToVars({
      ...sample,
      sidebarStyle: { kind: 'image', url: 'https://i.example/a.png' },
    });
    expect(v['--oc-sidebar-bg']).toBe('center / cover no-repeat url("https://i.example/a.png")');
  });

  test('vars for known font and unknown font', () => {
    const known = themeToVars({ ...sample, font: 'Inter' });
    expect(known['--oc-font']).toBe('"Inter", sans-serif');
    const unknown = themeToVars({ ...sample, font: 'x"; } *{' });
    expect(unknown['--oc-font']).toBe('inherit');
  });
});

describe('--oc-sidebar-color', () => {
  test.each([
    ['solid', { kind: 'solid' as const }],
    ['gradient', { kind: 'gradient' as const, from: '#112233', to: '#445566' }],
    ['image', { kind: 'image' as const, url: 'https://i.example/a.png' }],
  ])('is the plain sidebar color for a %s sidebar', (_label, sidebarStyle) => {
    const v = themeToVars({ ...sample, sidebarStyle });
    expect(v['--oc-sidebar-color']).toBe(sample.colors.sidebar);
  });

  test('Canvas nav brand variable gets the solid color, not the gradient/image value', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/content/styles/global-nav.css'), 'utf8');
    const decl = /--ic-brand-global-nav-bgd:\s*([^;]+);/.exec(css)?.[1]?.trim();
    expect(decl).toBe('var(--oc-sidebar-color)');
  });
});

describe('varsToCss', () => {
  test('varsToCss', () => {
    const css = varsToCss(themeToVars(sample));
    expect(css).toMatch(/^:root\{--oc-bg-0:#[0-9a-f]{6};/i);
    expect(css.endsWith('}')).toBe(true);
  });

  test('emits vars in CSS_VARS order with no extra whitespace', () => {
    const vars = themeToVars({
      ...sample,
      sidebarStyle: { kind: 'solid' },
      font: null,
    });
    const css = varsToCss(vars);
    const expected = `:root{${CSS_VARS.map((k) => `${k}:${vars[k]}`).join(';')}}`;
    expect(css).toBe(expected);
  });
});
