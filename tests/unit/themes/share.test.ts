import { describe, expect, test } from 'vitest';
import { PRESETS } from '../../../src/lib/themes/presets';
import { exportThemeCode, exportThemeJson, importTheme } from '../../../src/lib/themes/share';

const paper = PRESETS[0]!;
const midnight = PRESETS[4]!;
const graphite = PRESETS[5]!;

describe('theme export and import', () => {
  test('code round trip keeps content, new id', () => {
    const code = exportThemeCode(midnight);
    expect(code.startsWith('oc1:')).toBe(true);
    expect(code.slice(4)).toMatch(/^[A-Za-z0-9_-]+$/);

    const r = importTheme(code, []);
    expect(r.ok && { ...r.theme, id: 'x' }).toEqual({ ...midnight, id: 'x' });
    expect(r.ok && r.theme.id).toMatch(/^user:/);
    expect(r.ok && r.theme.id).not.toBe(midnight.id);
  });

  test('code round trip preserves unicode and tolerates surrounding whitespace', () => {
    const unicodeTheme = { ...graphite, name: 'Café 夜空' };
    const code = exportThemeCode(unicodeTheme);
    const r = importTheme(`  \n${code}\n  `, []);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.theme.name).toBe('Café 夜空');
      expect({ ...r.theme, id: 'x' }).toEqual({ ...unicodeTheme, id: 'x' });
    }
  });

  test('json round trip', () => {
    const json = exportThemeJson(paper);
    expect(json).toBe(JSON.stringify(paper, null, 2));

    const r = importTheme(json, []);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect({ ...r.theme, id: 'x' }).toEqual({ ...paper, id: 'x' });
      expect(r.theme.id).toMatch(/^user:/);
    }
  });

  test('replaces malformed or missing id before validation', () => {
    const raw = { ...paper, id: 'not-a-valid-id!' };
    const r = importTheme(JSON.stringify(raw), []);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.theme.id).toMatch(/^user:/);
    }
  });

  test('name clash', () => {
    const r = importTheme(exportThemeJson(paper), ['paper', 'Paper (2)']);
    expect(r.ok && r.theme.name).toBe('Paper (3)');
  });

  test('name clash keeps final name within 40 characters by truncating base', () => {
    const longName = 'A'.repeat(40);
    const theme = { ...paper, name: longName };
    const r = importTheme(exportThemeJson(theme), [longName]);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.theme.name.length).toBeLessThanOrEqual(40);
      expect(r.theme.name).toBe(`${'A'.repeat(36)} (2)`);
    }
  });

  test('too large', () => {
    expect(importTheme('x'.repeat(20001), [])).toEqual({ ok: false, error: 'too-large' });
  });

  test('garbage', () => {
    expect(importTheme('oc1:!!!', [])).toMatchObject({ ok: false, error: 'unreadable' });
    expect(importTheme('not json at all', [])).toMatchObject({ ok: false, error: 'unreadable' });
    expect(importTheme('', [])).toMatchObject({ ok: false, error: 'unreadable' });
  });

  test('injection refused', () => {
    const bad = { ...paper, colors: { ...paper.colors, bg0: '#000;}*{display:none' } };
    const r = importTheme(JSON.stringify(bad), []);
    expect(r).toMatchObject({ ok: false, error: 'invalid' });
    if (!r.ok) {
      expect(r.details?.length).toBeGreaterThan(0);
    }
  });

  test('future version', () => {
    expect(importTheme(JSON.stringify({ ...paper, v: 2 }), [])).toEqual({
      ok: false,
      error: 'unsupported-version',
    });
  });

  test('unsupported code prefix', () => {
    expect(importTheme('oc2:e30', [])).toEqual({
      ok: false,
      error: 'unsupported-version',
    });
  });
});
