import { browser } from 'wxt/browser';
import { PREVIEW_PORT_NAME, type OcMessage } from '../lib/messages';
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

  browser.runtime.onConnect.addListener((port) => {
    if (port.name !== PREVIEW_PORT_NAME || port.sender?.tab) return;
    let tabIds: number[] = [];
    port.onMessage.addListener((msg: unknown) => {
      if (typeof msg === 'object' && msg !== null && Array.isArray((msg as { tabIds?: unknown }).tabIds)) {
        tabIds = (msg as { tabIds: unknown[] }).tabIds.filter(
          (id): id is number => typeof id === 'number' && Number.isInteger(id) && id >= 0,
        );
      }
    });
    port.onDisconnect.addListener(() => {
      const targets = tabIds;
      tabIds = [];
      const endMsg: OcMessage = { type: 'oc/preview-end' };
      for (const tabId of targets) {
        void browser.tabs.sendMessage(tabId, endMsg).catch(() => {});
      }
    });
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
