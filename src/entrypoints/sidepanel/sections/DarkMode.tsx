import { useEffect, useId, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import {
  DEFAULT_SETTINGS,
  getSettings,
  updateSettings,
  watchSettings,
  type DarkMode,
  type Settings,
} from '@/lib/storage/settings';
import { listThemes } from '@/lib/storage/themes-store';
import { t } from '@/lib/strings';
import { isValidTime } from '@/lib/themes/dark-mode';
import type { Theme } from '@/lib/themes/schema';

const DARK_MODE_OPTIONS: readonly DarkMode[] = ['always', 'never', 'device', 'schedule'];

export default function DarkModeSection() {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [themes, setThemes] = useState<Theme[]>([]);
  const [scheduleStart, setScheduleStart] = useState<string>(DEFAULT_SETTINGS.darkSchedule.start);
  const [scheduleEnd, setScheduleEnd] = useState<string>(DEFAULT_SETTINGS.darkSchedule.end);
  const [startError, setStartError] = useState<string | null>(null);
  const [endError, setEndError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const settingsRef = useRef<Settings>(DEFAULT_SETTINGS);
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

    const syncFromSettings = (next: Settings) => {
      settingsRef.current = next;
      setSettings(next);
      setScheduleStart(next.darkSchedule.start);
      setScheduleEnd(next.darkSchedule.end);
      setStartError(null);
      setEndError(null);
    };

    const unsubscribeSettings = watchSettings((nextSettings) => {
      if (cancelled) return;
      hasLiveOrLocalUpdateRef.current = true;
      writeSeqRef.current += 1;
      syncFromSettings(nextSettings);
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
        syncFromSettings(initialSettings);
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
    };
  }, []);

  function commitPatch(patch: Partial<Settings>) {
    setError(null);
    hasLiveOrLocalUpdateRef.current = true;
    const seq = ++writeSeqRef.current;
    const next: Settings = { ...settingsRef.current, ...patch };
    settingsRef.current = next;
    setSettings(next);

    void updateSettings(patch).catch(() => {
      if (!mountedRef.current) return;
      setError(t.darkMode.saveError);
      void getSettings()
        .then((persisted) => {
          if (!mountedRef.current || writeSeqRef.current !== seq) return;
          settingsRef.current = persisted;
          setSettings(persisted);
          setScheduleStart(persisted.darkSchedule.start);
          setScheduleEnd(persisted.darkSchedule.end);
        })
        .catch(() => {});
    });
  }

  function handleScheduleChange(field: 'start' | 'end', value: string) {
    if (field === 'start') {
      setScheduleStart(value);
      if (!isValidTime(value)) {
        setStartError(t.darkMode.invalidTime);
        return;
      }
      setStartError(null);
      const other = isValidTime(scheduleEnd) ? scheduleEnd : settingsRef.current.darkSchedule.end;
      if (isValidTime(other)) {
        commitPatch({ darkSchedule: { start: value, end: other } });
      }
    } else {
      setScheduleEnd(value);
      if (!isValidTime(value)) {
        setEndError(t.darkMode.invalidTime);
        return;
      }
      setEndError(null);
      const other = isValidTime(scheduleStart)
        ? scheduleStart
        : settingsRef.current.darkSchedule.start;
      if (isValidTime(other)) {
        commitPatch({ darkSchedule: { start: other, end: value } });
      }
    }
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
                  onChange={(e) => handleScheduleChange('start', e.target.value)}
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
                  onChange={(e) => handleScheduleChange('end', e.target.value)}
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
