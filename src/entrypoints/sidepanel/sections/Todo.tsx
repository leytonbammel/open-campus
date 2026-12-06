import { useEffect, useId, useRef, useState } from 'react';
import {
  DEFAULT_CARD_SETTINGS,
  getCardSettings,
  SettingsTooLargeError,
  watchSettings,
} from '@/lib/storage/settings';
import {
  DEFAULT_TODO_SETTINGS,
  getTodoSettings,
  LOOKBACK_DAYS_MAX,
  LOOKBACK_DAYS_MIN,
  TODO_FONT_SIZE_MAX,
  TODO_FONT_SIZE_MIN,
  UPCOMING_DAYS_MAX,
  UPCOMING_DAYS_MIN,
  updateTodoSettings,
  watchTodoSettings,
  type TodoSettings,
} from '@/lib/storage/todo-settings';
import { t } from '@/lib/strings';
import WidgetTypographyFields from '../components/WidgetTypographyFields';

const DEBOUNCE_MS = 400;

function clampInt(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

interface SwitchRowProps {
  id: string;
  label: string;
  checked: boolean;
  onToggle: () => void;
  hint?: string;
}

function SwitchRow({ id, label, checked, onToggle, hint }: SwitchRowProps) {
  const hintId = `${id}-hint`;
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <label htmlFor={id} className="text-xs font-medium text-slate-700 dark:text-slate-300">
          {label}
        </label>
        {hint && (
          <p id={hintId} className="text-[11px] text-slate-600 dark:text-slate-400">
            {hint}
          </p>
        )}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-describedby={hint ? hintId : undefined}
        onClick={onToggle}
        className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-offset-1 dark:focus-visible:ring-offset-slate-900 ${
          checked ? 'bg-sky-600' : 'bg-slate-300 dark:bg-slate-600'
        }`}
      >
        <span
          aria-hidden="true"
          className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
            checked ? 'translate-x-4' : 'translate-x-0'
          }`}
        />
      </button>
    </div>
  );
}

export default function TodoSection() {
  const [settings, setSettings] = useState<TodoSettings>(DEFAULT_TODO_SETTINGS);
  const [fullWidth, setFullWidth] = useState<boolean>(DEFAULT_CARD_SETTINGS.fullWidth);
  const [upcomingDraft, setUpcomingDraft] = useState<string | null>(null);
  const [lookbackDraft, setLookbackDraft] = useState<string | null>(null);
  const [fontSizeDraft, setFontSizeDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const settingsRef = useRef<TodoSettings>(DEFAULT_TODO_SETTINGS);
  const inFlightRef = useRef(0);
  const writeSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const pendingUpcomingRef = useRef<number | null>(null);
  const pendingLookbackRef = useRef<number | null>(null);
  const pendingFontSizeRef = useRef<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const baseId = useId();
  const headingId = `${baseId}-heading`;
  const enableId = `${baseId}-enable`;
  const upcomingId = `${baseId}-upcoming-days`;
  const lookbackId = `${baseId}-lookback-days`;
  const canvasMissingId = `${baseId}-canvas-missing`;
  const fontId = `${baseId}-font`;
  const fontSizeId = `${baseId}-font-size`;

  function clearDebounce() {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }

  function commitPatch(patch: Partial<TodoSettings>) {
    if (mountedRef.current) setError(null);
    const seq = ++writeSeqRef.current;
    inFlightRef.current += 1;
    const next: TodoSettings = { ...settingsRef.current, ...patch };
    settingsRef.current = next;
    if (mountedRef.current) setSettings(next);

    void updateTodoSettings(patch)
      .then((persisted) => {
        inFlightRef.current = Math.max(0, inFlightRef.current - 1);
        if (!mountedRef.current) return;
        if (inFlightRef.current === 0 && writeSeqRef.current === seq) {
          settingsRef.current = persisted;
          setSettings(persisted);
        }
      })
      .catch((err: unknown) => {
        inFlightRef.current = Math.max(0, inFlightRef.current - 1);
        if (!mountedRef.current) return;
        setError(err instanceof SettingsTooLargeError ? t.cards.tooLarge : t.todo.saveSettingsError);
        void getTodoSettings()
          .then((persisted) => {
            if (mountedRef.current && inFlightRef.current === 0) {
              settingsRef.current = persisted;
              setSettings(persisted);
            }
          })
          .catch(() => {});
      });
  }

  function flushPendingNumbers() {
    clearDebounce();
    const patch: Partial<TodoSettings> = {};
    let hasPatch = false;
    if (pendingUpcomingRef.current !== null) {
      patch.upcomingDays = pendingUpcomingRef.current;
      pendingUpcomingRef.current = null;
      hasPatch = true;
    }
    if (pendingLookbackRef.current !== null) {
      patch.lookbackDays = pendingLookbackRef.current;
      pendingLookbackRef.current = null;
      hasPatch = true;
    }
    if (pendingFontSizeRef.current !== null) {
      patch.fontSize = pendingFontSizeRef.current;
      pendingFontSizeRef.current = null;
      hasPatch = true;
    }
    if (hasPatch) {
      commitPatch(patch);
    }
  }

  function scheduleFlush() {
    clearDebounce();
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      flushPendingNumbers();
    }, DEBOUNCE_MS);
  }

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;

    void getTodoSettings()
      .then((loaded) => {
        if (cancelled) return;
        if (inFlightRef.current === 0) {
          settingsRef.current = loaded;
          setSettings(loaded);
        }
      })
      .catch(() => {
        if (!cancelled) setError(t.todo.loadSettingsError);
      });

    void getCardSettings()
      .then((cs) => {
        if (!cancelled) setFullWidth(cs.fullWidth);
      })
      .catch(() => {});

    const unwatchTodo = watchTodoSettings((next) => {
      if (cancelled || inFlightRef.current > 0) return;
      settingsRef.current = next;
      setSettings(next);
    });

    const unwatchCards = watchSettings((_s, nextCs) => {
      if (!cancelled) setFullWidth(nextCs.fullWidth);
    });

    return () => {
      cancelled = true;
      mountedRef.current = false;
      clearDebounce();
      unwatchTodo();
      unwatchCards();
    };
  }, []);

  function handleNumberChange(
    field: 'upcomingDays' | 'lookbackDays' | 'fontSize',
    raw: string,
    min: number,
    max: number,
  ) {
    if (field === 'upcomingDays') setUpcomingDraft(raw);
    else if (field === 'lookbackDays') setLookbackDraft(raw);
    else setFontSizeDraft(raw);

    const trimmed = raw.trim();
    if (trimmed === '') return;
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) return;

    const clamped = clampInt(parsed, min, max);
    if (field === 'upcomingDays') pendingUpcomingRef.current = clamped;
    else if (field === 'lookbackDays') pendingLookbackRef.current = clamped;
    else pendingFontSizeRef.current = clamped;
    scheduleFlush();
  }

  function handleNumberBlur(
    field: 'upcomingDays' | 'lookbackDays' | 'fontSize',
    min: number,
    max: number,
  ) {
    const draft =
      field === 'upcomingDays'
        ? upcomingDraft
        : field === 'lookbackDays'
          ? lookbackDraft
          : fontSizeDraft;
    if (draft !== null) {
      const parsed = Number(draft.trim());
      if (draft.trim() !== '' && Number.isFinite(parsed)) {
        const clamped = clampInt(parsed, min, max);
        if (field === 'upcomingDays') pendingUpcomingRef.current = clamped;
        else if (field === 'lookbackDays') pendingLookbackRef.current = clamped;
        else pendingFontSizeRef.current = clamped;
      }
    }
    if (field === 'upcomingDays') setUpcomingDraft(null);
    else if (field === 'lookbackDays') setLookbackDraft(null);
    else setFontSizeDraft(null);
    flushPendingNumbers();
  }

  return (
    <section aria-labelledby={headingId} className="space-y-4">
      <h2 id={headingId} className="text-sm font-semibold text-slate-900 dark:text-slate-100">
        {t.todo.settingsHeading}
      </h2>

      {error && (
        <p
          role="alert"
          className="rounded-md border border-red-200 bg-red-50 px-2.5 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/60 dark:text-red-300"
        >
          {error}
        </p>
      )}

      {fullWidth && (
        <p
          role="status"
          className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-2 text-xs text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/50 dark:text-amber-200"
        >
          {t.todo.fullWidthNotice}
        </p>
      )}

      <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-700 dark:bg-slate-800/50">
        <SwitchRow
          id={enableId}
          label={t.todo.enableLabel}
          hint={t.todo.enableHint}
          checked={settings.enabled}
          onToggle={() => commitPatch({ enabled: !settingsRef.current.enabled })}
        />
      </div>

      <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-700 dark:bg-slate-800/50">
        <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
          {t.todo.windowsHeading}
        </h3>

        <div className="flex items-center justify-between gap-3">
          <label htmlFor={upcomingId} className="text-xs font-medium text-slate-700 dark:text-slate-300">
            {t.todo.upcomingDaysLabel}
          </label>
          <input
            id={upcomingId}
            type="number"
            min={UPCOMING_DAYS_MIN}
            max={UPCOMING_DAYS_MAX}
            value={upcomingDraft ?? String(settings.upcomingDays)}
            onChange={(e) =>
              handleNumberChange('upcomingDays', e.target.value, UPCOMING_DAYS_MIN, UPCOMING_DAYS_MAX)
            }
            onBlur={() => handleNumberBlur('upcomingDays', UPCOMING_DAYS_MIN, UPCOMING_DAYS_MAX)}
            className="w-16 rounded-md border border-slate-300 bg-white px-2 py-1 text-right text-xs text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-1 focus:ring-sky-600 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
          />
        </div>

        <div className="flex items-center justify-between gap-3">
          <label htmlFor={lookbackId} className="text-xs font-medium text-slate-700 dark:text-slate-300">
            {t.todo.lookbackDaysLabel}
          </label>
          <input
            id={lookbackId}
            type="number"
            min={LOOKBACK_DAYS_MIN}
            max={LOOKBACK_DAYS_MAX}
            value={lookbackDraft ?? String(settings.lookbackDays)}
            onChange={(e) =>
              handleNumberChange('lookbackDays', e.target.value, LOOKBACK_DAYS_MIN, LOOKBACK_DAYS_MAX)
            }
            onBlur={() => handleNumberBlur('lookbackDays', LOOKBACK_DAYS_MIN, LOOKBACK_DAYS_MAX)}
            className="w-16 rounded-md border border-slate-300 bg-white px-2 py-1 text-right text-xs text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-1 focus:ring-sky-600 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
          />
        </div>

        <SwitchRow
          id={canvasMissingId}
          label={t.todo.includeCanvasMissingLabel}
          checked={settings.includeCanvasMissing}
          onToggle={() =>
            commitPatch({ includeCanvasMissing: !settingsRef.current.includeCanvasMissing })
          }
        />

        <p className="text-[11px] text-slate-600 dark:text-slate-400">
          {t.todo.sharedWithCardsNote}
        </p>
      </div>

      <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-700 dark:bg-slate-800/50">
        <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
          {t.todo.appearanceHeading}
        </h3>
        <WidgetTypographyFields
          fontId={fontId}
          fontSizeId={fontSizeId}
          fontLabel={t.todo.fontLabel}
          fontSizeLabel={t.todo.fontSizeLabel}
          font={settings.font}
          fontSizeValue={fontSizeDraft ?? String(settings.fontSize)}
          fontSizeMin={TODO_FONT_SIZE_MIN}
          fontSizeMax={TODO_FONT_SIZE_MAX}
          onFontChange={(font) => commitPatch({ font })}
          onFontSizeChange={(raw) =>
            handleNumberChange('fontSize', raw, TODO_FONT_SIZE_MIN, TODO_FONT_SIZE_MAX)
          }
          onFontSizeBlur={() =>
            handleNumberBlur('fontSize', TODO_FONT_SIZE_MIN, TODO_FONT_SIZE_MAX)
          }
        />
      </div>
    </section>
  );
}
