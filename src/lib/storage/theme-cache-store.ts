import { browser } from 'wxt/browser';
import { DEFAULT_DARK_ID, DEFAULT_LIGHT_ID, PRESETS } from '../themes/presets';
import type { Theme } from '../themes/schema';
import { buildThemeCache, type ThemeCache } from '../themes/theme-cache';
import { getSettings } from './settings';
import { getTheme } from './themes-store';

const THEME_CACHE_KEY = 'themeCache';

function preset(id: string): Theme {
  const theme = PRESETS.find((p) => p.id === id);
  if (!theme) throw new Error(`Missing default preset: ${id}`);
  return theme;
}

export async function refreshThemeCache(): Promise<ThemeCache> {
  const settings = await getSettings();
  const [light, dark] = await Promise.all([getTheme(settings.lightThemeId), getTheme(settings.darkThemeId)]);
  const cache = buildThemeCache(settings, light ?? preset(DEFAULT_LIGHT_ID), dark ?? preset(DEFAULT_DARK_ID));
  await browser.storage.local.set({ [THEME_CACHE_KEY]: cache });
  return cache;
}
