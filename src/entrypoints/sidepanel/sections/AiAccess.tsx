import { useEffect, useId, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import type { McpActionResult, McpStatusReply, OcMessage } from '@/lib/messages';
import { readKnownCourses } from '@/lib/storage/known-courses';
import {
  DEFAULT_MCP_SETTINGS,
  DEFAULT_MCP_STATE,
  mcpCourseKey,
  watchMcp,
  type McpSettings,
  type McpState,
} from '@/lib/storage/mcp-store';
import { t } from '@/lib/strings';

interface CourseEntry {
  key: string;
  origin: string;
  hostname: string;
  courseId: string;
  label: string;
}

function hostnameOf(origin: string): string {
  try {
    return new URL(origin).hostname || origin;
  } catch {
    return origin;
  }
}

export default function AiAccessSection() {
  const [settings, setSettings] = useState<McpSettings>(DEFAULT_MCP_SETTINGS);
  const [state, setState] = useState<McpState>(DEFAULT_MCP_STATE);
  const [connectorUrl, setConnectorUrl] = useState<string | null>(null);
  const [configured, setConfigured] = useState<boolean>(true);
  const [knownCourseMap, setKnownCourseMap] = useState<Record<string, Array<{ courseId: string; label: string }>>>({});
  const [busy, setBusy] = useState<'toggle' | 'approve' | 'revoke' | 'refresh' | null>(null);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const headingId = useId();
  const enableLabelId = useId();
  const connectorInputId = useId();

  async function loadStatus() {
    try {
      const msg: OcMessage = { type: 'oc/mcp-status' };
      const reply = (await browser.runtime.sendMessage(msg)) as McpStatusReply | null | undefined;
      if (!mountedRef.current || !reply) return;
      setSettings(reply.settings);
      setState(reply.state);
      setConnectorUrl(reply.connectorUrl);
      setConfigured(reply.configured);
    } catch {
      if (mountedRef.current) setError(t.aiAccess.loadError);
    }
  }

  async function loadFallbackKnownCourses() {
    try {
      const groups = await readKnownCourses();
      if (!mountedRef.current) return;
      const map: Record<string, Array<{ courseId: string; label: string }>> = {};
      for (const group of groups) {
        map[group.origin] = group.courses.map((c) => ({ courseId: c.id, label: c.name }));
      }
      setKnownCourseMap(map);
    } catch {
      // Optional fallback for course labels.
    }
  }

  useEffect(() => {
    mountedRef.current = true;
    const unsubscribe = watchMcp((nextSettings, nextState) => {
      if (!mountedRef.current) return;
      setSettings(nextSettings);
      setState(nextState);
    });

    void loadStatus();
    void loadFallbackKnownCourses();

    return () => {
      mountedRef.current = false;
      unsubscribe();
    };
  }, []);

  async function handleToggleEnabled() {
    if (busy !== null) return;
    const nextEnabled = !settings.enabled;
    setBusy('toggle');
    setError(null);
    setNotice(null);
    try {
      const msg: OcMessage = { type: 'oc/mcp-set-enabled', enabled: nextEnabled };
      const reply = (await browser.runtime.sendMessage(msg)) as McpActionResult | null | undefined;
      if (!mountedRef.current) return;
      if (reply && !reply.ok) {
        setError(reply.error);
      }
      await loadStatus();
    } catch {
      if (mountedRef.current) setError(t.aiAccess.actionError);
    } finally {
      if (mountedRef.current) setBusy(null);
    }
  }

  async function handleApproval(approve: boolean) {
    const pending = state.pendingApproval;
    if (!pending || busy !== null) return;
    setBusy('approve');
    setError(null);
    setNotice(null);
    try {
      const msg: OcMessage = {
        type: 'oc/mcp-approve',
        requestId: pending.requestId,
        approve,
      };
      const reply = (await browser.runtime.sendMessage(msg)) as McpActionResult | null | undefined;
      if (!mountedRef.current) return;
      if (reply && !reply.ok) {
        setError(reply.error);
      }
      await loadStatus();
    } catch {
      if (mountedRef.current) setError(t.aiAccess.actionError);
    } finally {
      if (mountedRef.current) setBusy(null);
    }
  }

  async function handleRevokeAll() {
    if (busy !== null) return;
    setBusy('revoke');
    setError(null);
    setNotice(null);
    try {
      const msg: OcMessage = { type: 'oc/mcp-revoke-all' };
      const reply = (await browser.runtime.sendMessage(msg)) as McpActionResult | null | undefined;
      if (!mountedRef.current) return;
      if (reply && !reply.ok) {
        setError(reply.error);
      } else {
        setNotice(t.aiAccess.disconnectedAllNotice);
      }
      await loadStatus();
    } catch {
      if (mountedRef.current) setError(t.aiAccess.actionError);
    } finally {
      if (mountedRef.current) setBusy(null);
    }
  }

  async function handleRefreshCourses() {
    if (busy !== null) return;
    setBusy('refresh');
    setError(null);
    try {
      const msg: OcMessage = { type: 'oc/mcp-refresh-courses' };
      const reply = (await browser.runtime.sendMessage(msg)) as McpActionResult | null | undefined;
      if (!mountedRef.current) return;
      if (reply && !reply.ok) setError(reply.error);
      await loadStatus();
      await loadFallbackKnownCourses();
    } catch {
      if (mountedRef.current) setError(t.aiAccess.actionError);
    } finally {
      if (mountedRef.current) setBusy(null);
    }
  }

  async function commitAllowlist(nextAllowed: Record<string, true>) {
    setError(null);
    setSettings((prev) => ({ ...prev, allowlistInitialized: true, allowedCourses: nextAllowed }));
    try {
      const msg: OcMessage = { type: 'oc/mcp-set-allowlist', allowedCourses: nextAllowed };
      const reply = (await browser.runtime.sendMessage(msg)) as McpActionResult | null | undefined;
      if (mountedRef.current && reply && !reply.ok) {
        setError(reply.error);
        await loadStatus();
      }
    } catch {
      if (mountedRef.current) {
        setError(t.aiAccess.actionError);
        await loadStatus();
      }
    }
  }

  async function handleCopyUrl() {
    if (!connectorUrl) return;
    try {
      await navigator.clipboard.writeText(connectorUrl);
      if (mountedRef.current) {
        setCopyState('copied');
        setTimeout(() => {
          if (mountedRef.current) setCopyState('idle');
        }, 2000);
      }
    } catch {
      if (mountedRef.current) setCopyState('failed');
    }
  }

  // Merge courses discovered via live refresh with knownCourses fallback per origin.
  const allOrigins = new Set<string>([
    ...settings.knownOrigins.map((o) => o.origin),
    ...Object.keys(state.coursesByOrigin),
    ...Object.keys(knownCourseMap),
  ]);
  const courseEntries: CourseEntry[] = [];
  for (const origin of allOrigins) {
    const hostname = hostnameOf(origin);
    const seen = new Set<string>();
    const live = state.coursesByOrigin[origin] ?? [];
    for (const c of live) {
      if (seen.has(c.courseId)) continue;
      seen.add(c.courseId);
      courseEntries.push({
        key: mcpCourseKey(origin, c.courseId),
        origin,
        hostname,
        courseId: c.courseId,
        label: c.courseCode ? `${c.courseCode} — ${c.name}` : c.name,
      });
    }
    for (const c of knownCourseMap[origin] ?? []) {
      if (seen.has(c.courseId)) continue;
      seen.add(c.courseId);
      courseEntries.push({
        key: mcpCourseKey(origin, c.courseId),
        origin,
        hostname,
        courseId: c.courseId,
        label: c.label,
      });
    }
  }

  const allowedCount = Object.keys(settings.allowedCourses).length;
  const pendingApproval =
    state.pendingApproval && state.pendingApproval.expiresAt > Date.now()
      ? state.pendingApproval
      : null;

  const sessionSummary =
    state.activeSessionCount === 0
      ? t.aiAccess.sessionsNone
      : state.activeSessionCount === 1
        ? t.aiAccess.sessionsOne
        : `${state.activeSessionCount} ${t.aiAccess.sessionsManySuffix}`;

  const statusTone =
    state.status === 'connected'
      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
      : state.status === 'error'
        ? 'bg-red-100 text-red-800 dark:bg-red-950/70 dark:text-red-300'
        : state.status === 'connecting' || state.status === 'reconnecting' || state.status === 'registering'
          ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
          : 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-300';

  return (
    <section aria-labelledby={headingId} className="space-y-4">
      <div className="space-y-1">
        <h2 id={headingId} className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          {t.aiAccess.heading}
        </h2>
        <p className="text-xs text-slate-600 dark:text-slate-400">{t.aiAccess.intro}</p>
      </div>

      {!configured && (
        <p
          role="status"
          className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-2 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/60 dark:text-amber-200"
        >
          {t.aiAccess.notConfigured}
        </p>
      )}

      {notice && (
        <p
          role="status"
          className="rounded-md border border-sky-200 bg-sky-50 px-2.5 py-2 text-xs text-sky-800 dark:border-sky-900/60 dark:bg-sky-950/60 dark:text-sky-200"
        >
          {notice}
        </p>
      )}

      {(error || state.lastError) && (
        <p
          role="alert"
          className="rounded-md border border-red-200 bg-red-50 px-2.5 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/60 dark:text-red-300"
        >
          {error ?? state.lastError}
        </p>
      )}

      <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/50 p-3 dark:border-slate-700 dark:bg-slate-800/50">
        <div className="flex items-center justify-between gap-3">
          <span id={enableLabelId} className="text-xs font-medium text-slate-800 dark:text-slate-200">
            {t.aiAccess.enableLabel}
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={settings.enabled}
            aria-labelledby={enableLabelId}
            disabled={!configured || busy === 'toggle'}
            onClick={() => void handleToggleEnabled()}
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 dark:focus-visible:ring-offset-slate-900 ${
              settings.enabled ? 'bg-sky-600' : 'bg-slate-300 dark:bg-slate-600'
            }`}
          >
            <span
              aria-hidden="true"
              className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                settings.enabled ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2.5 text-xs dark:border-slate-700">
          <div className="flex items-center gap-2">
            <span className="text-slate-600 dark:text-slate-400">{t.aiAccess.statusLabel}:</span>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${statusTone}`}>
              {t.aiAccess.statuses[state.status]}
            </span>
          </div>
          <span className="text-[11px] text-slate-600 dark:text-slate-400">{sessionSummary}</span>
        </div>
      </div>

      {pendingApproval && (
        <div
          role="region"
          aria-label={t.aiAccess.pendingHeading}
          className="space-y-2.5 rounded-lg border-2 border-amber-400 bg-amber-50/90 p-3 dark:border-amber-500/80 dark:bg-amber-950/50"
        >
          <p className="text-xs font-semibold text-amber-950 dark:text-amber-100">
            {t.aiAccess.pendingHeading}
          </p>
          <p className="text-xs text-amber-900 dark:text-amber-200">
            {t.aiAccess.pendingBodyPrefix}{' '}
            <strong className="font-semibold">{pendingApproval.clientName}</strong>:
          </p>
          <p className="rounded-md bg-white px-3 py-2 text-center font-mono text-lg font-bold tracking-widest text-slate-900 dark:bg-slate-900 dark:text-slate-100">
            {pendingApproval.code}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy === 'approve'}
              onClick={() => void handleApproval(true)}
              className="flex-1 cursor-pointer rounded-md bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-sky-500 dark:hover:bg-sky-400"
            >
              {t.aiAccess.approveButton}
            </button>
            <button
              type="button"
              disabled={busy === 'approve'}
              onClick={() => void handleApproval(false)}
              className="flex-1 cursor-pointer rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
            >
              {t.aiAccess.denyButton}
            </button>
          </div>
        </div>
      )}

      {settings.enabled && connectorUrl && (
        <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/50 p-3 dark:border-slate-700 dark:bg-slate-800/50">
          <label
            htmlFor={connectorInputId}
            className="block text-xs font-medium text-slate-800 dark:text-slate-200"
          >
            {t.aiAccess.connectorUrlHeading}
          </label>
          <p className="text-[11px] text-slate-600 dark:text-slate-400">{t.aiAccess.connectorUrlHint}</p>
          <div className="flex items-center gap-1.5">
            <input
              id={connectorInputId}
              type="text"
              readOnly
              value={connectorUrl}
              onFocus={(e) => e.currentTarget.select()}
              className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono text-[11px] text-slate-900 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
            />
            <button
              type="button"
              onClick={() => void handleCopyUrl()}
              className="shrink-0 cursor-pointer rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
            >
              {copyState === 'copied' ? t.aiAccess.copied : t.aiAccess.copyUrl}
            </button>
          </div>
          {copyState === 'failed' && (
            <p className="text-[11px] text-amber-700 dark:text-amber-300">{t.aiAccess.copyFailed}</p>
          )}
        </div>
      )}

      <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/50 p-3 dark:border-slate-700 dark:bg-slate-800/50">
        <h3 className="text-xs font-medium text-slate-800 dark:text-slate-200">
          {t.aiAccess.originsHeading}
        </h3>
        {settings.knownOrigins.length === 0 ? (
          <p className="text-xs text-slate-600 dark:text-slate-400">{t.aiAccess.originsEmpty}</p>
        ) : (
          <ul className="space-y-1 text-xs">
            {settings.knownOrigins.map((entry, idx) => (
              <li
                key={entry.origin}
                className="flex items-center justify-between gap-2 rounded bg-white px-2 py-1 font-mono text-[11px] text-slate-800 dark:bg-slate-900 dark:text-slate-200"
              >
                <span className="truncate">{hostnameOf(entry.origin)}</span>
                {idx === 0 && (
                  <span className="shrink-0 rounded bg-sky-100 px-1.5 py-0.5 font-sans text-[10px] font-medium text-sky-800 dark:bg-sky-950/70 dark:text-sky-300">
                    {t.aiAccess.originsDefaultBadge}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/50 p-3 dark:border-slate-700 dark:bg-slate-800/50">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-medium text-slate-800 dark:text-slate-200">
            {t.aiAccess.allowlistHeading}
          </h3>
          <button
            type="button"
            disabled={busy === 'refresh'}
            onClick={() => void handleRefreshCourses()}
            className="cursor-pointer rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
          >
            {busy === 'refresh' ? t.aiAccess.refreshingCourses : t.aiAccess.refreshCourses}
          </button>
        </div>
        <p className="text-[11px] text-slate-600 dark:text-slate-400">{t.aiAccess.allowlistHint}</p>

        {courseEntries.length === 0 ? (
          <p className="text-xs text-slate-600 dark:text-slate-400">{t.aiAccess.emptyCourses}</p>
        ) : (
          <>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const all: Record<string, true> = {};
                  for (const entry of courseEntries) all[entry.key] = true;
                  void commitAllowlist(all);
                }}
                className="cursor-pointer text-[11px] font-medium text-sky-700 hover:underline dark:text-sky-400"
              >
                {t.aiAccess.selectAll}
              </button>
              <span className="text-slate-300 dark:text-slate-600">·</span>
              <button
                type="button"
                onClick={() => void commitAllowlist({})}
                className="cursor-pointer text-[11px] font-medium text-slate-600 hover:underline dark:text-slate-400"
              >
                {t.aiAccess.clearAll}
              </button>
            </div>
            <div className="space-y-1.5">
              {courseEntries.map((entry) => {
                const checked = settings.allowedCourses[entry.key] === true;
                return (
                  <label
                    key={entry.key}
                    className="flex cursor-pointer items-center gap-2 text-xs text-slate-800 dark:text-slate-200"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => {
                        const next = { ...settings.allowedCourses };
                        if (checked) delete next[entry.key];
                        else next[entry.key] = true;
                        void commitAllowlist(next);
                      }}
                      className="rounded border-slate-300 text-sky-600 focus-visible:ring-sky-600 dark:border-slate-600"
                    />
                    <span className="min-w-0 truncate">{entry.label}</span>
                  </label>
                );
              })}
            </div>
            {settings.enabled && allowedCount === 0 && (
              <p className="text-[11px] text-amber-700 dark:text-amber-300">
                {t.aiAccess.noneSelectedWarning}
              </p>
            )}
          </>
        )}
      </div>

      {connectorUrl && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/50 p-3 dark:border-slate-700 dark:bg-slate-800/50">
          <span className="text-xs text-slate-700 dark:text-slate-300">{sessionSummary}</span>
          <button
            type="button"
            disabled={busy === 'revoke'}
            onClick={() => void handleRevokeAll()}
            className="shrink-0 cursor-pointer rounded-md border border-red-300 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600 disabled:cursor-not-allowed disabled:opacity-50 dark:border-red-900/70 dark:bg-slate-900 dark:text-red-300 dark:hover:bg-red-950/50"
          >
            {busy === 'revoke' ? t.aiAccess.disconnectingAll : t.aiAccess.disconnectAll}
          </button>
        </div>
      )}

      <p className="rounded-lg border border-slate-200 bg-white p-3 text-[11px] text-slate-600 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-400">
        {t.aiAccess.privacyNote}
      </p>
    </section>
  );
}
