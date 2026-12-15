import { browser } from 'wxt/browser';
import type { OcMessage } from '../../lib/messages';

// Single offscreen document shared by:
// 1) Color-scheme watcher (MATCH_MEDIA) for the toolbar icon.
// 2) Lazy-loaded local text extraction (DOM_PARSER / WORKERS) for Canvas files when AI access reads them.
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

function report(): void {
  const msg: OcMessage = { type: 'oc/color-scheme', dark: darkQuery.matches };
  void browser.runtime.sendMessage(msg).catch(() => {});
}

darkQuery.addEventListener('change', report);
report();

browser.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  const msg = message as Partial<OcMessage> | null;
  if (msg?.type !== 'oc/offscreen-extract-file') return undefined;
  if (sender.tab || (sender.id && sender.id !== browser.runtime.id)) return undefined;

  void import('../../lib/mcp/file-extractor')
    .then(({ extractFromDownloadedFile }) =>
      extractFromDownloadedFile({
        downloadUrl: String(msg.downloadUrl ?? ''),
        credentials: msg.credentials === 'include' ? 'include' : 'omit',
        contentType: typeof msg.contentType === 'string' ? msg.contentType : null,
        filename: typeof msg.filename === 'string' ? msg.filename : '',
        maxBytes: typeof msg.maxBytes === 'number' ? msg.maxBytes : undefined,
        offset: typeof msg.offset === 'number' ? msg.offset : undefined,
        maxChars: typeof msg.maxChars === 'number' ? msg.maxChars : undefined,
      }),
    )
    .then(sendResponse, (err: unknown) => {
      sendResponse({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to extract text from file.',
      });
    });
  return true;
});
