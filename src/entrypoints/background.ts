import { browser } from 'wxt/browser';
import { PREVIEW_PORT_NAME, type OcMessage } from '../lib/messages';
import { syncSiteScripts } from '../lib/sites';
import { refreshThemeCache } from '../lib/storage/theme-cache-store';

const THEME_CACHE_SOURCES: Record<string, readonly string[]> = {
  // buildThemeCache reads only settings and saved themes; cardSettings don't feed it.
  sync: ['settings'],
  local: ['savedThemes'],
};

function refreshThemeCacheInBackground(): void {
  refreshThemeCache().catch((err: unknown) => {
    console.error('open-canvas: failed to refresh theme cache', err);
  });
}

function syncSiteScriptsInBackground(): Promise<void> {
  return syncSiteScripts().catch((err: unknown) => {
    console.error('open-canvas: failed to sync custom site scripts', err);
  });
}

function onLifecycle(): void {
  refreshThemeCacheInBackground();
  void syncSiteScriptsInBackground();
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
  browser.runtime.onInstalled.addListener(onLifecycle);
  browser.runtime.onStartup.addListener(onLifecycle);
  browser.storage.onChanged.addListener((changes, area) => {
    if (THEME_CACHE_SOURCES[area]?.some((key) => key in changes)) refreshThemeCacheInBackground();
  });

  // Site access can also change from chrome://extensions, and the popup may
  // close before it sends oc/sites-changed, so react to the events too.
  browser.permissions.onAdded.addListener(() => void syncSiteScriptsInBackground());
  browser.permissions.onRemoved.addListener(() => void syncSiteScriptsInBackground());
  browser.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    if ((message as Partial<OcMessage> | null)?.type !== 'oc/sites-changed' || sender.tab) return undefined;
    // Reply once the registration is current so the sender can reload the tab.
    void syncSiteScriptsInBackground().then(() => sendResponse(undefined));
    return true;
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
    browser.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
      const msg = message as Partial<OcMessage> | null;
      if (msg?.type === 'oc/fetch-css' && Array.isArray(msg.urls)) {
        void fetchStylesheetTexts(msg.urls).then((texts) => {
          sendResponse({ texts });
        });
        return true;
      }
      // The spike page runs in a tab, so sender.tab is set; accept it only
      // from this extension's own pages, never from a content script.
      if (msg?.type === 'oc/run-google-spike' && sender.url?.startsWith(browser.runtime.getURL('/'))) {
        void import('../lib/dev/google-spike')
          .then(({ runGoogleSpike }) => runGoogleSpike())
          .then(sendResponse, (err: unknown) => {
            sendResponse({ error: err instanceof Error ? err.message : String(err) });
          });
        return true;
      }
      return undefined;
    });
  }
});
