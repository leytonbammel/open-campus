import { useEffect, useId, useRef, useState } from 'react';
import {
  DEFAULT_GRADE_CALCULATOR_SETTINGS,
  getGradeCalculatorSettings,
  GRADE_CALC_FONT_SIZE_MAX,
  GRADE_CALC_FONT_SIZE_MIN,
  TARGET_PERCENT_MAX,
  TARGET_PERCENT_MIN,
  updateGradeCalculatorSettings,
  watchGradeCalculatorSettings,
  type GradeCalculatorSettings,
} from '@/lib/storage/grade-calculator-settings';
import { SettingsTooLargeError } from '@/lib/storage/settings';
import { t } from '@/lib/strings';
import WidgetTypographyFields from '../components/WidgetTypographyFields';

const DEBOUNCE_MS = 400;

function clampInt(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

function clampTenths(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value * 10) / 10));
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

export default function GradesSection() {
  const [settings, setSettings] = useState<GradeCalculatorSettings>(
    DEFAULT_GRADE_CALCULATOR_SETTINGS,
  );
  const [targetDraft, setTargetDraft] = useState<string | null>(null);
  const [fontSizeDraft, setFontSizeDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const settingsRef = useRef<GradeCalculatorSettings>(DEFAULT_GRADE_CALCULATOR_SETTINGS);
  const inFlightRef = useRef(0);
  const writeSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const pendingTargetRef = useRef<number | null>(null);
  const pendingFontSizeRef = useRef<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const baseId = useId();
  const headingId = `${baseId}-heading`;
  const enableId = `${baseId}-enable`;
  const targetId = `${baseId}-target`;
  const presetsId = `${baseId}-presets`;
  const groupsId = `${baseId}-groups`;
  const fontId = `${baseId}-font`;
  const fontSizeId = `${baseId}-font-size`;

  function clearDebounce() {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }

  function commitPatch(patch: Partial<GradeCalculatorSettings>) {
    if (mountedRef.current) setError(null);
    const seq = ++writeSeqRef.current;
    inFlightRef.current += 1;
    const next: GradeCalculatorSettings = { ...settingsRef.current, ...patch };
    settingsRef.current = next;
    if (mountedRef.current) setSettings(next);

    void updateGradeCalculatorSettings(patch)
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
        setError(err instanceof SettingsTooLargeError ? t.cards.tooLarge : t.grades.saveSettingsError);
        void getGradeCalculatorSettings()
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
    const patch: Partial<GradeCalculatorSettings> = {};
    let hasPatch = false;
    if (pendingTargetRef.current !== null) {
      patch.defaultTargetPercent = pendingTargetRef.current;
      pendingTargetRef.current = null;
      hasPatch = true;
    }
    if (pendingFontSizeRef.current !== null) {
      patch.fontSize = pendingFontSizeRef.current;
      pendingFontSizeRef.current = null;
      hasPatch = true;
    }
    if (hasPatch) commitPatch(patch);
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

    void getGradeCalculatorSettings()
      .then((loaded) => {
        if (cancelled) return;
        if (inFlightRef.current === 0) {
          settingsRef.current = loaded;
          setSettings(loaded);
        }
      })
      .catch(() => {
        if (!cancelled) setError(t.grades.loadSettingsError);
      });

    const unwatch = watchGradeCalculatorSettings((next) => {
      if (cancelled || inFlightRef.current > 0) return;
      settingsRef.current = next;
      setSettings(next);
    });

    return () => {
      cancelled = true;
      mountedRef.current = false;
      clearDebounce();
      unwatch();
    };
  }, []);

  function handleTargetChange(raw: string) {
    setTargetDraft(raw);
    const trimmed = raw.trim();
    if (trimmed === '') return;
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) return;
    pendingTargetRef.current = clampTenths(parsed, TARGET_PERCENT_MIN, TARGET_PERCENT_MAX);
    scheduleFlush();
  }

  function handleTargetBlur() {
    if (targetDraft !== null) {
      const parsed = Number(targetDraft.trim());
      if (targetDraft.trim() !== '' && Number.isFinite(parsed)) {
        pendingTargetRef.current = clampTenths(parsed, TARGET_PERCENT_MIN, TARGET_PERCENT_MAX);
      }
    }
    setTargetDraft(null);
    flushPendingNumbers();
  }

  function handleFontSizeChange(raw: string) {
    setFontSizeDraft(raw);
    const trimmed = raw.trim();
    if (trimmed === '') return;
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) return;
    pendingFontSizeRef.current = clampInt(parsed, GRADE_CALC_FONT_SIZE_MIN, GRADE_CALC_FONT_SIZE_MAX);
    scheduleFlush();
  }

  function handleFontSizeBlur() {
    if (fontSizeDraft !== null) {
      const parsed = Number(fontSizeDraft.trim());
      if (fontSizeDraft.trim() !== '' && Number.isFinite(parsed)) {
        pendingFontSizeRef.current = clampInt(
          parsed,
          GRADE_CALC_FONT_SIZE_MIN,
          GRADE_CALC_FONT_SIZE_MAX,
        );
      }
    }
    setFontSizeDraft(null);
    flushPendingNumbers();
  }

  return (
    <section aria-labelledby={headingId} className="space-y-4">
      <h2 id={headingId} className="text-sm font-semibold text-slate-900 dark:text-slate-100">
        {t.grades.settingsHeading}
      </h2>

      {error && (
        <p
          role="alert"
          className="rounded-md border border-red-200 bg-red-50 px-2.5 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/60 dark:text-red-300"
        >
          {error}
        </p>
      )}

      <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-700 dark:bg-slate-800/50">
        <SwitchRow
          id={enableId}
          label={t.grades.enableLabel}
          hint={t.grades.enableHint}
          checked={settings.enabled}
          onToggle={() => commitPatch({ enabled: !settingsRef.current.enabled })}
        />
      </div>

      <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-700 dark:bg-slate-800/50">
        <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
          {t.grades.defaultsHeading}
        </h3>

        <div className="flex items-center justify-between gap-3">
          <label htmlFor={targetId} className="text-xs font-medium text-slate-700 dark:text-slate-300">
            {t.grades.defaultTargetLabel}
          </label>
          <input
            id={targetId}
            type="number"
            step="0.5"
            min={TARGET_PERCENT_MIN}
            max={TARGET_PERCENT_MAX}
            value={targetDraft ?? String(settings.defaultTargetPercent)}
            onChange={(e) => handleTargetChange(e.target.value)}
            onBlur={handleTargetBlur}
            className="w-16 rounded-md border border-slate-300 bg-white px-2 py-1 text-right text-xs text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-1 focus:ring-sky-600 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
          />
        </div>

        <SwitchRow
          id={presetsId}
          label={t.grades.showPresetsLabel}
          checked={settings.showPresets}
          onToggle={() => commitPatch({ showPresets: !settingsRef.current.showPresets })}
        />

        <SwitchRow
          id={groupsId}
          label={t.grades.showGroupBreakdownLabel}
          checked={settings.showGroupBreakdown}
          onToggle={() =>
            commitPatch({ showGroupBreakdown: !settingsRef.current.showGroupBreakdown })
          }
        />
      </div>

      <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-700 dark:bg-slate-800/50">
        <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
          {t.grades.appearanceHeading}
        </h3>
        <WidgetTypographyFields
          fontId={fontId}
          fontSizeId={fontSizeId}
          fontLabel={t.grades.fontLabel}
          fontSizeLabel={t.grades.fontSizeLabel}
          font={settings.font}
          fontSizeValue={fontSizeDraft ?? String(settings.fontSize)}
          fontSizeMin={GRADE_CALC_FONT_SIZE_MIN}
          fontSizeMax={GRADE_CALC_FONT_SIZE_MAX}
          onFontChange={(font) => commitPatch({ font })}
          onFontSizeChange={handleFontSizeChange}
          onFontSizeBlur={handleFontSizeBlur}
        />
      </div>
    </section>
  );
}
