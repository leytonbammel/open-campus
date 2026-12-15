import { browser } from 'wxt/browser';

/**
 * Toolbar icon that follows Chrome's light/dark mode. Chrome has no manifest
 * key for theme-specific action icons (`theme_icons` is Firefox only), so an
 * offscreen document watches `prefers-color-scheme` and reports it here.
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
 * Opens the offscreen document that reports the color scheme, unless it is
 * already open. It outlives service-worker restarts, so this only creates it
 * after a browser start or extension reload.
 */
export function ensureColorSchemeWatcher(): Promise<void> {
  pending ??= (async () => {
    const offscreen = browser.offscreen;
    if (!offscreen?.createDocument) return;
    if (await offscreen.hasDocument()) return;
    await offscreen.createDocument({
      url: COLOR_SCHEME_DOCUMENT_PATH,
      reasons: [browser.offscreen.Reason.MATCH_MEDIA],
      justification: 'Match the toolbar icon to light or dark mode.',
    });
  })().finally(() => {
    pending = null;
  });
  return pending;
}
