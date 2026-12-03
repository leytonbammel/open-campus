import type { Settings } from '../storage/settings';
import { themeToVars, varsToCss } from './css-vars';
import type { DarkMode, Schedule } from './dark-mode';
import { fontHref } from './fonts';
import type { Theme } from './schema';

export interface ResolvedTheme {
  id: string;
  dark: boolean;
  varsCss: string;
  fontHref: string | null;
  cardPalette: string[];
  cardImages: string[];
}

export interface ThemeCache {
  enabled: boolean;
  mode: DarkMode;
  schedule: Schedule;
  light: ResolvedTheme;
  dark: ResolvedTheme;
}

export function resolveTheme(theme: Theme): ResolvedTheme {
  return {
    id: theme.id,
    dark: theme.dark,
    varsCss: varsToCss(themeToVars(theme)),
    fontHref: theme.font ? fontHref(theme.font) : null,
    cardPalette: [...theme.cardPalette],
    cardImages: [...theme.cardImages],
  };
}

export function buildThemeCache(settings: Settings, light: Theme, dark: Theme): ThemeCache {
  return {
    enabled: settings.themingEnabled,
    mode: settings.darkMode,
    schedule: { ...settings.darkSchedule },
    light: resolveTheme(light),
    dark: resolveTheme(dark),
  };
}
