import { describe, expect, test } from 'vitest';
import {
  isHexColor,
  isSafeImageUrl,
  validateTheme,
  type Theme,
} from '../../../src/lib/themes/schema';
import { FONTS, fontFamilyCss, fontHref } from '../../../src/lib/themes/fonts';

function validTheme(): Theme {
  return {
    v: 1,
    id: 'user:0f8fad5b-d9cb-469f-a165-70867728950e',
    name: 'Midnight',
    dark: true,
    colors: {
      bg0: '#101418',
      bg1: '#161b22',
      bg2: '#1f2630',
      text0: '#f0f3f6',
      text1: '#c9d1d9',
      text2: '#8b949e',
      links: '#58a6ff',
      borders: '#30363d',
      sidebar: '#0d1117',
      sidebarText: '#e6edf3',
    },
    sidebarStyle: { kind: 'solid' },
    font: 'Inter',
    cardPalette: ['#ff6b6b', '#4ecdc4'],
    cardImages: ['https://images.example.com/a.png'],
  };
}

describe('validateTheme', () => {
  test('accepts a valid theme', () => expect(validateTheme(validTheme()).ok).toBe(true));

  test('returns an equal theme with the name trimmed', () => {
    const r = validateTheme({ ...validTheme(), name: '  Midnight  ' });
    expect(r.ok && r.theme).toEqual(validTheme());
  });

  test('returns a new object, not the input', () => {
    const input = validTheme();
    const r = validateTheme(input);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.theme).not.toBe(input);
      expect(r.theme.colors).not.toBe(input.colors);
      expect(r.theme.cardPalette).not.toBe(input.cardPalette);
    }
  });

  test.each([
    ['preset id', { id: 'preset:ocean-blue' }],
    ['null font', { font: null }],
    ['gradient sidebar', { sidebarStyle: { kind: 'gradient', from: '#000000', to: '#FFFFFF' } }],
    ['image sidebar', { sidebarStyle: { kind: 'image', url: 'https://x.example/a.png?w=1&h=2' } }],
    ['empty lists', { cardPalette: [], cardImages: [] }],
    ['40-char name', { name: 'a'.repeat(40) }],
  ])('accepts %s', (_label, patch) => {
    expect(validateTheme({ ...validTheme(), ...patch }).ok).toBe(true);
  });

  test.each([
    ['colors.bg0', { colors: { ...validTheme().colors, bg0: 'red;}body{display:none' } }],
    ['colors.sidebarText', { colors: { ...validTheme().colors, sidebarText: undefined } }],
    ['colors', { colors: 'nope' }],
    ['sidebarStyle.url', { sidebarStyle: { kind: 'image', url: 'javascript:alert(1)' } }],
    ['sidebarStyle.url', { sidebarStyle: { kind: 'image', url: 'https://x/a.png")' } }],
    ['sidebarStyle.from', { sidebarStyle: { kind: 'gradient', from: 'red', to: '#000000' } }],
    ['sidebarStyle.to', { sidebarStyle: { kind: 'gradient', from: '#000000' } }],
    ['sidebarStyle.kind', { sidebarStyle: { kind: 'video' } }],
    ['sidebarStyle', { sidebarStyle: null }],
    ['cardImages.0', { cardImages: ['http://insecure/a.png'] }],
    ['cardImages', { cardImages: Array(21).fill('https://x.example/a.png') }],
    ['cardPalette.1', { cardPalette: ['#000000', '#00000'] }],
    ['cardPalette', { cardPalette: Array(21).fill('#000000') }],
    ['cardPalette', { cardPalette: '#000000' }],
    ['font', { font: 'Comic Sans; } *{' }],
    ['font', { font: undefined }],
    ['name', { name: '   ' }],
    ['name', { name: 'a'.repeat(41) }],
    ['name', { name: 42 }],
    ['id', { id: 'user:not-a-uuid' }],
    ['id', { id: 'preset:Bad_Name' }],
    ['dark', { dark: 'yes' }],
  ])('rejects bad %s', (path, patch) => {
    const r = validateTheme({ ...validTheme(), ...patch });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join(' ')).toContain(path);
  });

  test('reports every bad field', () => {
    const r = validateTheme({ ...validTheme(), name: '', dark: 1, font: 'Nope' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toHaveLength(3);
  });

  test('unsupported version', () => {
    const r = validateTheme({ ...validTheme(), v: 99 });
    expect(r.ok === false && r.errors).toEqual(['unsupported-version']);
  });

  test('missing version is unsupported', () => {
    const { v: _v, ...rest } = validTheme();
    const r = validateTheme({ ...rest, name: '' });
    expect(r.ok === false && r.errors).toEqual(['unsupported-version']);
  });

  test.each([null, undefined, 'theme', 1, []])('rejects non-object %j', (input) => {
    expect(validateTheme(input)).toEqual({ ok: false, errors: ['theme: expected object'] });
  });

  test('drops unknown keys', () => {
    const r = validateTheme({ ...validTheme(), evil: 'x' });
    expect(r.ok && 'evil' in r.theme).toBe(false);
  });

  test('drops unknown nested keys', () => {
    const r = validateTheme({
      ...validTheme(),
      colors: { ...validTheme().colors, extra: '#000000' },
      sidebarStyle: { kind: 'solid', url: 'https://x.example/a.png' },
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect('extra' in r.theme.colors).toBe(false);
      expect(r.theme.sidebarStyle).toEqual({ kind: 'solid' });
    }
  });
});

describe('isHexColor', () => {
  test.each(['#000000', '#abcdef', '#ABCDEF', '#a1B2c3'])('accepts %s', (s) =>
    expect(isHexColor(s)).toBe(true),
  );
  test.each(['000000', '#fff', '#0000000', '#gggggg', '#000000 ', 'red', '', null, 0x000000])(
    'rejects %j',
    (s) => expect(isHexColor(s)).toBe(false),
  );
});

describe('isSafeImageUrl', () => {
  test.each(['https://x.example/a.png', 'https://cdn.example.com/p/a.jpg?x=1&y=2#frag'])(
    'accepts %s',
    (s) => expect(isSafeImageUrl(s)).toBe(true),
  );
  test.each([
    'http://x.example/a.png',
    'javascript:alert(1)',
    'data:image/png;base64,AAAA',
    'HTTPS://x.example/a.png"',
    'https://x.example/a.png")',
    "https://x.example/a'.png",
    'https://x.example/a(.png',
    'https://x.example/a).png',
    'https://x.example/a\\.png',
    'https://x.example/<a>.png',
    'https://x.example/a b.png',
    'https://x.example/a\n.png',
    'https://x.example/a\t.png',
    'https://x.example/a\u0000.png',
    'https://x.example/a\u007f.png',
    'https://x.example/a .png',
    'https://x.example/a;b.png',
    'https://x.example/a.png?x=1;y=2',
    'https://user:pw@x.example/a.png',
    'https://user@x.example/a.png',
    'https://',
    'https:',
    '',
    'https://x.example/' + 'a'.repeat(2048),
    null,
    42,
  ])('rejects %j', (s) => expect(isSafeImageUrl(s)).toBe(false));

  test('accepts exactly 2048 chars', () => {
    const base = 'https://x.example/';
    expect(isSafeImageUrl(base + 'a'.repeat(2048 - base.length))).toBe(true);
  });
});

describe('fonts', () => {
  test('fontHref', () =>
    expect(fontHref('Open Sans')).toBe(
      'https://fonts.googleapis.com/css2?family=Open+Sans:wght@400;600;700&display=swap',
    ));
  test('fonts list size', () => expect(FONTS.length).toBeGreaterThanOrEqual(15));
  test('every font name is plain and injection-safe', () => {
    for (const f of FONTS) expect(f.name).toMatch(/^[A-Za-z0-9 ]+$/);
  });
  test('font names are unique', () =>
    expect(new Set(FONTS.map((f) => f.name)).size).toBe(FONTS.length));
  test('covers every fallback family', () =>
    expect(new Set(FONTS.map((f) => f.fallback))).toEqual(
      new Set(['sans-serif', 'serif', 'monospace', 'cursive']),
    ));
  test('fontFamilyCss quotes the name and adds the fallback', () => {
    const mono = FONTS.find((f) => f.fallback === 'monospace')!;
    expect(fontFamilyCss(mono.name)).toBe(`"${mono.name}", monospace`);
  });
  test('fontFamilyCss returns inherit for unknown or unsafe font names', () => {
    expect(fontFamilyCss('x"; } *{')).toBe('inherit');
    expect(fontFamilyCss('Unknown Font')).toBe('inherit');
  });
});
