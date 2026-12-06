import { browser } from 'wxt/browser';
import type { OcMessage } from '../../lib/messages';

const runButton = document.getElementById('run') as HTMLButtonElement;
const copyButton = document.getElementById('copy') as HTMLButtonElement;
const status = document.getElementById('status') as HTMLParagraphElement;
const output = document.getElementById('report') as HTMLPreElement;

let reportJson = '';

runButton.addEventListener('click', () => {
  runButton.disabled = true;
  copyButton.disabled = true;
  status.textContent = 'Running… finish the Google sign-in window if one opens.';
  output.textContent = '';
  const msg: OcMessage = { type: 'oc/run-google-spike' };
  browser.runtime
    .sendMessage(msg)
    .then((report: unknown) => {
      reportJson = JSON.stringify(report ?? { error: 'no reply from the background worker' }, null, 2);
      const ok = (report as { ok?: unknown } | undefined)?.ok === true;
      status.textContent = ok ? 'Done: every probe passed.' : 'Done: some probes failed (see report).';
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
