import { useEffect, useId, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import {
  MAX_REMINDER_MINUTES,
  MAX_REMINDERS,
  MAX_WINDOW_WEEKS,
  MIN_WINDOW_WEEKS,
} from '@/lib/calendar/config';
import type { CalendarActionResult, CalendarErrorReason, OcMessage } from '@/lib/messages';
import {
  courseKey,
  DEFAULT_CALENDAR_SETTINGS,
  DEFAULT_CALENDAR_STATE,
  getCalendarSettings,
  getCalendarState,
  isSyncStale,
  updateCalendarSettings,
  watchCalendar,
  type CalendarSettings,
  type CalendarState,
} from '@/lib/storage/calendar-store';
import { t } from '@/lib/strings';

const MINUTES_PER_HOUR = 60;
const MINUTES_PER_DAY = 1440;
const MINUTES_PER_WEEK = 10080;

const WINDOW_WEEK_OPTIONS: readonly number[] = Array.from(
  { length: MAX_WINDOW_WEEKS - MIN_WINDOW_WEEKS + 1 },
  (_, i) => MIN_WINDOW_WEEKS + i,
);

const REMINDER_UNIT_OPTIONS = [
  { value: '1', label: t.calendar.reminderUnits.minutes },
  { value: String(MINUTES_PER_HOUR), label: t.calendar.reminderUnits.hours },
  { value: String(MINUTES_PER_DAY), label: t.calendar.reminderUnits.days },
  { value: String(MINUTES_PER_WEEK), label: t.calendar.reminderUnits.weeks },
] as const;

function formatTimeHHMM(epochMs: number): string {
  const date = new Date(epochMs);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function formatReminderMinutes(minutes: number): string {
  const u = t.calendar.reminderUnits;
  if (minutes === 0) return t.calendar.reminderAtEvent;
  if (minutes % MINUTES_PER_WEEK === 0) {
    const n = minutes / MINUTES_PER_WEEK;
    return `${n} ${n === 1 ? u.week : u.weeks}`;
  }
  if (minutes > MINUTES_PER_DAY && minutes % MINUTES_PER_DAY === 0) {
    const n = minutes / MINUTES_PER_DAY;
    return `${n} ${n === 1 ? u.day : u.days}`;
  }
  if (minutes % MINUTES_PER_HOUR === 0) {
    const n = minutes / MINUTES_PER_HOUR;
    return `${n} ${n === 1 ? u.hour : u.hours}`;
  }
  return `${minutes} ${minutes === 1 ? u.minute : u.minutes}`;
}

function formatWeeksOption(weeks: number): string {
  const u = t.calendar.reminderUnits;
  return `${weeks} ${weeks === 1 ? u.week : u.weeks}`;
}

function fallbackErrorForReason(reason: CalendarErrorReason, isConnect: boolean): string | null {
  switch (reason) {
    case 'workspace-blocked':
      return t.calendar.auth.workspaceBlocked;
    case 'reconnect':
      return t.calendar.auth.reconnectRequired;
    case 'not-configured':
      return t.calendar.auth.notConfigured;
    case 'cancelled':
      return `${t.calendar.auth.cancelled} ${t.calendar.auth.schoolAccountHint}`;
    case 'no-canvas-tab':
    case 'disconnected':
      return null;
    case 'error':
      return isConnect ? `${t.calendar.auth.failed} ${t.calendar.auth.schoolAccountHint}` : t.calendar.syncFailed;
  }
}

export default function CalendarSection() {
  const [settings, setSettings] = useState<CalendarSettings>(DEFAULT_CALENDAR_SETTINGS);
  const [state, setState] = useState<CalendarState>(DEFAULT_CALENDAR_STATE);
  const [hasCanvasTab, setHasCanvasTab] = useState<boolean>(true);
  const [busy, setBusy] = useState<'connect' | 'disconnect' | 'sync' | null>(null);
  const [disconnectOpen, setDisconnectOpen] = useState<boolean>(false);
  const [deleteOnDisconnect, setDeleteOnDisconnect] = useState<boolean>(false);
  const [addingReminder, setAddingReminder] = useState<boolean>(false);
  const [reminderAmount, setReminderAmount] = useState<string>('30');
  const [reminderUnit, setReminderUnit] = useState<string>('1');
  const [reminderError, setReminderError] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const settingsRef = useRef<CalendarSettings>(DEFAULT_CALENDAR_SETTINGS);
  const inFlightWritesRef = useRef(0);
  const writeSeqRef = useRef(0);
  const hasLiveOrLocalUpdateRef = useRef(false);
  const mountedRef = useRef(true);

  const headingId = useId();
  const windowSelectId = useId();
  const reminderAmountId = useId();
  const reminderUnitId = useId();
  const disconnectGroupName = useId();
  const keepRadioId = useId();
  const deleteRadioId = useId();

  async function refreshCanvasTab() {
    try {
      const msg: OcMessage = { type: 'oc/calendar-has-canvas-tab' };
      const reply = (await browser.runtime.sendMessage(msg)) as { hasCanvasTab?: unknown } | null;
      if (mountedRef.current && typeof reply?.hasCanvasTab === 'boolean') {
        setHasCanvasTab(reply.hasCanvasTab);
      }
    } catch {
      // Background may not be reachable in isolated render; keep default.
    }
  }

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;

    const unsubscribe = watchCalendar((nextSettings, nextState) => {
      if (cancelled) return;
      if (inFlightWritesRef.current === 0) {
        hasLiveOrLocalUpdateRef.current = true;
        writeSeqRef.current += 1;
        settingsRef.current = nextSettings;
        setSettings(nextSettings);
      }
      setState(nextState);
      if (nextState.lastError !== null || nextState.status === 'idle') {
        setLocalError(null);
      }
    });

    Promise.all([getCalendarSettings(), getCalendarState()])
      .then(([initialSettings, initialState]) => {
        if (cancelled) return;
        if (!hasLiveOrLocalUpdateRef.current) {
          settingsRef.current = initialSettings;
          setSettings(initialSettings);
        }
        setState(initialState);
      })
      .catch(() => {
        if (!cancelled) setLocalError(t.calendar.loadError);
      });

    void refreshCanvasTab();

    const onFocus = () => {
      void refreshCanvasTab();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void refreshCanvasTab();
      }
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      cancelled = true;
      mountedRef.current = false;
      unsubscribe();
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  useEffect(() => {
    if (state.connected) {
      void refreshCanvasTab();
    }
  }, [state.connected]);

  function commitSettingsPatch(patch: Partial<CalendarSettings>) {
    if (mountedRef.current) setLocalError(null);
    hasLiveOrLocalUpdateRef.current = true;
    const seq = ++writeSeqRef.current;
    inFlightWritesRef.current += 1;
    const next: CalendarSettings = { ...settingsRef.current, ...patch };
    settingsRef.current = next;
    if (mountedRef.current) setSettings(next);

    void updateCalendarSettings(patch)
      .then((persisted) => {
        inFlightWritesRef.current = Math.max(0, inFlightWritesRef.current - 1);
        if (mountedRef.current && inFlightWritesRef.current === 0 && writeSeqRef.current === seq) {
          settingsRef.current = persisted;
          setSettings(persisted);
        }
        const msg: OcMessage = { type: 'oc/calendar-settings-changed' };
        return browser.runtime
          .sendMessage(msg)
          .then((reply: unknown) => {
            const res = reply as CalendarActionResult | null;
            if (!mountedRef.current) return;
            if (res && !res.ok && res.reason === 'no-canvas-tab') {
              setHasCanvasTab(false);
            } else if (res?.ok) {
              setHasCanvasTab(true);
            }
          })
          .catch(() => {});
      })
      .catch(() => {
        inFlightWritesRef.current = Math.max(0, inFlightWritesRef.current - 1);
        if (!mountedRef.current) return;
        setLocalError(t.calendar.saveError);
        if (inFlightWritesRef.current > 0 || writeSeqRef.current !== seq) return;
        void getCalendarSettings()
          .then((persisted) => {
            if (!mountedRef.current || inFlightWritesRef.current > 0 || writeSeqRef.current !== seq) return;
            settingsRef.current = persisted;
            setSettings(persisted);
          })
          .catch(() => {});
      });
  }

  async function handleConnect() {
    if (busy !== null) return;
    setBusy('connect');
    setLocalError(null);
    try {
      const msg: OcMessage = { type: 'oc/calendar-connect' };
      const reply = (await browser.runtime.sendMessage(msg)) as CalendarActionResult | null;
      const latestState = await getCalendarState().catch(() => null);
      if (!mountedRef.current) return;
      if (latestState) setState(latestState);
      if (reply && !reply.ok && !latestState?.lastError) {
        setLocalError(fallbackErrorForReason(reply.reason, true));
      }
    } catch {
      if (mountedRef.current) {
        setLocalError(`${t.calendar.auth.failed} ${t.calendar.auth.schoolAccountHint}`);
      }
    } finally {
      if (mountedRef.current) setBusy(null);
    }
  }

  async function handleConfirmDisconnect() {
    if (busy !== null) return;
    setBusy('disconnect');
    setLocalError(null);
    const deleteCalendar = deleteOnDisconnect;
    try {
      const msg: OcMessage = { type: 'oc/calendar-disconnect', deleteCalendar };
      await browser.runtime.sendMessage(msg);
      const latestState = await getCalendarState().catch(() => null);
      if (!mountedRef.current) return;
      setDisconnectOpen(false);
      setDeleteOnDisconnect(false);
      if (latestState) setState(latestState);
    } catch {
      if (mountedRef.current) setLocalError(t.calendar.actionError);
    } finally {
      if (mountedRef.current) setBusy(null);
    }
  }

  async function handleSyncNow() {
    if (busy !== null) return;
    setBusy('sync');
    setLocalError(null);
    try {
      const msg: OcMessage = { type: 'oc/calendar-sync-now' };
      const reply = (await browser.runtime.sendMessage(msg)) as CalendarActionResult | null;
      const latestState = await getCalendarState().catch(() => null);
      if (!mountedRef.current) return;
      if (latestState) setState(latestState);
      if (reply && !reply.ok) {
        if (reply.reason === 'no-canvas-tab') {
          setHasCanvasTab(false);
        } else if (!latestState?.lastError) {
          setLocalError(fallbackErrorForReason(reply.reason, false));
        }
      } else if (reply?.ok) {
        setHasCanvasTab(true);
      }
    } catch {
      if (mountedRef.current) setLocalError(t.calendar.syncFailed);
    } finally {
      if (mountedRef.current) setBusy(null);
    }
  }

  function handleRemoveReminder(minutes: number) {
    setReminderError(null);
    const next = settingsRef.current.remindersMinutes.filter((m) => m !== minutes);
    commitSettingsPatch({ remindersMinutes: next });
  }

  function handleAddReminder(e: React.FormEvent) {
    e.preventDefault();
    const current = settingsRef.current.remindersMinutes;
    if (current.length >= MAX_REMINDERS) {
      setReminderError(t.calendar.reminderErrors.maxCount);
      return;
    }
    const trimmed = reminderAmount.trim();
    const amount = Number(trimmed);
    if (trimmed.length === 0 || !Number.isFinite(amount) || !Number.isInteger(amount) || amount < 0) {
      setReminderError(t.calendar.reminderErrors.invalid);
      return;
    }
    const totalMinutes = amount * Number(reminderUnit);
    if (totalMinutes > MAX_REMINDER_MINUTES) {
      setReminderError(t.calendar.reminderErrors.maxTime);
      return;
    }
    if (current.includes(totalMinutes)) {
      setReminderError(t.calendar.reminderErrors.duplicate);
      return;
    }
    setReminderError(null);
    setAddingReminder(false);
    commitSettingsPatch({ remindersMinutes: [...current, totalMinutes] });
  }

  function handleToggleCourse(key: string) {
    const nextDisabled = { ...settingsRef.current.disabledCourses };
    if (nextDisabled[key]) {
      delete nextDisabled[key];
    } else {
      nextDisabled[key] = true;
    }
    commitSettingsPatch({ disabledCourses: nextDisabled });
  }

  const effectiveStatus = isSyncStale(state) ? 'idle' : state.status;
  const isSyncing = effectiveStatus === 'syncing' || busy === 'sync';

  const displayedError =
    state.lastError ??
    (effectiveStatus === 'workspace-blocked'
      ? t.calendar.auth.workspaceBlocked
      : effectiveStatus === 'reconnect'
        ? t.calendar.auth.reconnectRequired
        : effectiveStatus === 'error'
          ? t.calendar.syncFailed
          : localError);

  const courseEntries = Object.entries(state.coursesByOrigin).flatMap(([origin, courses]) =>
    courses.map((course) => ({
      key: courseKey(origin, course.courseId),
      label: course.courseCode || course.name,
    })),
  );

  const atMaxReminders = settings.remindersMinutes.length >= MAX_REMINDERS;

  return (
    <section aria-labelledby={headingId} className="space-y-4">
      <h2 id={headingId} className="text-sm font-semibold text-slate-900 dark:text-slate-100">
        {t.calendar.heading}
      </h2>

      {state.notice === 'calendar-recreated' && (
        <p
          role="status"
          className="rounded-md border border-sky-200 bg-sky-50 px-2.5 py-2 text-xs text-sky-800 dark:border-sky-900/60 dark:bg-sky-950/60 dark:text-sky-200"
        >
          {t.calendar.noticeRecreated}
        </p>
      )}

      {state.notice === 'calendar-delete-failed' && (
        <p
          role="alert"
          className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-2 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/60 dark:text-amber-200"
        >
          {t.calendar.noticeDeleteFailed}
        </p>
      )}

      {displayedError && (
        <p
          role="alert"
          className="rounded-md border border-red-200 bg-red-50 px-2.5 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/60 dark:text-red-300"
        >
          {displayedError}
        </p>
      )}

      {!state.connected ? (
        <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/50 p-3 dark:border-slate-700 dark:bg-slate-800/50">
          <p className="text-xs text-slate-700 dark:text-slate-300">{t.calendar.disconnectedIntro}</p>
          <button
            type="button"
            disabled={busy === 'connect'}
            onClick={() => void handleConnect()}
            className="cursor-pointer rounded-md bg-sky-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-sky-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-sky-500 dark:hover:bg-sky-400 dark:focus-visible:ring-offset-slate-900"
          >
            {busy === 'connect' ? t.calendar.connecting : t.calendar.connectButton}
          </button>
        </div>
      ) : (
        <>
          <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/50 p-3 dark:border-slate-700 dark:bg-slate-800/50">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0 text-xs">
                <span className="text-slate-600 dark:text-slate-400">{t.calendar.connectedAs} </span>
                <span className="truncate font-medium text-slate-900 dark:text-slate-100">
                  {state.accountEmail}
                </span>
              </div>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => {
                  setDeleteOnDisconnect(false);
                  setDisconnectOpen(true);
                }}
                className="shrink-0 cursor-pointer rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 dark:focus-visible:ring-offset-slate-900"
              >
                {t.calendar.disconnect}
              </button>
            </div>

            {disconnectOpen && (
              <div className="space-y-2 rounded-md border border-slate-200 bg-white p-2.5 dark:border-slate-600 dark:bg-slate-900">
                <p className="text-xs font-medium text-slate-800 dark:text-slate-200">
                  {t.calendar.disconnectPrompt}
                </p>
                <div className="space-y-1.5">
                  <label htmlFor={keepRadioId} className="flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                    <input
                      id={keepRadioId}
                      type="radio"
                      name={disconnectGroupName}
                      checked={!deleteOnDisconnect}
                      onChange={() => setDeleteOnDisconnect(false)}
                    />
                    {t.calendar.disconnectKeep}
                  </label>
                  <label htmlFor={deleteRadioId} className="flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                    <input
                      id={deleteRadioId}
                      type="radio"
                      name={disconnectGroupName}
                      checked={deleteOnDisconnect}
                      onChange={() => setDeleteOnDisconnect(true)}
                    />
                    {t.calendar.disconnectDelete}
                  </label>
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={busy === 'disconnect'}
                    onClick={() => void handleConfirmDisconnect()}
                    className="cursor-pointer rounded-md bg-red-600 px-2.5 py-1 text-xs font-medium text-white transition-colors hover:bg-red-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50 dark:focus-visible:ring-offset-slate-900"
                  >
                    {busy === 'disconnect' ? t.calendar.disconnecting : t.calendar.disconnectConfirm}
                  </button>
                  <button
                    type="button"
                    disabled={busy === 'disconnect'}
                    onClick={() => {
                      setDisconnectOpen(false);
                      setDeleteOnDisconnect(false);
                    }}
                    className="cursor-pointer rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 dark:focus-visible:ring-offset-slate-900"
                  >
                    {t.calendar.cancel}
                  </button>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 border-t border-slate-200 pt-2.5 dark:border-slate-700">
              <p className="text-xs text-slate-600 dark:text-slate-400">
                {isSyncing
                  ? t.calendar.syncing
                  : state.lastSyncAt !== null
                    ? `${t.calendar.lastSynced} ${formatTimeHHMM(state.lastSyncAt)} · ${state.lastEventCount} ${
                        state.lastEventCount === 1 ? t.calendar.eventSingular : t.calendar.eventPlural
                      }`
                    : t.calendar.notSyncedYet}
              </p>

              {effectiveStatus === 'reconnect' || effectiveStatus === 'workspace-blocked' ? (
                <button
                  type="button"
                  disabled={busy === 'connect'}
                  onClick={() => void handleConnect()}
                  className="shrink-0 cursor-pointer rounded-md bg-sky-600 px-2.5 py-1 text-xs font-medium text-white transition-colors hover:bg-sky-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-sky-500 dark:hover:bg-sky-400 dark:focus-visible:ring-offset-slate-900"
                >
                  {busy === 'connect' ? t.calendar.connecting : t.calendar.reconnectButton}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isSyncing || busy !== null}
                  onClick={() => void handleSyncNow()}
                  className="shrink-0 cursor-pointer rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 dark:focus-visible:ring-offset-slate-900"
                >
                  {isSyncing
                    ? t.calendar.syncing
                    : !hasCanvasTab
                      ? t.calendar.openCanvasToSync
                      : t.calendar.syncNow}
                </button>
              )}
            </div>
          </div>

          <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/50 p-3 dark:border-slate-700 dark:bg-slate-800/50">
            <div className="space-y-1.5">
              <h3 className="text-xs font-medium text-slate-700 dark:text-slate-300">
                {t.calendar.remindersHeading}
              </h3>
              <div className="flex flex-wrap items-center gap-1.5">
                {settings.remindersMinutes.map((minutes) => {
                  const label = formatReminderMinutes(minutes);
                  return (
                    <span
                      key={minutes}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-0.5 text-xs text-slate-800 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
                    >
                      <span>{label}</span>
                      <button
                        type="button"
                        aria-label={`${t.calendar.reminderRemovePrefix} ${label} ${t.calendar.reminderRemoveSuffix}`}
                        onClick={() => handleRemoveReminder(minutes)}
                        className="cursor-pointer rounded text-slate-500 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:text-slate-400 dark:hover:text-slate-100"
                      >
                        ×
                      </button>
                    </span>
                  );
                })}
                <button
                  type="button"
                  disabled={atMaxReminders}
                  onClick={() => {
                    setReminderError(null);
                    setAddingReminder(true);
                  }}
                  className="cursor-pointer rounded-md border border-dashed border-slate-300 px-2 py-0.5 text-xs font-medium text-slate-700 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  {t.calendar.addReminder}
                </button>
              </div>

              {addingReminder && (
                <form onSubmit={handleAddReminder} className="flex flex-wrap items-center gap-1.5 pt-1">
                  <input
                    id={reminderAmountId}
                    type="number"
                    min={0}
                    step={1}
                    aria-label={t.calendar.reminderAmountLabel}
                    value={reminderAmount}
                    onChange={(e) => {
                      setReminderAmount(e.target.value);
                      setReminderError(null);
                    }}
                    className="w-16 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                  />
                  <select
                    id={reminderUnitId}
                    aria-label={t.calendar.reminderUnitLabel}
                    value={reminderUnit}
                    onChange={(e) => {
                      setReminderUnit(e.target.value);
                      setReminderError(null);
                    }}
                    className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                  >
                    {REMINDER_UNIT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    className="cursor-pointer rounded-md bg-sky-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-sky-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:bg-sky-500 dark:hover:bg-sky-400"
                  >
                    {t.calendar.addReminderConfirm}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAddingReminder(false);
                      setReminderError(null);
                    }}
                    className="cursor-pointer rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                  >
                    {t.calendar.cancel}
                  </button>
                </form>
              )}

              {reminderError && (
                <p role="alert" className="text-[11px] text-red-700 dark:text-red-300">
                  {reminderError}
                </p>
              )}
            </div>

            <div className="space-y-1 border-t border-slate-200 pt-2.5 dark:border-slate-700">
              <label
                htmlFor={windowSelectId}
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                {t.calendar.syncAheadLabel}
              </label>
              <select
                id={windowSelectId}
                value={settings.windowWeeks}
                onChange={(e) => commitSettingsPatch({ windowWeeks: Number(e.target.value) })}
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
              >
                {WINDOW_WEEK_OPTIONS.map((weeks) => (
                  <option key={weeks} value={weeks}>
                    {formatWeeksOption(weeks)}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5 border-t border-slate-200 pt-2.5 dark:border-slate-700">
              <h3 className="text-xs font-medium text-slate-700 dark:text-slate-300">
                {t.calendar.coursesHeading}
              </h3>
              {courseEntries.length === 0 ? (
                <p className="text-xs text-slate-600 dark:text-slate-400">{t.calendar.emptyCourses}</p>
              ) : (
                <div className="flex flex-wrap gap-x-3 gap-y-1.5">
                  {courseEntries.map(({ key, label }) => {
                    const checked = !settings.disabledCourses[key];
                    return (
                      <label
                        key={key}
                        className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-slate-800 dark:text-slate-200"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => handleToggleCourse(key)}
                          className="rounded border-slate-300 text-sky-600 focus-visible:ring-sky-600 dark:border-slate-600"
                        />
                        <span>{label}</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
