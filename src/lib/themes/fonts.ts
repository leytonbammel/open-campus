export interface FontOption {
  name: string;
  fallback: 'sans-serif' | 'serif' | 'monospace' | 'cursive';
}

// Google Fonts offering weights 400, 600 and 700 (fontHref requests all three).
// Names must stay plain (letters, digits, spaces): fontHref and fontFamilyCss
// interpolate them into a URL and a CSS declaration.
export const FONTS: readonly FontOption[] = [
  { name: 'Inter', fallback: 'sans-serif' },
  { name: 'Open Sans', fallback: 'sans-serif' },
  { name: 'Roboto', fallback: 'sans-serif' },
  { name: 'Montserrat', fallback: 'sans-serif' },
  { name: 'Nunito', fallback: 'sans-serif' },
  { name: 'Poppins', fallback: 'sans-serif' },
  { name: 'Source Sans 3', fallback: 'sans-serif' },
  { name: 'Work Sans', fallback: 'sans-serif' },
  { name: 'Lora', fallback: 'serif' },
  { name: 'Playfair Display', fallback: 'serif' },
  { name: 'Source Serif 4', fallback: 'serif' },
  { name: 'Crimson Pro', fallback: 'serif' },
  { name: 'EB Garamond', fallback: 'serif' },
  { name: 'JetBrains Mono', fallback: 'monospace' },
  { name: 'Fira Code', fallback: 'monospace' },
  { name: 'IBM Plex Mono', fallback: 'monospace' },
  { name: 'Source Code Pro', fallback: 'monospace' },
  { name: 'Caveat', fallback: 'cursive' },
  { name: 'Dancing Script', fallback: 'cursive' },
  { name: 'Playpen Sans', fallback: 'cursive' },
];

export function fontHref(name: string): string {
  return `https://fonts.googleapis.com/css2?family=${name.replace(/ /g, '+')}:wght@400;600;700&display=swap`;
}

export function fontFamilyCss(name: string): string {
  const font = FONTS.find((f) => f.name === name);
  if (!font) return 'inherit';
  return `"${font.name}", ${font.fallback}`;
}

export interface SystemFontOption {
  id: 'system-sans' | 'system-serif' | 'system-mono';
  css: string;
}

export const SYSTEM_FONTS: readonly SystemFontOption[] = [
  {
    id: 'system-sans',
    css: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  },
  {
    id: 'system-serif',
    css: 'ui-serif, Georgia, Cambria, "Times New Roman", Times, serif',
  },
  {
    id: 'system-mono',
    css: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  },
];

export function isValidWidgetFont(value: unknown): value is string | null {
  if (value === null) return true;
  if (typeof value !== 'string') return false;
  return SYSTEM_FONTS.some((f) => f.id === value) || FONTS.some((f) => f.name === value);
}

export function resolveWidgetFont(font: string | null): {
  familyCss: string;
  googleFontHref: string | null;
} {
  if (font === null) {
    return { familyCss: 'var(--oc-font, inherit)', googleFontHref: null };
  }
  const sys = SYSTEM_FONTS.find((f) => f.id === font);
  if (sys) {
    return { familyCss: sys.css, googleFontHref: null };
  }
  if (FONTS.some((f) => f.name === font)) {
    return { familyCss: fontFamilyCss(font), googleFontHref: fontHref(font) };
  }
  return { familyCss: 'var(--oc-font, inherit)', googleFontHref: null };
}
