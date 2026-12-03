import { browser } from 'wxt/browser';
import { isCanvasDocument, isLockdownBrowser, isQuizTakingUrl } from '../lib/canvas/detect';
import type { OcMessage } from '../lib/messages';
import { nextScheduleChange, resolveSlot, type DarkMode } from '../lib/themes/dark-mode';
import type { ResolvedTheme, ThemeCache } from '../lib/themes/theme-cache';

export const LAST_APPLIED_KEY = 'oc:last';

const THEME_CACHE_KEY = 'themeCache';
const VARS_STYLE_ID = 'oc-vars';
const FONT_LINK_ID = 'oc-font';
const MAX_TIMEOUT_MS = 24 * 60 * 60 * 1000;
const DARK_MODES: ReadonlySet<string> = new Set<DarkMode>(['always', 'never', 'device', 'schedule']);

let current: ResolvedTheme | null = null;
const resolvedListeners = new Set<(r: ResolvedTheme | null) => void>();
let activeStop: (() => void) | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function parseResolvedTheme(value: unknown): ResolvedTheme | null {
  if (!isRecord(value)) return null;
  if (typeof value.varsCss !== 'string' || typeof value.dark !== 'boolean') return null;
  return {
    id: typeof value.id === 'string' ? value.id : '',
    dark: value.dark,
    varsCss: value.varsCss,
    fontHref: typeof value.fontHref === 'string' ? value.fontHref : null,
    cardPalette: stringArray(value.cardPalette),
    cardImages: stringArray(value.cardImages),
  };
}

function parseThemeCache(value: unknown): ThemeCache | null {
  if (!isRecord(value)) return null;
  if (typeof value.enabled !== 'boolean') return null;
  if (typeof value.mode !== 'string' || !DARK_MODES.has(value.mode)) return null;
  if (
    !isRecord(value.schedule) ||
    typeof value.schedule.start !== 'string' ||
    typeof value.schedule.end !== 'string'
  ) {
    return null;
  }
  const light = parseResolvedTheme(value.light);
  const dark = parseResolvedTheme(value.dark);
  if (!light || !dark) return null;
  return {
    enabled: value.enabled,
    mode: value.mode as DarkMode,
    schedule: { start: value.schedule.start, end: value.schedule.end },
    light,
    dark,
  };
}

function sameStringArray(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function sameResolved(a: ResolvedTheme | null, b: ResolvedTheme | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.id === b.id &&
    a.dark === b.dark &&
    a.varsCss === b.varsCss &&
    a.fontHref === b.fontHref &&
    sameStringArray(a.cardPalette, b.cardPalette) &&
    sameStringArray(a.cardImages, b.cardImages)
  );
}

function removeLastApplied(win: Window): void {
  try {
    win.localStorage.removeItem(LAST_APPLIED_KEY);
  } catch {
    // Ignore blocked storage.
  }
}

function readLastApplied(win: Window): ResolvedTheme | null {
  let raw: string | null;
  try {
    raw = win.localStorage.getItem(LAST_APPLIED_KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null) return null;
    const resolved = parseResolvedTheme(parsed);
    if (!resolved) {
      removeLastApplied(win);
      return null;
    }
    return resolved;
  } catch {
    removeLastApplied(win);
    return null;
  }
}

function writeLastApplied(win: Window, value: ResolvedTheme | null): void {
  try {
    win.localStorage.setItem(LAST_APPLIED_KEY, JSON.stringify(value));
  } catch {
    // Ignore blocked or full storage.
  }
}

export function currentResolved(): ResolvedTheme | null {
  return current;
}

export function onResolvedChange(cb: (r: ResolvedTheme | null) => void): () => void {
  resolvedListeners.add(cb);
  return () => {
    resolvedListeners.delete(cb);
  };
}

export function applyResolved(doc: Document, r: ResolvedTheme | null): void {
  const root = doc.documentElement;
  if (r) {
    root?.classList.add('oc-themed');
    root?.classList.toggle('oc-dark', r.dark);

    const parent = doc.head ?? root;
    if (parent) {
      let style = doc.getElementById(VARS_STYLE_ID);
      if (!style || style.tagName.toLowerCase() !== 'style') {
        style?.remove();
        style = doc.createElement('style');
        style.id = VARS_STYLE_ID;
        style.textContent = r.varsCss;
        parent.appendChild(style);
      } else {
        style.textContent = r.varsCss;
      }

      if (r.fontHref) {
        let link = doc.getElementById(FONT_LINK_ID);
        if (!link || link.tagName.toLowerCase() !== 'link') {
          link?.remove();
          link = doc.createElement('link');
          link.id = FONT_LINK_ID;
          link.setAttribute('rel', 'stylesheet');
          link.setAttribute('href', r.fontHref);
          parent.appendChild(link);
        } else if (link.getAttribute('href') !== r.fontHref) {
          link.setAttribute('href', r.fontHref);
        }
      } else {
        doc.getElementById(FONT_LINK_ID)?.remove();
      }
    }
  } else {
    root?.classList.remove('oc-themed', 'oc-dark');
    doc.getElementById(VARS_STYLE_ID)?.remove();
    doc.getElementById(FONT_LINK_ID)?.remove();
  }

  const changed = !sameResolved(current, r);
  current = r;
  if (changed) {
    for (const cb of [...resolvedListeners]) {
      cb(r);
    }
  }
}

export async function startThemeRuntime(doc: Document, win: Window): Promise<() => void> {
  activeStop?.();

  let url: URL | null = null;
  try {
    url = new URL(win.location.href);
  } catch {
    url = null;
  }

  if ((url && isQuizTakingUrl(url)) || isLockdownBrowser(win.navigator?.userAgent ?? '')) {
    return () => {};
  }

  // Apply cached last theme synchronously before storage resolves to prevent white flash.
  const initialCached = readLastApplied(win);
  if (initialCached) {
    applyResolved(doc, initialCached);
  }

  let stopped = false;
  let cache: ThemeCache | null = null;
  let cacheUpdatedByEvent = false;
  let previewActive = false;
  let scheduleTimer: ReturnType<Window['setTimeout']> | null = null;

  const mediaQuery =
    typeof win.matchMedia === 'function' ? win.matchMedia('(prefers-color-scheme: dark)') : null;

  const resolveFromCache = (): ResolvedTheme | null => {
    if (!cache || !cache.enabled) return null;
    const slot = resolveSlot(cache.mode, cache.schedule, new Date(), mediaQuery?.matches ?? false);
    return slot === 'dark' ? cache.dark : cache.light;
  };

  const applyFromCache = (persist = true): void => {
    const resolved = resolveFromCache();
    if (persist) {
      writeLastApplied(win, resolved);
    }
    if (!previewActive) {
      applyResolved(doc, resolved);
    }
  };

  const clearScheduleTimer = (): void => {
    if (scheduleTimer !== null) {
      win.clearTimeout(scheduleTimer);
      scheduleTimer = null;
    }
  };

  const armScheduleTimer = (): void => {
    clearScheduleTimer();
    if (stopped || !cache || !cache.enabled || cache.mode !== 'schedule') return;
    const now = new Date();
    const next = nextScheduleChange(cache.schedule, now);
    if (!next) return;
    const delay = Math.min(Math.max(0, next.getTime() - now.getTime()), MAX_TIMEOUT_MS);
    scheduleTimer = win.setTimeout(() => {
      scheduleTimer = null;
      if (stopped) return;
      applyFromCache();
      armScheduleTimer();
    }, delay);
  };

  const onStorageChange = (
    changes: Record<string, { newValue?: unknown }>,
    area: string,
  ): void => {
    if (stopped || area !== 'local' || !(THEME_CACHE_KEY in changes)) return;
    cacheUpdatedByEvent = true;
    cache = parseThemeCache(changes[THEME_CACHE_KEY]?.newValue);
    applyFromCache();
    armScheduleTimer();
  };

  const onMediaChange = (): void => {
    if (stopped || !cache || !cache.enabled || cache.mode !== 'device') return;
    applyFromCache();
  };

  const onMessage = (message: unknown): undefined => {
    if (stopped || !isRecord(message)) return undefined;
    const msg = message as Partial<OcMessage>;
    if (
      msg.type === 'oc/preview' &&
      typeof msg.varsCss === 'string' &&
      typeof msg.dark === 'boolean' &&
      (msg.fontHref === null || typeof msg.fontHref === 'string')
    ) {
      const base = current;
      const preview: ResolvedTheme = {
        id: 'preview',
        dark: msg.dark,
        varsCss: msg.varsCss,
        fontHref: msg.fontHref,
        cardPalette: base ? [...base.cardPalette] : [],
        cardImages: base ? [...base.cardImages] : [],
      };
      previewActive = true;
      applyResolved(doc, preview);
    } else if (msg.type === 'oc/preview-end') {
      previewActive = false;
      applyFromCache(false);
    }
    return undefined;
  };

  const onDomReady = (): void => {
    if (stopped) return;
    if (!isCanvasDocument(doc)) {
      applyResolved(doc, null);
      stop();
    }
  };

  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    clearScheduleTimer();
    browser.storage.onChanged.removeListener(onStorageChange);
    browser.runtime.onMessage.removeListener(onMessage);
    if (mediaQuery && typeof mediaQuery.removeEventListener === 'function') {
      mediaQuery.removeEventListener('change', onMediaChange);
    }
    doc.removeEventListener('DOMContentLoaded', onDomReady);
    if (activeStop === stop) {
      activeStop = null;
    }
  };

  activeStop = stop;
  doc.addEventListener('DOMContentLoaded', onDomReady, { once: true });
  browser.storage.onChanged.addListener(onStorageChange);
  browser.runtime.onMessage.addListener(onMessage);
  if (mediaQuery && typeof mediaQuery.addEventListener === 'function') {
    mediaQuery.addEventListener('change', onMediaChange);
  }

  try {
    const items = await browser.storage.local.get(THEME_CACHE_KEY);
    if (stopped) return stop;
    if (!cacheUpdatedByEvent) {
      cache = parseThemeCache(items[THEME_CACHE_KEY]);
      applyFromCache();
      armScheduleTimer();
    }
  } catch (err: unknown) {
    console.error('open-canvas: failed to read theme cache', err);
  }

  return stop;
}
