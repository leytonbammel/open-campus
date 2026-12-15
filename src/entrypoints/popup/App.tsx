import { useEffect, useId, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import {
  fallbackCalendarErrorForReason,
  formatPopupSyncStatus,
  getEffectiveCalendarStatus,
} from '@/lib/calendar/status';
import type { CalendarActionResult, OcMessage } from '@/lib/messages';
import { requestSidepanelTab, type SidepanelTab } from '@/lib/sidepanel-nav';
import { addSite, isCanvasOriginUrl, listCustomSites, originPattern } from '@/lib/sites';
import {
  DEFAULT_CALENDAR_STATE,
  getCalendarState,
  watchCalendar,
  type CalendarState,
} from '@/lib/storage/calendar-store';
import {
  DEFAULT_MCP_SETTINGS,
  DEFAULT_MCP_STATE,
  getMcpSettings,
  getMcpState,
  watchMcp,
  type McpSettings,
  type McpState,
} from '@/lib/storage/mcp-store';
import {
  DEFAULT_SETTINGS,
  getSettings,
  updateSettings,
  watchSettings,
  type DarkMode,
  type Settings,
} from '@/lib/storage/settings';
import { applyTheme, listThemes } from '@/lib/storage/themes-store';
import { t } from '@/lib/strings';
import { resolveSlot } from '@/lib/themes/dark-mode';
import type { Theme } from '@/lib/themes/schema';

const DARK_MODE_OPTIONS: readonly DarkMode[] = ['always', 'never', 'device', 'schedule'];

interface SiteOffer {
  tabId: number;
  url: string;
  host: string;
}

function readPrefersDark(): boolean {
  return globalThis.matchMedia?.('(prefers-color-scheme: dark)')?.matches ?? false;
}

export default function App() {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [themes, setThemes] = useState<Theme[]>([]);
  const [prefersDark, setPrefersDark] = useState<boolean>(readPrefersDark);
  const [error, setError] = useState<string | null>(null);
  const [siteOffer, setSiteOffer] = useState<SiteOffer | null>(null);
  const [siteNotice, setSiteNotice] = useState<string | null>(null);
  const [calendarState, setCalendarState] = useState<CalendarState>(DEFAULT_CALENDAR_STATE);
  const [mcpSettings, setMcpSettings] = useState<McpSettings>(DEFAULT_MCP_SETTINGS);
  const [mcpState, setMcpState] = useState<McpState>(DEFAULT_MCP_STATE);
  const [hasCanvasTab, setHasCanvasTab] = useState<boolean>(true);
  const [calendarSyncing, setCalendarSyncing] = useState<boolean>(false);
  const [calendarError, setCalendarError] = useState<string | null>(null);
  const settingsRef = useRef<Settings>(DEFAULT_SETTINGS);
  const hasLiveOrLocalUpdateRef = useRef(false);
  const hasCalendarLiveUpdateRef = useRef(false);
  const writeSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const canvasTabIdRef = useRef<number | undefined>(undefined);
  const tabCheckedRef = useRef<boolean>(false);
  const siteOfferRef = useRef<SiteOffer | null>(null);
  const addingSiteRef = useRef(false);
  const darkModeSelectId = useId();
  const themingLabelId = useId();

  useEffect(() => {
    document.title = t.app.name;
  }, []);

  useEffect(() => {
    const mq = globalThis.matchMedia?.('(prefers-color-scheme: dark)');
    if (!mq?.addEventListener) return;
    const onChange = (event: MediaQueryListEvent) => setPrefersDark(event.matches);
    mq.addEventListener('change', onChange);
    const hasPendingAiApproval =
    mcpSettings.enabled &&
    mcpState.pendingApproval !== null &&
    mcpState.pendingApproval.expiresAt > Date.now();
  const showAiIndicator =
    mcpSettings.enabled &&
    (hasPendingAiApproval || mcpState.hasActiveSessions || mcpState.status === 'connected');

  return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;

    const unsubscribe = watchSettings((nextSettings) => {
      if (cancelled) return;
      hasLiveOrLocalUpdateRef.current = true;
      writeSeqRef.current += 1;
      settingsRef.current = nextSettings;
      setSettings(nextSettings);
    });

    const unsubscribeCalendar = watchCalendar((_nextSettings, nextState) => {
      if (cancelled) return;
      hasCalendarLiveUpdateRef.current = true;
      setCalendarState(nextState);
      if (nextState.lastError !== null || nextState.status === 'idle') {
        setCalendarError(null);
      }
    });

    const unsubscribeMcp = watchMcp((nextSettings, nextState) => {
      if (cancelled) return;
      setMcpSettings(nextSettings);
      setMcpState(nextState);
    });

    getSettings()
      .then((initialSettings) => {
        if (cancelled || hasLiveOrLocalUpdateRef.current) return;
        settingsRef.current = initialSettings;
        setSettings(initialSettings);
      })
      .catch(() => {
        if (!cancelled) setError(t.popup.loadError);
      });

    getCalendarState()
      .then((initialState) => {
        if (cancelled || hasCalendarLiveUpdateRef.current) return;
        setCalendarState(initialState);
      })
      .catch(() => {});

    Promise.all([getMcpSettings(), getMcpState()])
      .then(([initialMcpSettings, initialMcpState]) => {
        if (cancelled) return;
        setMcpSettings(initialMcpSettings);
        setMcpState(initialMcpState);
      })
      .catch(() => {});

    listThemes()
      .then((availableThemes) => {
        if (!cancelled) setThemes(availableThemes);
      })
      .catch(() => {
        if (!cancelled) setError(t.popup.loadError);
      });

    browser.tabs
      .query({ active: true, currentWindow: true })
      .then(async ([tab]) => {
        if (cancelled) return;
        if (tab?.id !== undefined && isCanvasOriginUrl(tab.url, [])) {
          canvasTabIdRef.current = tab.id;
          tabCheckedRef.current = true;
          return;
        }
        const customSites = await listCustomSites();
        if (cancelled) return;
        if (tab?.id !== undefined && isCanvasOriginUrl(tab.url, customSites)) {
          canvasTabIdRef.current = tab.id;
        } else if (tab?.id !== undefined && tab.url) {
          const pattern = originPattern(tab.url);
          if (pattern !== null) {
            const offer = { tabId: tab.id, url: tab.url, host: new URL(tab.url).hostname };
            siteOfferRef.current = offer;
            setSiteOffer(offer);
          }
        }
        tabCheckedRef.current = true;
      })
      .catch(() => {
        // Safe fallback: active tab unknown; handled if user tries to open side panel.
      });

    const hasPendingAiApproval =
    mcpSettings.enabled &&
    mcpState.pendingApproval !== null &&
    mcpState.pendingApproval.expiresAt > Date.now();
  const showAiIndicator =
    mcpSettings.enabled &&
    (hasPendingAiApproval || mcpState.hasActiveSessions || mcpState.status === 'connected');

  return () => {
      cancelled = true;
      mountedRef.current = false;
      unsubscribe();
      unsubscribeCalendar();
      unsubscribeMcp();
    };
  }, []);

  useEffect(() => {
    if (!calendarState.connected) return;
    let cancelled = false;
    const msg: OcMessage = { type: 'oc/calendar-has-canvas-tab' };
    void browser.runtime
      .sendMessage(msg)
      .then((reply: unknown) => {
        const res = reply as { hasCanvasTab?: unknown } | null;
        if (!cancelled && mountedRef.current && typeof res?.hasCanvasTab === 'boolean') {
          setHasCanvasTab(res.hasCanvasTab);
        }
      })
      .catch(() => {});
    const hasPendingAiApproval =
    mcpSettings.enabled &&
    mcpState.pendingApproval !== null &&
    mcpState.pendingApproval.expiresAt > Date.now();
  const showAiIndicator =
    mcpSettings.enabled &&
    (hasPendingAiApproval || mcpState.hasActiveSessions || mcpState.status === 'connected');

  return () => {
      cancelled = true;
    };
  }, [calendarState.connected]);

  const activeSlot = resolveSlot(settings.darkMode, settings.darkSchedule, new Date(), prefersDark);
  const activeThemeId = settings.themingEnabled
    ? activeSlot === 'dark'
      ? settings.darkThemeId
      : settings.lightThemeId
    : null;

  function applyOptimistic(patch: Partial<Settings>): number {
    hasLiveOrLocalUpdateRef.current = true;
    const seq = ++writeSeqRef.current;
    const next = { ...settingsRef.current, ...patch };
    settingsRef.current = next;
    setSettings(next);
    return seq;
  }

  function handleWriteError(seq: number) {
    if (!mountedRef.current) return;
    setError(t.popup.saveError);
    void getSettings()
      .then((persisted) => {
        if (!mountedRef.current || writeSeqRef.current !== seq) return;
        settingsRef.current = persisted;
        setSettings(persisted);
      })
      .catch(() => {});
  }

  function handleToggleTheming() {
    const nextEnabled = !settingsRef.current.themingEnabled;
    setError(null);
    const seq = applyOptimistic({ themingEnabled: nextEnabled });
    void updateSettings({ themingEnabled: nextEnabled }).catch(() => handleWriteError(seq));
  }

  function handleApplyTheme(themeId: string) {
    const current = settingsRef.current;
    const slot = resolveSlot(current.darkMode, current.darkSchedule, new Date(), prefersDark);
    const patch: Partial<Settings> =
      slot === 'dark'
        ? { darkThemeId: themeId, themingEnabled: true }
        : { lightThemeId: themeId, themingEnabled: true };
    setError(null);
    const seq = applyOptimistic(patch);
    void applyTheme(themeId).catch(() => handleWriteError(seq));
  }

  function handleDarkModeChange(mode: DarkMode) {
    setError(null);
    const seq = applyOptimistic({ darkMode: mode });
    void updateSettings({ darkMode: mode }).catch(() => handleWriteError(seq));
  }

  function handleOpenSidePanel(tab?: SidepanelTab) {
    setError(null);
    const tabId = canvasTabIdRef.current;
    if (tabId === undefined) {
      setError(tabCheckedRef.current ? t.popup.openSettingsCanvasOnly : t.popup.openSettingsError);
      return;
    }
    if (tab) {
      void requestSidepanelTab(tab).catch(() => {});
    }
    void browser.sidePanel
      .setOptions?.({ tabId, path: 'sidepanel.html', enabled: true })
      ?.catch(() => {});
    void browser.sidePanel
      .open({ tabId })
      .then(() => {
        window.close();
      })
      .catch(() => {
        setError(t.popup.openSettingsError);
      });
  }

  async function handleSyncNow() {
    if (calendarSyncing) return;
    setCalendarSyncing(true);
    setCalendarError(null);
    try {
      const msg: OcMessage = { type: 'oc/calendar-sync-now' };
      const reply = (await browser.runtime.sendMessage(msg)) as CalendarActionResult | null;
      const latestState = await getCalendarState().catch(() => null);
      if (!mountedRef.current) return;
      if (latestState) setCalendarState(latestState);
      if (reply && !reply.ok) {
        if (reply.reason === 'no-canvas-tab') {
          setHasCanvasTab(false);
        } else if (!latestState?.lastError) {
          setCalendarError(fallbackCalendarErrorForReason(reply.reason, false));
        }
      } else if (reply?.ok) {
        setHasCanvasTab(true);
      }
    } catch {
      if (mountedRef.current) setCalendarError(t.calendar.syncFailed);
    } finally {
      if (mountedRef.current) setCalendarSyncing(false);
    }
  }

  function handleUseOnSite() {
    const offer = siteOfferRef.current;
    if (!offer || addingSiteRef.current) return;
    addingSiteRef.current = true;
    setSiteNotice(null);
    // addSite calls permissions.request before its first await, inside this gesture.
    addSite(offer.url)
      .then((granted) => {
        if (!granted) {
          if (mountedRef.current) setSiteNotice(t.popup.siteNotEnabled);
          return;
        }
        return browser.tabs
          .reload(offer.tabId)
          .catch(() => {})
          .then(() => {
            window.close();
          });
      })
      .catch(() => {
        if (mountedRef.current) setSiteNotice(t.popup.siteNotEnabled);
      })
      .finally(() => {
        addingSiteRef.current = false;
      });
  }

  const effectiveCalendarStatus = getEffectiveCalendarStatus(calendarState);
  const isCalendarSyncing = effectiveCalendarStatus === 'syncing' || calendarSyncing;
  const needsCalendarReconnect =
    effectiveCalendarStatus === 'reconnect' || effectiveCalendarStatus === 'workspace-blocked';
  const isCalendarDisconnected = !calendarState.connected && !needsCalendarReconnect;
  const hasCalendarError = effectiveCalendarStatus === 'error' || calendarError !== null;
  const calendarStatusText = formatPopupSyncStatus(calendarState, {
    isSyncing: isCalendarSyncing,
    hasCanvasTab,
    localError: calendarError,
  });

  const hasPendingAiApproval =
    mcpSettings.enabled &&
    mcpState.pendingApproval !== null &&
    mcpState.pendingApproval.expiresAt > Date.now();
  const showAiIndicator =
    mcpSettings.enabled &&
    (hasPendingAiApproval || mcpState.hasActiveSessions || mcpState.status === 'connected');

  return (
    <main className="w-80 bg-white p-4 text-slate-900 dark:bg-slate-900 dark:text-slate-100">
      <header className="flex items-center justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-700">
        <h1 className="text-base font-semibold tracking-tight">{t.app.name}</h1>
        <div className="flex items-center gap-2">
          <span id={themingLabelId} className="text-xs font-medium text-slate-600 dark:text-slate-300">
            {t.popup.themingLabel}
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={settings.themingEnabled}
            aria-labelledby={themingLabelId}
            onClick={handleToggleTheming}
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900 ${
              settings.themingEnabled ? 'bg-sky-600' : 'bg-slate-300 dark:bg-slate-600'
            }`}
          >
            <span
              aria-hidden="true"
              className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                settings.themingEnabled ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>
      </header>

      {error && (
        <p
          role="alert"
          className="mt-3 rounded-md border border-red-200 bg-red-50 px-2.5 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/60 dark:text-red-300"
        >
          {error}
        </p>
      )}

      {siteOffer && (
        <section className="mt-3 rounded-lg border border-sky-200 bg-sky-50/70 p-2.5 dark:border-sky-900/60 dark:bg-sky-950/40">
          <p className="text-xs text-slate-700 dark:text-slate-300">{t.popup.siteOfferHint}</p>
          <p className="mt-1 truncate font-mono text-xs text-slate-900 dark:text-slate-100">{siteOffer.host}</p>
          <button
            type="button"
            onClick={handleUseOnSite}
            className="mt-2 w-full cursor-pointer rounded-md bg-sky-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-sky-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-offset-1 dark:bg-sky-500 dark:hover:bg-sky-600 dark:focus-visible:ring-offset-slate-900"
          >
            {t.popup.useOnSite}
          </button>
          {siteNotice && (
            <p role="status" className="mt-2 text-xs text-slate-600 dark:text-slate-400">
              {siteNotice}
            </p>
          )}
        </section>
      )}

      <section className="mt-3" aria-label={t.popup.themesHeading}>
        <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          {t.popup.themesHeading}
        </h2>
        <div className="grid max-h-60 grid-cols-2 gap-2 overflow-y-auto p-0.5">
          {themes.map((theme) => {
            const isCurrent = theme.id === activeThemeId;
            const previewColors = [
              theme.colors.bg0,
              theme.colors.sidebar,
              theme.colors.links,
              theme.cardPalette[0] ?? theme.colors.bg2,
            ];
            const hasPendingAiApproval =
    mcpSettings.enabled &&
    mcpState.pendingApproval !== null &&
    mcpState.pendingApproval.expiresAt > Date.now();
  const showAiIndicator =
    mcpSettings.enabled &&
    (hasPendingAiApproval || mcpState.hasActiveSessions || mcpState.status === 'connected');

  return (
              <button
                key={theme.id}
                type="button"
                aria-pressed={isCurrent}
                onClick={() => handleApplyTheme(theme.id)}
                className={`flex cursor-pointer flex-col gap-1.5 rounded-lg border p-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-offset-1 dark:focus-visible:ring-offset-slate-900 ${
                  isCurrent
                    ? 'border-sky-600 bg-sky-50/70 ring-1 ring-sky-600 dark:border-sky-400 dark:bg-sky-950/40 dark:ring-sky-400'
                    : 'border-slate-200 bg-slate-50/60 hover:border-slate-300 hover:bg-slate-100/80 dark:border-slate-700 dark:bg-slate-800/60 dark:hover:border-slate-600 dark:hover:bg-slate-800'
                }`}
              >
                <span aria-hidden="true" className="flex h-4 w-full overflow-hidden rounded border border-black/10">
                  {previewColors.map((color, index) => (
                    <span key={index} className="h-full flex-1" style={{ backgroundColor: color }} />
                  ))}
                </span>
                <span className="truncate text-xs font-medium">{theme.name}</span>
                {theme.font !== null && (
                  <span
                    title={t.themes.googleFontHint}
                    className="truncate text-[10px] text-slate-600 dark:text-slate-300"
                  >
                    {t.themes.googleFontBadge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </section>

      <div className="mt-4 flex items-center justify-between gap-3">
        <label htmlFor={darkModeSelectId} className="text-xs font-medium text-slate-700 dark:text-slate-300">
          {t.popup.darkModeLabel}
        </label>
        <select
          id={darkModeSelectId}
          value={settings.darkMode}
          onChange={(e) => handleDarkModeChange(e.target.value as DarkMode)}
          className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
        >
          {DARK_MODE_OPTIONS.map((mode) => (
            <option key={mode} value={mode}>
              {t.popup.darkModeOptions[mode]}
            </option>
          ))}
        </select>
      </div>

      <div className="mt-4 flex items-center justify-between gap-2 border-t border-slate-200 pt-3 dark:border-slate-700">
        {isCalendarDisconnected ? (
          <>
            <span className="text-xs text-slate-600 dark:text-slate-400">{t.calendar.heading}</span>
            <button
              type="button"
              onClick={() => handleOpenSidePanel('calendar')}
              className="shrink-0 cursor-pointer rounded-md border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-offset-1 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 dark:focus-visible:ring-offset-slate-900"
            >
              {t.calendar.connectButton}
            </button>
          </>
        ) : needsCalendarReconnect ? (
          <>
            <p
              className={`min-w-0 flex-1 text-xs ${
                effectiveCalendarStatus === 'workspace-blocked'
                  ? 'text-red-700 dark:text-red-300'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {effectiveCalendarStatus === 'workspace-blocked' ? calendarStatusText : t.calendar.heading}
            </p>
            <button
              type="button"
              onClick={() => handleOpenSidePanel('calendar')}
              className="shrink-0 cursor-pointer rounded-md bg-sky-600 px-2.5 py-1 text-xs font-medium text-white transition-colors hover:bg-sky-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-offset-1 dark:bg-sky-500 dark:hover:bg-sky-400 dark:focus-visible:ring-offset-slate-900"
            >
              {t.calendar.reconnectButton}
            </button>
          </>
        ) : (
          <>
            <p
              className={`min-w-0 flex-1 text-xs ${
                hasCalendarError
                  ? 'text-red-700 dark:text-red-300'
                  : 'truncate text-slate-600 dark:text-slate-400'
              }`}
            >
              {calendarStatusText}
            </p>
            <button
              type="button"
              disabled={isCalendarSyncing}
              onClick={() => void handleSyncNow()}
              className="shrink-0 cursor-pointer rounded-md border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 dark:focus-visible:ring-offset-slate-900"
            >
              {t.calendar.syncNow}
            </button>
          </>
        )}
      </div>

      {showAiIndicator && (
        <div
          role="status"
          className={`mt-3 flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs ${
            hasPendingAiApproval
              ? 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200'
              : 'border-sky-200 bg-sky-50 text-sky-900 dark:border-sky-900/70 dark:bg-sky-950/50 dark:text-sky-200'
          }`}
        >
          <span className="font-medium">
            {hasPendingAiApproval ? t.popup.aiAccessPending : t.popup.aiAccessActive}
          </span>
          <button
            type="button"
            onClick={() => handleOpenSidePanel('aiAccess')}
            className="shrink-0 cursor-pointer rounded-md border border-current/25 bg-white/70 px-2 py-0.5 text-[11px] font-medium hover:bg-white dark:bg-slate-900/50 dark:hover:bg-slate-900"
          >
            {t.popup.aiAccessManage}
          </button>
        </div>
      )}

      <footer className="mt-3 border-t border-slate-200 pt-3 dark:border-slate-700">
        <button
          type="button"
          onClick={() => handleOpenSidePanel()}
          className="w-full cursor-pointer rounded-md border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-offset-1 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 dark:focus-visible:ring-offset-slate-900"
        >
          {t.popup.allSettings}
        </button>
      </footer>
    </main>
  );
}
