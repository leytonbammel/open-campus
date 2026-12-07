import { browser } from 'wxt/browser';
import { classifyPage } from '../lib/canvas/detect';
import { captureFilename, sanitizeDocument } from '../lib/dev/sanitize';
import type { OcMessage } from '../lib/messages';

const DEV_STRINGS = {
  buttonLabel: 'Save page for testing',
  savingLabel: 'Saving…',
  failedLabel: 'Capture failed — see console',
} as const;

interface FetchCssResponse {
  texts?: (string | null)[];
}

function collectStylesheetUrls(doc: Document): string[] {
  const urls = new Set<string>();
  const base = doc.baseURI || doc.location?.href || '';
  for (const link of Array.from(doc.querySelectorAll('link[rel~="stylesheet"][href]'))) {
    const relTokens = (link.getAttribute('rel') ?? '').toLowerCase().split(/\s+/);
    if (relTokens.includes('alternate') || link.hasAttribute('disabled')) continue;
    const href = link.getAttribute('href');
    if (!href) continue;
    try {
      urls.add(new URL(href, base).href);
    } catch {
      // Ignore malformed hrefs.
    }
  }
  return Array.from(urls);
}

async function captureAndDownload(doc: Document): Promise<void> {
  const urls = collectStylesheetUrls(doc);
  const cssByHref = new Map<string, string>();

  if (urls.length > 0) {
    const msg: OcMessage = { type: 'oc/fetch-css', urls };
    const response = (await browser.runtime.sendMessage(msg)) as FetchCssResponse | undefined;
    const texts = response?.texts ?? [];
    for (let i = 0; i < urls.length; i++) {
      const url = urls[i];
      const text = texts[i];
      if (url !== undefined && typeof text === 'string') {
        cssByHref.set(url, text);
      }
    }
  }

  const html = sanitizeDocument(doc, cssByHref);
  const trayOpen = (doc.querySelector('#nav-tray-portal')?.children.length ?? 0) > 0;
  const pageType = classifyPage(new URL(doc.location.href));
  const filename = captureFilename(pageType, trayOpen);

  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = doc.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  anchor.style.display = 'none';
  doc.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }
}

/** Mounts the dev-only floating capture button in the bottom-left corner. */
export function mountDevCaptureButton(doc: Document = document): HTMLButtonElement | null {
  if (!doc.body) return null;

  const existing = doc.querySelector<HTMLButtonElement>('[data-oc-dev-capture]');
  if (existing) return existing;

  const button = doc.createElement('button');
  button.type = 'button';
  button.setAttribute('data-oc-dev-capture', 'true');
  button.textContent = DEV_STRINGS.buttonLabel;
  Object.assign(button.style, {
    position: 'fixed',
    bottom: '12px',
    left: '12px',
    zIndex: '2147483647',
    padding: '6px 10px',
    fontSize: '12px',
    fontFamily: 'system-ui, -apple-system, sans-serif',
    backgroundColor: '#1e293b',
    color: '#f8fafc',
    border: '1px solid #475569',
    borderRadius: '6px',
    cursor: 'pointer',
    boxShadow: '0 2px 6px rgba(0, 0, 0, 0.25)',
  });

  button.addEventListener('click', async () => {
    button.disabled = true;
    button.textContent = DEV_STRINGS.savingLabel;
    let failed = false;
    try {
      await captureAndDownload(doc);
    } catch (err) {
      failed = true;
      console.error('[open-campus] Page capture failed:', err);
      button.textContent = DEV_STRINGS.failedLabel;
      setTimeout(() => {
        button.disabled = false;
        button.textContent = DEV_STRINGS.buttonLabel;
      }, 3000);
    } finally {
      if (!failed) {
        button.disabled = false;
        button.textContent = DEV_STRINGS.buttonLabel;
      }
    }
  });

  doc.body.appendChild(button);
  return button;
}
