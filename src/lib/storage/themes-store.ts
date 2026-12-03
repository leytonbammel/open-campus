import { browser } from 'wxt/browser';
import { resolveSlot } from '../themes/dark-mode';
import { DEFAULT_DARK_ID, DEFAULT_LIGHT_ID, PRESETS } from '../themes/presets';
import { validateTheme, type Theme } from '../themes/schema';
import { withStorageLock } from './lock';
import { getSettings, updateSettingsUnlocked, type Settings } from './settings';

const SAVED_THEMES_KEY = 'savedThemes';
const PRESET_PREFIX = 'preset:';
const NAME_MAX = 40;

function isPresetId(id: string): boolean {
  return id.startsWith(PRESET_PREFIX);
}

// Raw stored entries, including ones that no longer validate: those are kept, never dropped on write.
async function readSavedRaw(): Promise<Record<string, unknown>> {
  const stored = (await browser.storage.local.get(SAVED_THEMES_KEY))[SAVED_THEMES_KEY];
  return typeof stored === 'object' && stored !== null && !Array.isArray(stored)
    ? (stored as Record<string, unknown>)
    : {};
}

// validateTheme builds a fresh object, so callers may mutate what they get back.
function validSaved(id: string, entry: unknown): Theme | null {
  if (isPresetId(id)) return null;
  const result = validateTheme(entry);
  return result.ok && result.theme.id === id ? result.theme : null;
}

export async function listThemes(): Promise<Theme[]> {
  const raw = await readSavedRaw();
  const saved = Object.entries(raw)
    .map(([id, entry]) => validSaved(id, entry))
    .filter((t): t is Theme => t !== null)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id));
  return [...PRESETS.map((p) => structuredClone(p)), ...saved];
}

export async function getTheme(id: string): Promise<Theme | null> {
  if (isPresetId(id)) {
    const preset = PRESETS.find((p) => p.id === id);
    return preset ? structuredClone(preset) : null;
  }
  const raw = await readSavedRaw();
  return Object.hasOwn(raw, id) ? validSaved(id, raw[id]) : null;
}

async function saveThemeUnlocked(theme: Theme): Promise<Theme> {
  const result = validateTheme(theme);
  if (!result.ok) throw new Error(`Invalid theme: ${result.errors.join('; ')}`);
  if (isPresetId(result.theme.id)) throw new Error('Preset themes are read-only');
  const raw = await readSavedRaw();
  await browser.storage.local.set({ [SAVED_THEMES_KEY]: { ...raw, [result.theme.id]: result.theme } });
  return result.theme;
}

export function saveTheme(theme: Theme): Promise<Theme> {
  return withStorageLock(() => saveThemeUnlocked(theme));
}

export function deleteTheme(id: string): Promise<void> {
  return withStorageLock(async () => {
    if (isPresetId(id)) throw new Error('Preset themes are read-only');
    if (!Object.hasOwn(await readSavedRaw(), id)) return;

    // Repoint settings first, so they never reference a theme that is already gone.
    const settings = await getSettings();
    const patch: Partial<Settings> = {};
    if (settings.lightThemeId === id) patch.lightThemeId = DEFAULT_LIGHT_ID;
    if (settings.darkThemeId === id) patch.darkThemeId = DEFAULT_DARK_ID;
    if (Object.keys(patch).length > 0) await updateSettingsUnlocked(patch);

    // Re-read right before writing so the write is based on the latest saved themes.
    const { [id]: _removed, ...rest } = await readSavedRaw();
    await browser.storage.local.set({ [SAVED_THEMES_KEY]: rest });
  });
}

function copyName(base: string, taken: Set<string>): string {
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? ' copy' : ` copy ${n}`;
    const name = base.slice(0, NAME_MAX - suffix.length).trimEnd() + suffix;
    if (!taken.has(name.toLowerCase())) return name;
  }
}

export function duplicateTheme(id: string): Promise<Theme> {
  return withStorageLock(async () => {
    const source = await getTheme(id);
    if (!source) throw new Error(`Theme not found: ${id}`);
    const taken = new Set((await listThemes()).map((t) => t.name.toLowerCase()));
    return saveThemeUnlocked({
      ...source,
      id: `user:${crypto.randomUUID()}`,
      name: copyName(source.name, taken),
    });
  });
}

export function applyTheme(
  id: string,
  now: Date = new Date(),
  prefersDark: boolean = globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false,
): Promise<void> {
  return withStorageLock(async () => {
    if (!(await getTheme(id))) throw new Error(`Theme not found: ${id}`);
    const settings = await getSettings();
    const slot = resolveSlot(settings.darkMode, settings.darkSchedule, now, prefersDark);
    await updateSettingsUnlocked(
      slot === 'dark' ? { darkThemeId: id, themingEnabled: true } : { lightThemeId: id, themingEnabled: true },
    );
  });
}
