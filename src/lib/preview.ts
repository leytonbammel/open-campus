import { browser } from 'wxt/browser';
import { PREVIEW_PORT_NAME, type OcMessage } from './messages';
import { validateTheme, type Theme } from './themes/schema';
import { resolveTheme } from './themes/theme-cache';

const KEEPALIVE_INTERVAL_MS = 20_000;

type PreviewPort = ReturnType<typeof browser.runtime.connect>;

const previewedTabIds = new Set<number>();
let port: PreviewPort | null = null;
let keepaliveTimer: ReturnType<typeof setInterval> | null = null;
let immediateReconnects = 0;
let seq = 0;

function stopKeepalive(): void {
  if (keepaliveTimer !== null) {
    clearInterval(keepaliveTimer);
    keepaliveTimer = null;
  }
}

function startKeepalive(): void {
  if (keepaliveTimer !== null) return;
  keepaliveTimer = setInterval(() => {
    if (previewedTabIds.size === 0) {
      if (port) {
        try {
          port.postMessage({ tabIds: [] });
        } catch {
          port = null;
        }
      }
      stopKeepalive();
      return;
    }
    const hadPort = port !== null;
    if (syncPortTabs() && hadPort) {
      immediateReconnects = 0;
    }
  }, KEEPALIVE_INTERVAL_MS);
}

function ensurePort(): PreviewPort | null {
  if (port) return port;
  try {
    const next = browser.runtime.connect({ name: PREVIEW_PORT_NAME });
    port = next;
    next.onDisconnect.addListener(() => {
      void browser.runtime.lastError;
      if (port !== next) return;
      port = null;
      if (previewedTabIds.size > 0 && immediateReconnects < 1) {
        immediateReconnects++;
        syncPortTabs();
      }
    });
    return port;
  } catch {
    return null;
  }
}

function syncPortTabs(): boolean {
  const activePort = ensurePort();
  if (!activePort) return false;
  try {
    activePort.postMessage({ tabIds: [...previewedTabIds] });
    return port === activePort;
  } catch {
    if (port === activePort) port = null;
    return false;
  }
}

async function sendTabMessage(tabId: number, msg: OcMessage): Promise<void> {
  try {
    await browser.tabs.sendMessage(tabId, msg);
  } catch {
    // Non-Canvas tab or no content script listening; ignore silently.
  }
}

export async function sendPreview(theme: Theme): Promise<void> {
  const result = validateTheme(theme);
  if (!result.ok) return;

  const mySeq = ++seq;
  let tabs: { id?: number }[];
  try {
    tabs = await browser.tabs.query({ active: true, currentWindow: true });
  } catch {
    return;
  }
  if (mySeq !== seq) return;

  const tabId = tabs[0]?.id;
  if (typeof tabId !== 'number') return;

  const staleTabIds = [...previewedTabIds].filter((id) => id !== tabId);
  if (staleTabIds.length > 0) {
    for (const oldId of staleTabIds) {
      previewedTabIds.delete(oldId);
    }
    syncPortTabs();
    const endMsg: OcMessage = { type: 'oc/preview-end' };
    await Promise.all(staleTabIds.map((oldId) => sendTabMessage(oldId, endMsg)));
    if (mySeq !== seq) return;
  }

  previewedTabIds.add(tabId);
  syncPortTabs();
  startKeepalive();

  const resolved = resolveTheme(result.theme);
  const msg: OcMessage = {
    type: 'oc/preview',
    varsCss: resolved.varsCss,
    fontHref: resolved.fontHref,
    dark: resolved.dark,
    cardPalette: resolved.cardPalette,
    cardImages: resolved.cardImages,
  };
  await sendTabMessage(tabId, msg);
}

export async function endPreview(): Promise<void> {
  seq++;
  const tabIds = [...previewedTabIds];
  previewedTabIds.clear();
  immediateReconnects = 0;
  stopKeepalive();

  if (port) {
    const activePort = port;
    port = null;
    try {
      activePort.postMessage({ tabIds: [] });
    } catch {
      // Port already closed.
    }
    try {
      activePort.disconnect();
    } catch {
      // Port already closed.
    }
  }

  if (tabIds.length === 0) return;
  const msg: OcMessage = { type: 'oc/preview-end' };
  await Promise.all(tabIds.map((id) => sendTabMessage(id, msg)));
}
