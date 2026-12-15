import { browser } from 'wxt/browser';
import type { OcMessage } from '../../lib/messages';

// Offscreen document (reason MATCH_MEDIA): the service worker has no
// matchMedia, so this page reports Chrome's light/dark mode to it.
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

function report(): void {
  const msg: OcMessage = { type: 'oc/color-scheme', dark: darkQuery.matches };
  void browser.runtime.sendMessage(msg).catch(() => {});
}

darkQuery.addEventListener('change', report);
report();
