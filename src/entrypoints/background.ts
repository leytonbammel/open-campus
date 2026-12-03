import { browser } from 'wxt/browser';
import type { OcMessage } from '../lib/messages';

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
