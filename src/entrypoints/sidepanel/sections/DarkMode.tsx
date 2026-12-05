import { useEffect, useId, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import {
  DEFAULT_SETTINGS,
  getSettings,
  updateSettings,
  watchSettings,
  type DarkMode,
  type Schedule,
  type Settings,
} from '@/lib/storage/settings';
import { listThemes } from '@/lib/storage/themes-store';
import { t } from '@/lib/strings';
import { isValidTime } from '@/lib/themes/dark-mode';
import type { Theme } from '@/lib/themes/schema';

const DARK_MODE_OPTIONS: readonly DarkMode[] = ['always', 'never', 'device', 'schedule'];
const DEBOUNCE_MS = 400;

export default function DarkModeSection() {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [themes, setThemes] = useState<Theme[]>([]);
  const [scheduleStart, setScheduleStart] = useState<string>(DEFAULT_SETTINGS.darkSchedule.start);
  const [scheduleEnd, setScheduleEnd] = useState<string>(DEFAULT_SETTINGS.darkSchedule.end);
  const [startError, setStartError] = useState<string | null>(null);
  const [endError, setEndError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const settingsRef = useRef<Settings>(DEFAULT_SETTINGS);
  const scheduleStartRef = useRef<string>(DEFAULT_SETTINGS.darkSchedule.start);
  const scheduleEndRef = useRef<string>(DEFAULT_SETTINGS.darkSchedule.end);
  const dirtyStartRef = useRef(false);
  const dirtyEndRef = useRef(false);
  const pendingScheduleRef = useRef<Schedule | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightWritesRef = useRef(0);
  const hasLiveOrLocalUpdateRef = useRef(false);
  const writeSeqRef = useRef(0);
  const listSeqRef = useRef(0);
  const mountedRef = useRef(true);

  const headingId = useId();
  const lightThemeId = useId();
  const darkThemeId = useId();
  const modeSelectId = useId();
  const startTimeId = useId();
  const endTimeId = useId();
  const startErrorId = useId();
  const endErrorId = useId();

  function syncDraftsFromSettings(next: Settings) {
    if (!dirtyStartRef.current) {
      scheduleStartRef.current = next.darkSchedule.start;
      setScheduleStart(next.darkSchedule.start);
      setStartError(null);
    }
    if (!dirtyEndRef.current) {
      scheduleEndRef.current = next.darkSchedule.end;
      setScheduleEnd(next.darkSchedule.end);
      setEndError(null);
    }
  }

  function clearDebounceTimer() {
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }

  function commitPatch(patch: Partial<Settings>) {
    if (mountedRef.current) setError(null);
    hasLiveOrLocalUpdateRef.current = true;
    const seq = ++writeSeqRef.current;
    inFlightWritesRef.current += 1;
    const next: Settings = { ...settingsRef.current, ...patch };
    settingsRef.current = next;
    if (mountedRef.current) setSettings(next);

    void updateSettings(patch)
      .then((persisted) => {
        inFlightWritesRef.current = Math.max(0, inFlightWritesRef.current - 1);
        if (!mountedRef.current || inFlightWritesRef.current > 0 || writeSeqRef.current !== seq) {
          return;
        }
        settingsRef.current = persisted;
        setSettings(persisted);
        syncDraftsFromSettings(persisted);
      })
      .catch(() => {
        inFlightWritesRef.current = Math.max(0, inFlightWritesRef.current - 1);
        if (!mountedRef.current) return;
        setError(t.darkMode.saveError);
        if (inFlightWritesRef.current > 0 || writeSeqRef.current !== seq) return;
        void getSettings()
          .then((persisted) => {
            if (!mountedRef.current || inFlightWritesRef.current > 0 || writeSeqRef.current !== seq) {
              return;
            }
            settingsRef.current = persisted;
            setSettings(persisted);
            syncDraftsFromSettings(persisted);
          })
          .catch(() => {});
      });
  }

  function flushPendingSchedule() {
    clearDebounceTimer();
    const pending = pendingScheduleRef.current;
    if (!pending) return;
    pendingScheduleRef.current = null;
    commitPatch({ darkSchedule: pending });
  }

  function scheduleFlush() {
    clearDebounceTimer();
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      flushPendingSchedule();
    }, DEBOUNCE_MS);
  }

  const flushOnUnmountRef = useRef(flushPendingSchedule);
  flushOnUnmountRef.current = flushPendingSchedule;

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;

    const refreshThemes = () => {
      const seq = ++listSeqRef.current;
      listThemes()
        .then((next) => {
          if (!cancelled && listSeqRef.current === seq) setThemes(next);
        })
        .catch(() => {
          if (!cancelled && listSeqRef.current === seq) setError(t.darkMode.loadError);
        });
    };

    const unsubscribeSettings = watchSettings((nextSettings) => {
      if (cancelled || inFlightWritesRef.current > 0) return;
      hasLiveOrLocalUpdateRef.current = true;
      writeSeqRef.current += 1;
      settingsRef.current = nextSettings;
      setSettings(nextSettings);
      syncDraftsFromSettings(nextSettings);
    });

    const onLocalStorageChanged = (changes: Record<string, unknown>, area: string) => {
      if (area === 'local' && 'savedThemes' in changes) {
        refreshThemes();
      }
    };
    browser.storage.onChanged.addListener(onLocalStorageChanged);

    getSettings()
      .then((initialSettings) => {
        if (cancelled || hasLiveOrLocalUpdateRef.current) return;
        settingsRef.current = initialSettings;
        setSettings(initialSettings);
        syncDraftsFromSettings(initialSettings);
      })
      .catch(() => {
        if (!cancelled) setError(t.darkMode.loadError);
      });

    refreshThemes();

    return () => {
      cancelled = true;
      mountedRef.current = false;
      unsubscribeSettings();
      browser.storage.onChanged.removeListener(onLocalStorageChanged);
      flushOnUnmountRef.current();
    };
  }, []);

  function handleScheduleChange(field: 'start' | 'end', value: string) {
    if (field === 'start') {
      dirtyStartRef.current = true;
      scheduleStartRef.current = value;
      setScheduleStart(value);
      if (isValidTime(value)) {
        setStartError(null);
        const other = isValidTime(scheduleEndRef.current)
          ? scheduleEndRef.current
          : settingsRef.current.darkSchedule.end;
        if (isValidTime(other)) {
          pendingScheduleRef.current = { start: value, end: other };
          scheduleFlush();
        }
      } else {
        pendingScheduleRef.current = null;
        clearDebounceTimer();
      }
    } else {
      dirtyEndRef.current = true;
      scheduleEndRef.current = value;
      setScheduleEnd(value);
      if (isValidTime(value)) {
        setEndError(null);
        const other = isValidTime(scheduleStartRef.current)
          ? scheduleStartRef.current
          : settingsRef.current.darkSchedule.start;
        if (isValidTime(other)) {
          pendingScheduleRef.current = { start: other, end: value };
          scheduleFlush();
        }
      } else {
        pendingScheduleRef.current = null;
        clearDebounceTimer();
      }
    }
  }

  function handleScheduleBlur(field: 'start' | 'end') {
    const value = field === 'start' ? scheduleStartRef.current : scheduleEndRef.current;
    if (!isValidTime(value)) {
      if (field === 'start') setStartError(t.darkMode.invalidTime);
      else setEndError(t.darkMode.invalidTime);
      return;
    }
    if (field === 'start') {
      dirtyStartRef.current = false;
      setStartError(null);
    } else {
      dirtyEndRef.current = false;
      setEndError(null);
    }
    flushPendingSchedule();
  }

  return (
    <section aria-labelledby={headingId} className="space-y-4">
      <h2 id={headingId} className="text-sm font-semibold text-slate-900 dark:text-slate-100">
        {t.darkMode.heading}
      </h2>

      {error && (
        <p
          role="alert"
          className="rounded-md border border-red-200 bg-red-50 px-2.5 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/60 dark:text-red-300"
        >
          {error}
        </p>
      )}

      <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/50 p-3 dark:border-slate-700 dark:bg-slate-800/50">
        <div className="space-y-1">
          <label
            htmlFor={lightThemeId}
            className="block text-xs font-medium text-slate-700 dark:text-slate-300"
          >
            {t.darkMode.lightThemeLabel}
          </label>
          <select
            id={lightThemeId}
            value={settings.lightThemeId}
            onChange={(e) => commitPatch({ lightThemeId: e.target.value })}
            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
          >
            {themes.map((theme) => (
              <option key={theme.id} value={theme.id}>
                {theme.name}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label
            htmlFor={darkThemeId}
            className="block text-xs font-medium text-slate-700 dark:text-slate-300"
          >
            {t.darkMode.darkThemeLabel}
          </label>
          <select
            id={darkThemeId}
            value={settings.darkThemeId}
            onChange={(e) => commitPatch({ darkThemeId: e.target.value })}
            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
          >
            {themes.map((theme) => (
              <option key={theme.id} value={theme.id}>
                {theme.name}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label
            htmlFor={modeSelectId}
            className="block text-xs font-medium text-slate-700 dark:text-slate-300"
          >
            {t.darkMode.modeLabel}
          </label>
          <select
            id={modeSelectId}
            value={settings.darkMode}
            onChange={(e) => commitPatch({ darkMode: e.target.value as DarkMode })}
            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
          >
            {DARK_MODE_OPTIONS.map((mode) => (
              <option key={mode} value={mode}>
                {t.darkMode.modeOptions[mode]}
              </option>
            ))}
          </select>
        </div>

        {settings.darkMode === 'schedule' && (
          <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-700">
            <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              {t.darkMode.scheduleHeading}
            </h3>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label
                  htmlFor={startTimeId}
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  {t.darkMode.scheduleStartLabel}
                </label>
                <input
                  id={startTimeId}
                  type="time"
                  value={scheduleStart}
                  onFocus={() => {
                    dirtyStartRef.current = true;
                  }}
                  onChange={(e) => handleScheduleChange('start', e.target.value)}
                  onBlur={() => handleScheduleBlur('start')}
                  aria-invalid={startError ? 'true' : undefined}
                  aria-describedby={startError ? startErrorId : undefined}
                  className={`w-full rounded-md border bg-white px-2 py-1 text-xs text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:bg-slate-900 dark:text-slate-100 ${
                    startError
                      ? 'border-red-500 dark:border-red-400'
                      : 'border-slate-300 dark:border-slate-600'
                  }`}
                />
                {startError && (
                  <p id={startErrorId} role="alert" className="text-[11px] text-red-700 dark:text-red-300">
                    {startError}
                  </p>
                )}
              </div>

              <div className="space-y-1">
                <label
                  htmlFor={endTimeId}
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  {t.darkMode.scheduleEndLabel}
                </label>
                <input
                  id={endTimeId}
                  type="time"
                  value={scheduleEnd}
                  onFocus={() => {
                    dirtyEndRef.current = true;
                  }}
                  onChange={(e) => handleScheduleChange('end', e.target.value)}
                  onBlur={() => handleScheduleBlur('end')}
                  aria-invalid={endError ? 'true' : undefined}
                  aria-describedby={endError ? endErrorId : undefined}
                  className={`w-full rounded-md border bg-white px-2 py-1 text-xs text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:bg-slate-900 dark:text-slate-100 ${
                    endError
                      ? 'border-red-500 dark:border-red-400'
                      : 'border-slate-300 dark:border-slate-600'
                  }`}
                />
                {endError && (
                  <p id={endErrorId} role="alert" className="text-[11px] text-red-700 dark:text-red-300">
                    {endError}
                  </p>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
