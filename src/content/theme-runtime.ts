import { browser } from 'wxt/browser';
import { isCanvasDocument, isLockdownBrowser, isQuizTakingUrl } from '../lib/canvas/detect';
import type { OcMessage } from '../lib/messages';
import { CSS_VARS, type CssVarName } from '../lib/themes/css-vars';
import { nextScheduleChange, resolveSlot, type DarkMode } from '../lib/themes/dark-mode';
import { FONTS, fontFamilyCss, fontHref } from '../lib/themes/fonts';
import { LIST_MAX, isHexColor, isSafeImageUrl } from '../lib/themes/schema';
import type { ResolvedTheme, ThemeCache } from '../lib/themes/theme-cache';

export const LAST_APPLIED_KEY = 'oc:last';

const THEME_CACHE_KEY = 'themeCache';
const VARS_STYLE_ID = 'oc-vars';
const FONT_LINK_ID = 'oc-font';
const MAX_TIMEOUT_MS = 24 * 60 * 60 * 1000;
const DARK_MODES: ReadonlySet<string> = new Set<DarkMode>(['always', 'never', 'device', 'schedule']);
const ALLOWED_FONT_HREFS: ReadonlySet<string> = new Set(FONTS.map((f) => fontHref(f.name)));
const ALLOWED_FONT_FAMILIES: ReadonlySet<string> = new Set([
  'inherit',
  ...FONTS.map((f) => fontFamilyCss(f.name)),
]);
const SIDEBAR_GRADIENT_PREFIX = 'linear-gradient(';
const SIDEBAR_GRADIENT_SEP = ', ';
const SIDEBAR_GRADIENT_SUFFIX = ')';
const SIDEBAR_IMAGE_PREFIX = 'center / cover no-repeat url("';
const SIDEBAR_IMAGE_SUFFIX = '")';

let current: ResolvedTheme | null = null;
const resolvedListeners = new Set<(r: ResolvedTheme | null) => void>();
let activeStop: (() => void) | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function isValidSidebarBgValue(val: string): boolean {
  if (val.startsWith(SIDEBAR_GRADIENT_PREFIX) && val.endsWith(SIDEBAR_GRADIENT_SUFFIX)) {
    const inner = val.slice(SIDEBAR_GRADIENT_PREFIX.length, -SIDEBAR_GRADIENT_SUFFIX.length);
    const parts = inner.split(SIDEBAR_GRADIENT_SEP);
    return parts.length === 2 && isHexColor(parts[0]) && isHexColor(parts[1]);
  }
  if (val.startsWith(SIDEBAR_IMAGE_PREFIX) && val.endsWith(SIDEBAR_IMAGE_SUFFIX)) {
    const url = val.slice(SIDEBAR_IMAGE_PREFIX.length, -SIDEBAR_IMAGE_SUFFIX.length);
    return isSafeImageUrl(url);
  }
  return isHexColor(val);
}

function isValidCssVarValue(name: CssVarName, val: string): boolean {
  switch (name) {
    case '--oc-sidebar-bg':
      return isValidSidebarBgValue(val);
    case '--oc-font':
      return ALLOWED_FONT_FAMILIES.has(val);
    case '--oc-bg-0':
    case '--oc-bg-1':
    case '--oc-bg-2':
    case '--oc-text-0':
    case '--oc-text-1':
    case '--oc-text-2':
    case '--oc-link':
    case '--oc-border':
    case '--oc-sidebar-color':
    case '--oc-sidebar-text':
      return isHexColor(val);
  }
}

function isValidVarsCss(varsCss: string): boolean {
  if (!varsCss.startsWith(':root{') || !varsCss.endsWith('}')) return false;
  const body = varsCss.slice(':root{'.length, -1);
  const decls = body.split(';');
  if (decls.length !== CSS_VARS.length) return false;

  for (let i = 0; i < CSS_VARS.length; i++) {
    const expectedName = CSS_VARS[i]!;
    const decl = decls[i]!;
    const prefix = `${expectedName}:`;
    if (!decl.startsWith(prefix)) return false;
    const val = decl.slice(prefix.length);
    if (!isValidCssVarValue(expectedName, val)) return false;
  }
  return true;
}

/** Strictly validates untrusted page localStorage entries against the generator's output format. */
function parseResolvedTheme(value: unknown): ResolvedTheme | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== 'string' || typeof value.dark !== 'boolean') return null;
  if (typeof value.varsCss !== 'string' || !isValidVarsCss(value.varsCss)) return null;
  if (
    value.fontHref !== null &&
    (typeof value.fontHref !== 'string' || !ALLOWED_FONT_HREFS.has(value.fontHref))
  ) {
    return null;
  }
  if (!Array.isArray(value.cardPalette) || !value.cardPalette.every(isHexColor)) return null;
  if (!Array.isArray(value.cardImages) || !value.cardImages.every(isSafeImageUrl)) return null;
  return {
    id: value.id,
    dark: value.dark,
    varsCss: value.varsCss,
    fontHref: value.fontHref,
    cardPalette: [...value.cardPalette],
    cardImages: [...value.cardImages],
  };
}

function parseCacheResolvedTheme(value: unknown): ResolvedTheme | null {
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
  const light = parseCacheResolvedTheme(value.light);
  const dark = parseCacheResolvedTheme(value.dark);
  if (!light || !dark) return null;
  return {
    enabled: value.enabled,
    mode: value.mode as DarkMode,
    schedule: { start: value.schedule.start, end: value.schedule.end },
    light,
    dark,
  };
}

/** A copy of `value` when it is an array of at most LIST_MAX entries that all pass `isValid`. */
function validList(value: unknown, isValid: (s: unknown) => s is string): string[] | null {
  if (!Array.isArray(value) || value.length > LIST_MAX || !value.every(isValid)) return null;
  return [...value];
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
    // Font rules in the stylesheet are gated on this class so that, with no theme font,
    // Canvas's own per-element font stacks are left untouched.
    root?.classList.toggle('oc-has-font', r.fontHref !== null);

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
    root?.classList.remove('oc-themed', 'oc-dark', 'oc-has-font');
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
  let cacheLoaded = false;
  // oc:last is only written once the page is confirmed to be Canvas, so a
  // non-Canvas page on a matched origin never seeds the early theme.
  let canvasConfirmed = false;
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
    if (persist && canvasConfirmed) {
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
    cacheLoaded = true;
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
    if (msg.type === 'oc/preview') {
      // Any invalid field drops the whole preview.
      const cardPalette = validList(msg.cardPalette, isHexColor);
      const cardImages = validList(msg.cardImages, isSafeImageUrl);
      if (
        typeof msg.varsCss !== 'string' ||
        typeof msg.dark !== 'boolean' ||
        !(msg.fontHref === null || typeof msg.fontHref === 'string') ||
        !cardPalette ||
        !cardImages
      ) {
        return undefined;
      }
      const preview: ResolvedTheme = {
        id: 'preview',
        dark: msg.dark,
        varsCss: msg.varsCss,
        fontHref: msg.fontHref,
        cardPalette,
        cardImages,
      };
      previewActive = true;
      applyResolved(doc, preview);
    } else if (msg.type === 'oc/preview-end' && previewActive) {
      previewActive = false;
      applyFromCache(false);
    }
    return undefined;
  };

  const onDomReady = (): void => {
    if (stopped) return;
    if (!isCanvasDocument(doc)) {
      applyResolved(doc, null);
      removeLastApplied(win);
      stop();
      return;
    }
    canvasConfirmed = true;
    if (cacheLoaded) {
      writeLastApplied(win, resolveFromCache());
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
      cacheLoaded = true;
      applyFromCache();
      armScheduleTimer();
    }
  } catch (err: unknown) {
    console.error('open-canvas: failed to read theme cache', err);
  }

  return stop;
}
