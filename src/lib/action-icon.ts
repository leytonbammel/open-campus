import { browser, type Browser } from 'wxt/browser';

/**
 * Toolbar icon that follows Chrome's light/dark mode. Chrome has no manifest
 * key for theme-specific action icons (`theme_icons` is Firefox only), so an
 * offscreen document watches `prefers-color-scheme` and reports it here.
 *
 * Chrome allows at most one offscreen document per extension, so the same
 * document also handles local Canvas file text extraction when AI access is used.
 */

const ICON_SIZES = [16, 32, 48, 96, 128] as const;

/** Light mode uses the manifest icons in public/icon; dark mode swaps the black ring for white. */
export function actionIconPaths(dark: boolean): Record<number, string> {
  const dir = dark ? '/icon-dark' : '/icon';
  return Object.fromEntries(ICON_SIZES.map((size) => [size, `${dir}/${size}.png`]));
}

export function applyActionIcon(dark: boolean): Promise<void> {
  return browser.action.setIcon({ path: actionIconPaths(dark) });
}

export const COLOR_SCHEME_DOCUMENT_PATH = '/offscreen.html';

let pending: Promise<void> | null = null;

/**
 * Opens the single extension offscreen document (color scheme watcher + local
 * file text extraction for AI access), unless it is already open.
 */
export function ensureColorSchemeWatcher(): Promise<void> {
  pending ??= (async () => {
    const offscreen = browser.offscreen;
    if (!offscreen?.createDocument) return;
    if (await offscreen.hasDocument()) return;
    const candidateReasons: Array<Browser.offscreen.Reason | undefined> = [
      offscreen.Reason.MATCH_MEDIA,
      offscreen.Reason.DOM_PARSER,
      offscreen.Reason.WORKERS,
    ];
    const reasons = candidateReasons.filter((r): r is Browser.offscreen.Reason => Boolean(r));
    await offscreen.createDocument({
      url: COLOR_SCHEME_DOCUMENT_PATH,
      reasons,
      justification:
        'Match the toolbar icon to light or dark mode and extract text from Canvas files locally when AI access is used.',
    });
  })().finally(() => {
    pending = null;
  });
  return pending;
}

export const ensureOffscreenDocument = ensureColorSchemeWatcher;
