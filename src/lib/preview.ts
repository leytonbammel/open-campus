import { browser } from 'wxt/browser';
import type { OcMessage } from './messages';
import { validateTheme, type Theme } from './themes/schema';
import { resolveTheme } from './themes/theme-cache';

export const PREVIEW_PORT_NAME = 'oc-preview';

type PreviewPort = ReturnType<typeof browser.runtime.connect>;

const previewedTabIds = new Set<number>();
let port: PreviewPort | null = null;
let seq = 0;

function ensurePort(): PreviewPort | null {
  if (port) return port;
  try {
    const next = browser.runtime.connect({ name: PREVIEW_PORT_NAME });
    next.onDisconnect.addListener(() => {
      if (port === next) port = null;
    });
    port = next;
    return port;
  } catch {
    return null;
  }
}

function syncPortTabs(): void {
  const activePort = ensurePort();
  if (!activePort) return;
  try {
    activePort.postMessage({ tabIds: [...previewedTabIds] });
  } catch {
    port = null;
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
    const endMsg: OcMessage = { type: 'oc/preview-end' };
    await Promise.all(staleTabIds.map((oldId) => sendTabMessage(oldId, endMsg)));
    if (mySeq !== seq) return;
  }

  previewedTabIds.add(tabId);
  syncPortTabs();

  const resolved = resolveTheme(result.theme);
  const msg: OcMessage = {
    type: 'oc/preview',
    varsCss: resolved.varsCss,
    fontHref: resolved.fontHref,
    dark: resolved.dark,
  };
  await sendTabMessage(tabId, msg);
}

export async function endPreview(): Promise<void> {
  seq++;
  const tabIds = [...previewedTabIds];
  previewedTabIds.clear();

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
