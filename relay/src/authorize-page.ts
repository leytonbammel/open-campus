const SECURITY_HEADERS: Record<string, string> = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy':
    "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'",
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderErrorPage(title: string, message: string, status = 400): Response {
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)} — OpenCampus</title>
  <style>
    body { font: 15px/1.5 system-ui, -apple-system, sans-serif; margin: 0; padding: 2rem 1rem; background: #f8fafc; color: #0f172a; }
    main { max-width: 28rem; margin: 3rem auto; background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 1.5rem; }
    h1 { margin: 0 0 0.5rem; font-size: 1.15rem; }
    p { margin: 0; color: #475569; font-size: 0.92rem; }
  </style>
</head>
<body>
  <main>
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(message)}</p>
  </main>
</body>
</html>`;
  return new Response(html, { status, headers: SECURITY_HEADERS });
}

export interface PairingPageParams {
  userId: string;
  requestId: string;
  pollToken: string;
  code: string;
  clientName: string;
  expiresAt: number;
  denyRedirectUrl: string | null;
}

export function renderPairingPage(params: PairingPageParams): Response {
  const safeClient = escapeHtml(params.clientName);
  const safeCode = escapeHtml(params.code);
  const statusUrl = `/u/${encodeURIComponent(params.userId)}/oauth/pairing-status?requestId=${encodeURIComponent(params.requestId)}&pollToken=${encodeURIComponent(params.pollToken)}`;
  const completeUrl = `/u/${encodeURIComponent(params.userId)}/oauth/complete`;

  const clientConfigJson = JSON.stringify({
    statusUrl,
    completeUrl,
    requestId: params.requestId,
    pollToken: params.pollToken,
    denyRedirectUrl: params.denyRedirectUrl,
  }).replace(/</g, '\\u003c');

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Approve AI Access — OpenCampus</title>
  <style>
    body { font: 15px/1.5 system-ui, -apple-system, sans-serif; margin: 0; padding: 2rem 1rem; background: #f8fafc; color: #0f172a; }
    main { max-width: 28rem; margin: 3rem auto; background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 1.5rem; box-shadow: 0 1px 3px rgba(15, 23, 42, 0.06); }
    h1 { margin: 0 0 0.5rem; font-size: 1.15rem; }
    p { margin: 0.5rem 0; color: #475569; font-size: 0.92rem; }
    .code { margin: 1.25rem 0; padding: 0.9rem 1rem; text-align: center; font: 700 1.75rem/1.2 ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: 0.16em; background: #f1f5f9; border: 1px solid #cbd5e1; border-radius: 8px; color: #0f172a; }
    .status { margin-top: 1rem; padding: 0.6rem 0.75rem; border-radius: 6px; font-size: 0.85rem; background: #eff6ff; color: #1e40af; }
    .status.error { background: #fef2f2; color: #991b1b; }
  </style>
</head>
<body>
  <main>
    <h1>Approve connection to OpenCampus</h1>
    <p><strong>${safeClient}</strong> is requesting read-only access to your allowlisted Canvas courses.</p>
    <div class="code" id="pairing-code">${safeCode}</div>
    <p>Open the <strong>OpenCampus</strong> side panel in Chrome → <strong>AI access</strong>, confirm the code matches, and click <strong>Approve</strong>.</p>
    <div class="status" id="status" role="status">Waiting for approval in Chrome…</div>
  </main>
  <script>
    const cfg = ${clientConfigJson};
    const statusEl = document.getElementById('status');
    let stopped = false;

    function setStatus(text, isError) {
      statusEl.textContent = text;
      statusEl.className = isError ? 'status error' : 'status';
    }

    async function complete() {
      setStatus('Approved! Finishing sign-in…', false);
      const res = await fetch(cfg.completeUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ requestId: cfg.requestId, pollToken: cfg.pollToken }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data.redirectTo === 'string') {
        window.location.assign(data.redirectTo);
      } else {
        setStatus(data.error || 'Could not complete authorization. Please try again.', true);
      }
    }

    async function poll() {
      if (stopped) return;
      try {
        const res = await fetch(cfg.statusUrl, { headers: { Accept: 'application/json' } });
        const data = await res.json().catch(() => ({}));
        if (data.status === 'approved') {
          stopped = true;
          await complete();
          return;
        }
        if (data.status === 'denied') {
          stopped = true;
          setStatus('Access was denied in OpenCampus.', true);
          if (cfg.denyRedirectUrl) {
            setTimeout(() => window.location.assign(cfg.denyRedirectUrl), 1200);
          }
          return;
        }
        if (data.status === 'expired' || data.status === 'invalid') {
          stopped = true;
          setStatus('This pairing code expired. Start connecting again from your AI client.', true);
          return;
        }
      } catch {
        // Transient network hiccup; retry on next tick.
      }
      if (!stopped) setTimeout(poll, 1500);
    }

    setTimeout(poll, 1000);
  </script>
</body>
</html>`;

  return new Response(html, { status: 200, headers: SECURITY_HEADERS });
}
