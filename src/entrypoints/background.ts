import { browser } from 'wxt/browser';
import type { OcMessage } from '../lib/messages';
import { refreshThemeCache } from '../lib/storage/theme-cache-store';

const THEME_CACHE_SOURCES: Record<string, readonly string[]> = {
  sync: ['settings', 'cardSettings'],
  local: ['savedThemes'],
};

function refreshThemeCacheInBackground(): void {
  refreshThemeCache().catch((err: unknown) => {
    console.error('open-canvas: failed to refresh theme cache', err);
  });
}

async function fetchStylesheetTexts(urls: string[]): Promise<(string | null)[]> {
  return Promise.all(
    urls.map(async (url) => {
      try {
        const res = await fetch(url);
        if (!res.ok) return null;
        return await res.text();
      } catch {
        return null;
      }
    }),
  );
}

export default defineBackground(() => {
  browser.runtime.onInstalled.addListener(refreshThemeCacheInBackground);
  browser.runtime.onStartup.addListener(refreshThemeCacheInBackground);
  browser.storage.onChanged.addListener((changes, area) => {
    if (THEME_CACHE_SOURCES[area]?.some((key) => key in changes)) refreshThemeCacheInBackground();
  });

  if (import.meta.env.MODE === 'development') {
    browser.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
      const msg = message as Partial<OcMessage> | null;
      if (msg?.type === 'oc/fetch-css' && Array.isArray(msg.urls)) {
        void fetchStylesheetTexts(msg.urls).then((texts) => {
          sendResponse({ texts });
        });
        return true;
      }
      return undefined;
    });
  }
});
