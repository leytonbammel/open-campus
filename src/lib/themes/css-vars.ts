import { fontFamilyCss } from './fonts';
import type { SidebarStyle, Theme } from './schema';

export const CSS_VARS = [
  '--oc-bg-0',
  '--oc-bg-1',
  '--oc-bg-2',
  '--oc-text-0',
  '--oc-text-1',
  '--oc-text-2',
  '--oc-link',
  '--oc-border',
  '--oc-sidebar-bg',
  '--oc-sidebar-color',
  '--oc-sidebar-text',
  '--oc-font',
] as const;

export type CssVarName = (typeof CSS_VARS)[number];

function sidebarBgCss(style: SidebarStyle, solidColor: string): string {
  switch (style.kind) {
    case 'solid':
      return solidColor;
    case 'gradient':
      return `linear-gradient(${style.from}, ${style.to})`;
    case 'image':
      return `center / cover no-repeat url("${style.url}")`;
  }
}

export function themeToVars(theme: Theme): Record<CssVarName, string> {
  const { colors, sidebarStyle, font } = theme;
  return {
    '--oc-bg-0': colors.bg0,
    '--oc-bg-1': colors.bg1,
    '--oc-bg-2': colors.bg2,
    '--oc-text-0': colors.text0,
    '--oc-text-1': colors.text1,
    '--oc-text-2': colors.text2,
    '--oc-link': colors.links,
    '--oc-border': colors.borders,
    '--oc-sidebar-bg': sidebarBgCss(sidebarStyle, colors.sidebar),
    // Always a plain color: Canvas uses its nav brand variable where gradients and url() are invalid.
    '--oc-sidebar-color': colors.sidebar,
    '--oc-sidebar-text': colors.sidebarText,
    '--oc-font': font ? fontFamilyCss(font) : 'inherit',
  };
}

export function varsToCss(vars: Record<CssVarName, string>): string {
  const body = CSS_VARS.map((name) => `${name}:${vars[name]}`).join(';');
  return `:root{${body}}`;
}
