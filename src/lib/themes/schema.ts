import { FONTS } from './fonts';

export const THEME_VERSION = 1;

export interface ThemeColors {
  bg0: string;
  bg1: string;
  bg2: string;
  text0: string;
  text1: string;
  text2: string;
  links: string;
  borders: string;
  sidebar: string;
  sidebarText: string;
}

export type SidebarStyle =
  | { kind: 'solid' }
  | { kind: 'gradient'; from: string; to: string }
  | { kind: 'image'; url: string };

export interface Theme {
  v: 1;
  id: string;
  name: string;
  dark: boolean;
  colors: ThemeColors;
  sidebarStyle: SidebarStyle;
  font: string | null;
  cardPalette: string[];
  cardImages: string[];
}

export type ValidationResult = { ok: true; theme: Theme } | { ok: false; errors: string[] };

const COLOR_KEYS: readonly (keyof ThemeColors)[] = [
  'bg0',
  'bg1',
  'bg2',
  'text0',
  'text1',
  'text2',
  'links',
  'borders',
  'sidebar',
  'sidebarText',
];

const ID_RE = /^(preset:[a-z0-9-]+|user:[0-9a-f-]{36})$/;
const HEX_RE = /^#[0-9a-fA-F]{6}$/;
const URL_MAX = 2048;
export const NAME_MAX = 40;
export const LIST_MAX = 20;
// Whitespace, C0/C1 control characters, characters that could end a CSS url("...") or
// string, and `;`, which separates declarations in the cached oc:last vars grammar.
const URL_FORBIDDEN_RE = /[\s\u0000-\u001f\u007f-\u009f"'()\\<>;]/;

export function isHexColor(s: unknown): s is string {
  return typeof s === 'string' && HEX_RE.test(s);
}

export function isSafeImageUrl(s: unknown): s is string {
  if (typeof s !== 'string' || s.length > URL_MAX) return false;
  if (!/^https:\/\//i.test(s) || URL_FORBIDDEN_RE.test(s)) return false;
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    return false;
  }
  return url.protocol === 'https:' && url.hostname !== '' && !url.username && !url.password;
}

function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

function validateList(
  value: unknown,
  path: string,
  isValid: (s: unknown) => s is string,
  errors: string[],
): string[] {
  if (!Array.isArray(value)) {
    errors.push(`${path}: expected array`);
    return [];
  }
  if (value.length > LIST_MAX) {
    errors.push(`${path}: at most ${LIST_MAX} entries`);
    return [];
  }
  const out: string[] = [];
  value.forEach((item, i) => {
    if (isValid(item)) out.push(item);
    else errors.push(`${path}.${i}: invalid value`);
  });
  return out;
}

function validateColors(value: unknown, errors: string[]): ThemeColors {
  const colors = {} as ThemeColors;
  if (!isRecord(value)) {
    errors.push('colors: expected object');
    return colors;
  }
  for (const key of COLOR_KEYS) {
    const c = value[key];
    if (isHexColor(c)) colors[key] = c;
    else errors.push(`colors.${key}: expected #rrggbb`);
  }
  return colors;
}

function validateSidebarStyle(value: unknown, errors: string[]): SidebarStyle {
  const fallback: SidebarStyle = { kind: 'solid' };
  if (!isRecord(value)) {
    errors.push('sidebarStyle: expected object');
    return fallback;
  }
  switch (value.kind) {
    case 'solid':
      return { kind: 'solid' };
    case 'gradient': {
      const { from, to } = value;
      if (!isHexColor(from)) errors.push('sidebarStyle.from: expected #rrggbb');
      if (!isHexColor(to)) errors.push('sidebarStyle.to: expected #rrggbb');
      return isHexColor(from) && isHexColor(to) ? { kind: 'gradient', from, to } : fallback;
    }
    case 'image': {
      const { url } = value;
      if (isSafeImageUrl(url)) return { kind: 'image', url };
      errors.push('sidebarStyle.url: expected safe https image URL');
      return fallback;
    }
    default:
      errors.push('sidebarStyle.kind: expected solid, gradient or image');
      return fallback;
  }
}

export function validateTheme(input: unknown): ValidationResult {
  if (!isRecord(input)) return { ok: false, errors: ['theme: expected object'] };
  if (input.v !== THEME_VERSION) return { ok: false, errors: ['unsupported-version'] };

  const errors: string[] = [];

  const id = input.id;
  if (typeof id !== 'string' || !ID_RE.test(id)) errors.push('id: invalid');

  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (name.length < 1 || name.length > NAME_MAX) errors.push(`name: expected 1-${NAME_MAX} characters`);

  const dark = input.dark;
  if (typeof dark !== 'boolean') errors.push('dark: expected boolean');

  const colors = validateColors(input.colors, errors);
  const sidebarStyle = validateSidebarStyle(input.sidebarStyle, errors);

  const font = input.font;
  const fontOk = font === null || (typeof font === 'string' && FONTS.some((f) => f.name === font));
  if (!fontOk) errors.push('font: expected null or a known font');

  const cardPalette = validateList(input.cardPalette, 'cardPalette', isHexColor, errors);
  const cardImages = validateList(input.cardImages, 'cardImages', isSafeImageUrl, errors);

  if (errors.length > 0) return { ok: false, errors };

  return {
    ok: true,
    theme: {
      v: THEME_VERSION,
      id: id as string,
      name,
      dark: dark as boolean,
      colors,
      sidebarStyle,
      font: font as string | null,
      cardPalette,
      cardImages,
    },
  };
}
