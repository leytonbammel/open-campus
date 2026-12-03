import type { DarkMode, Schedule } from '../themes/dark-mode';
import { DEFAULT_DARK_ID, DEFAULT_LIGHT_ID } from '../themes/presets';

export type { DarkMode, Schedule };

export interface Settings {
  themingEnabled: boolean;
  lightThemeId: string;
  darkThemeId: string;
  darkMode: DarkMode;
  darkSchedule: Schedule;
}

export const DEFAULT_SETTINGS: Settings = {
  themingEnabled: false,
  lightThemeId: DEFAULT_LIGHT_ID,
  darkThemeId: DEFAULT_DARK_ID,
  darkMode: 'device',
  darkSchedule: { start: '20:00', end: '07:00' },
};
