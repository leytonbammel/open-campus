import { browser } from 'wxt/browser';
import { MCP_RELAY_URL } from '../../lib/mcp/config';
import type { OcMessage } from '../../lib/messages';

const canvasOriginInput = document.getElementById('canvas-origin') as HTMLInputElement;
const courseIdInput = document.getElementById('course-id') as HTMLInputElement;
const fileIdInput = document.getElementById('file-id') as HTMLInputElement;
const relayUrlInput = document.getElementById('relay-url') as HTMLInputElement;
const runButton = document.getElementById('run') as HTMLButtonElement;
const copyButton = document.getElementById('copy') as HTMLButtonElement;
const status = document.getElementById('status') as HTMLParagraphElement;
const output = document.getElementById('report') as HTMLPreElement;
const connectSocketButton = document.getElementById('connect-socket') as HTMLButtonElement;
const disconnectSocketButton = document.getElementById('disconnect-socket') as HTMLButtonElement;
const socketStatus = document.getElementById('socket-status') as HTMLParagraphElement;
const mcpEndpointCode = document.getElementById('mcp-endpoint') as HTMLElement;

relayUrlInput.value = MCP_RELAY_URL || 'http://localhost:8787';

function currentRelayUrl(): string {
  return (relayUrlInput.value.trim() || MCP_RELAY_URL || 'http://localhost:8787').replace(/\/+$/, '');
}

function updateEndpointDisplay(): void {
  mcpEndpointCode.textContent = `${currentRelayUrl()}/mcp`;
}

relayUrlInput.addEventListener('input', updateEndpointDisplay);
updateEndpointDisplay();

let reportJson = '';

runButton.addEventListener('click', () => {
  runButton.disabled = true;
  copyButton.disabled = true;
  status.textContent = 'Running Spikes 1–4 from the background service worker…';
  output.textContent = '';

  const msg: OcMessage = {
    type: 'oc/run-mcp-spike',
    canvasOrigin: canvasOriginInput.value.trim() || undefined,
    courseId: courseIdInput.value.trim() || undefined,
    fileId: fileIdInput.value.trim() || undefined,
    relayUrl: currentRelayUrl(),
  };

  browser.runtime
    .sendMessage(msg)
    .then((report: unknown) => {
      reportJson = JSON.stringify(report ?? { error: 'no reply from the background worker' }, null, 2);
      const ok = (report as { ok?: unknown } | undefined)?.ok === true;
      status.textContent = ok
        ? 'Done: every probe passed.'
        : 'Done: some probes failed or need attention (see report).';
    })
    .catch((err: unknown) => {
      reportJson = JSON.stringify({ error: err instanceof Error ? err.message : String(err) }, null, 2);
      status.textContent = 'The spike could not run.';
    })
    .finally(() => {
      output.textContent = reportJson;
      runButton.disabled = false;
      copyButton.disabled = false;
    });
});

copyButton.addEventListener('click', () => {
  navigator.clipboard.writeText(reportJson).then(
    () => {
      status.textContent = 'Report copied. Paste it into chat.';
    },
    () => {
      status.textContent = 'Copy failed; select the report below and copy it by hand.';
    },
  );
});

connectSocketButton.addEventListener('click', () => {
  connectSocketButton.disabled = true;
  socketStatus.textContent = 'Connecting spike WebSocket from service worker…';
  const msg: OcMessage = {
    type: 'oc/mcp-spike-connect',
    relayUrl: currentRelayUrl(),
    userId: 'spike-default',
  };
  browser.runtime
    .sendMessage(msg)
    .then((reply: unknown) => {
      const res = reply as { ok?: boolean; connected?: boolean; error?: string } | null;
      if (res?.ok && res.connected) {
        socketStatus.textContent = `Connected. Point your MCP client at ${currentRelayUrl()}/mcp and call ping_extension.`;
        disconnectSocketButton.disabled = false;
      } else {
        socketStatus.textContent = `Could not connect: ${res?.error ?? 'unknown error'}`;
        connectSocketButton.disabled = false;
      }
    })
    .catch((err: unknown) => {
      socketStatus.textContent = `Could not connect: ${err instanceof Error ? err.message : String(err)}`;
      connectSocketButton.disabled = false;
    });
});

disconnectSocketButton.addEventListener('click', () => {
  disconnectSocketButton.disabled = true;
  const msg: OcMessage = { type: 'oc/mcp-spike-disconnect' };
  browser.runtime
    .sendMessage(msg)
    .then(() => {
      socketStatus.textContent = 'Disconnected.';
      connectSocketButton.disabled = false;
    })
    .catch(() => {
      socketStatus.textContent = 'Disconnect failed.';
      connectSocketButton.disabled = false;
    });
});
