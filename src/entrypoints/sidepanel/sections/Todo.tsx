import { useEffect, useId, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { courseKey } from '@/lib/storage/calendar-store';
import {
  KNOWN_COURSES_PREFIX,
  readKnownCourses,
  type OriginCourseGroup,
} from '@/lib/storage/known-courses';
import {
  DEFAULT_CARD_SETTINGS,
  getCardSettings,
  SettingsTooLargeError,
  watchSettings,
} from '@/lib/storage/settings';
import {
  COMPLETED_SORT_DIRECTIONS,
  DEFAULT_TODO_SETTINGS,
  getTodoSettings,
  LOOKBACK_DAYS_MAX,
  LOOKBACK_DAYS_MIN,
  PROGRESS_TIMEFRAMES,
  TODO_FONT_SIZE_MAX,
  TODO_FONT_SIZE_MIN,
  UPCOMING_DAYS_MAX,
  UPCOMING_DAYS_MIN,
  updateTodoSettings,
  watchTodoSettings,
  type CompletedSortDirection,
  type ProgressTimeframe,
  type TodoSettings,
} from '@/lib/storage/todo-settings';
import { t } from '@/lib/strings';
import WidgetTypographyFields from '../components/WidgetTypographyFields';

const DEBOUNCE_MS = 400;

type NumericTodoField = 'upcomingDays' | 'lookbackDays' | 'fontSize';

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

interface CourseFilterListProps {
  idPrefix: string;
  label: string;
  courseGroups: readonly OriginCourseGroup[];
  disabledKeys: readonly string[];
  onToggleCourse: (key: string) => void;
}

function CourseFilterList({
  idPrefix,
  label,
  courseGroups,
  disabledKeys,
  onToggleCourse,
}: CourseFilterListProps) {
  const disabledSet = new Set(disabledKeys);
  return (
    <fieldset className="space-y-1.5 border-t border-slate-200 pt-2.5 dark:border-slate-700">
      <legend className="text-[11px] font-medium text-slate-700 dark:text-slate-300">{label}</legend>
      {courseGroups.length === 0 ? (
        <p className="text-[11px] text-slate-600 dark:text-slate-400">{t.todo.emptyCoursesHint}</p>
      ) : (
        <div className="space-y-2">
          {courseGroups.map((group) => (
            <div key={group.origin} className="space-y-1">
              {courseGroups.length > 1 && (
                <p className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                  {group.hostname}
                </p>
              )}
              <ul className="space-y-1">
                {group.courses.map((course) => {
                  const key = courseKey(group.origin, course.id);
                  const checked = !disabledSet.has(key);
                  const inputId = `${idPrefix}-${group.hostname}-${course.id}`;
                  return (
                    <li key={key} className="flex items-center gap-2">
                      <input
                        id={inputId}
                        type="checkbox"
                        checked={checked}
                        onChange={() => onToggleCourse(key)}
                        className="h-3.5 w-3.5 cursor-pointer rounded border-slate-300 accent-sky-600 dark:border-slate-600"
                      />
                      <label
                        htmlFor={inputId}
                        className="min-w-0 cursor-pointer truncate text-xs text-slate-700 dark:text-slate-300"
                      >
                        {course.name}
                      </label>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
    </fieldset>
  );
}

export default function TodoSection() {
  const [settings, setSettings] = useState<TodoSettings>(DEFAULT_TODO_SETTINGS);
  const [fullWidth, setFullWidth] = useState<boolean>(DEFAULT_CARD_SETTINGS.fullWidth);
  const [courseGroups, setCourseGroups] = useState<OriginCourseGroup[]>([]);
  const [drafts, setDrafts] = useState<Partial<Record<NumericTodoField, string>>>({});
  const [error, setError] = useState<string | null>(null);

  const settingsRef = useRef<TodoSettings>(DEFAULT_TODO_SETTINGS);
  const inFlightRef = useRef(0);
  const writeSeqRef = useRef(0);
  const coursesSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const pendingNumbersRef = useRef<Partial<Record<NumericTodoField, number>>>({});
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const baseId = useId();
  const headingId = `${baseId}-heading`;
  const enableId = `${baseId}-enable`;
  const windowSelectId = `${baseId}-window`;
  const upcomingId = `${baseId}-upcoming-days`;
  const lookbackId = `${baseId}-lookback-days`;
  const canvasMissingId = `${baseId}-canvas-missing`;
  const progressEnableId = `${baseId}-progress-enable`;
  const progressHideIdleId = `${baseId}-progress-hide-idle`;
  const annEnableId = `${baseId}-ann-enable`;
  const annSnippetsId = `${baseId}-ann-snippets`;
  const compEnableId = `${baseId}-comp-enable`;
  const compGradedFirstId = `${baseId}-comp-graded-first`;
  const compSortId = `${baseId}-comp-sort`;
  const compScoresId = `${baseId}-comp-scores`;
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
    const pending = pendingNumbersRef.current;
    pendingNumbersRef.current = {};
    if (Object.keys(pending).length > 0) {
      commitPatch(pending);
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

    const loadCourses = () => {
      const seq = ++coursesSeqRef.current;
      void readKnownCourses()
        .then((groups) => {
          if (!cancelled && coursesSeqRef.current === seq) setCourseGroups(groups);
        })
        .catch(() => {});
    };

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

    loadCourses();

    const unwatchTodo = watchTodoSettings((next) => {
      if (cancelled || inFlightRef.current > 0) return;
      settingsRef.current = next;
      setSettings(next);
    });

    const unwatchCards = watchSettings((_s, nextCs) => {
      if (!cancelled) setFullWidth(nextCs.fullWidth);
    });

    const onLocalChanged = (changes: Record<string, unknown>, area: string) => {
      if (cancelled || area !== 'local') return;
      if (Object.keys(changes).some((k) => k.startsWith(KNOWN_COURSES_PREFIX))) {
        loadCourses();
      }
    };
    browser.storage.onChanged.addListener(onLocalChanged);

    return () => {
      cancelled = true;
      mountedRef.current = false;
      clearDebounce();
      unwatchTodo();
      unwatchCards();
      browser.storage.onChanged.removeListener(onLocalChanged);
    };
  }, []);

  function handleNumberChange(field: NumericTodoField, raw: string, min: number, max: number) {
    setDrafts((prev) => ({ ...prev, [field]: raw }));
    const trimmed = raw.trim();
    if (trimmed === '') return;
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) return;

    pendingNumbersRef.current[field] = clampInt(parsed, min, max);
    scheduleFlush();
  }

  function handleNumberBlur(field: NumericTodoField, min: number, max: number) {
    const draft = drafts[field];
    if (draft !== undefined) {
      const parsed = Number(draft.trim());
      if (draft.trim() !== '' && Number.isFinite(parsed)) {
        pendingNumbersRef.current[field] = clampInt(parsed, min, max);
      }
    }
    setDrafts((prev) => {
      if (!(field in prev)) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
    flushPendingNumbers();
  }

  function toggleDisabledCourse(
    field: 'disabledProgressCourses' | 'disabledAnnouncementCourses',
    key: string,
  ) {
    const current = settingsRef.current[field];
    const next = current.includes(key) ? current.filter((k) => k !== key) : [...current, key];
    commitPatch({ [field]: next });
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
          <label
            htmlFor={windowSelectId}
            className="text-xs font-medium text-slate-700 dark:text-slate-300"
          >
            {t.todo.windowLabel}
          </label>
          <select
            id={windowSelectId}
            value={settings.progressTimeframe}
            onChange={(e) =>
              commitPatch({ progressTimeframe: e.target.value as ProgressTimeframe })
            }
            className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-1 focus:ring-sky-600 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
          >
            {PROGRESS_TIMEFRAMES.map((tf) => (
              <option key={tf} value={tf}>
                {t.todo.progressTimeframeLabels[tf]}
              </option>
            ))}
          </select>
        </div>

        {settings.progressTimeframe === 'custom' && (
          <>
            <div className="flex items-center justify-between gap-3">
              <label htmlFor={lookbackId} className="text-xs font-medium text-slate-700 dark:text-slate-300">
                {t.todo.lookbackDaysLabel}
              </label>
              <input
                id={lookbackId}
                type="number"
                min={LOOKBACK_DAYS_MIN}
                max={LOOKBACK_DAYS_MAX}
                value={drafts.lookbackDays ?? String(settings.lookbackDays)}
                onChange={(e) =>
                  handleNumberChange('lookbackDays', e.target.value, LOOKBACK_DAYS_MIN, LOOKBACK_DAYS_MAX)
                }
                onBlur={() => handleNumberBlur('lookbackDays', LOOKBACK_DAYS_MIN, LOOKBACK_DAYS_MAX)}
                className="w-16 rounded-md border border-slate-300 bg-white px-2 py-1 text-right text-xs text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-1 focus:ring-sky-600 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="flex items-center justify-between gap-3">
              <label htmlFor={upcomingId} className="text-xs font-medium text-slate-700 dark:text-slate-300">
                {t.todo.upcomingDaysLabel}
              </label>
              <input
                id={upcomingId}
                type="number"
                min={UPCOMING_DAYS_MIN}
                max={UPCOMING_DAYS_MAX}
                value={drafts.upcomingDays ?? String(settings.upcomingDays)}
                onChange={(e) =>
                  handleNumberChange('upcomingDays', e.target.value, UPCOMING_DAYS_MIN, UPCOMING_DAYS_MAX)
                }
                onBlur={() => handleNumberBlur('upcomingDays', UPCOMING_DAYS_MIN, UPCOMING_DAYS_MAX)}
                className="w-16 rounded-md border border-slate-300 bg-white px-2 py-1 text-right text-xs text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-1 focus:ring-sky-600 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>
          </>
        )}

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
          {t.todo.progressSectionHeading}
        </h3>

        <SwitchRow
          id={progressEnableId}
          label={t.todo.progressEnableLabel}
          checked={settings.showProgressBars}
          onToggle={() =>
            commitPatch({ showProgressBars: !settingsRef.current.showProgressBars })
          }
        />

        <SwitchRow
          id={progressHideIdleId}
          label={t.todo.progressHideIdleLabel}
          checked={settings.progressHideIdleCourses}
          onToggle={() =>
            commitPatch({
              progressHideIdleCourses: !settingsRef.current.progressHideIdleCourses,
            })
          }
        />

        <CourseFilterList
          idPrefix={`${baseId}-prog-course`}
          label={t.todo.progressCoursesLabel}
          courseGroups={courseGroups}
          disabledKeys={settings.disabledProgressCourses}
          onToggleCourse={(key) => toggleDisabledCourse('disabledProgressCourses', key)}
        />
      </div>

      <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-700 dark:bg-slate-800/50">
        <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
          {t.todo.announcementsSectionHeading}
        </h3>

        <SwitchRow
          id={annEnableId}
          label={t.todo.announcementsEnableLabel}
          checked={settings.showAnnouncementsTab}
          onToggle={() =>
            commitPatch({ showAnnouncementsTab: !settingsRef.current.showAnnouncementsTab })
          }
        />

        <SwitchRow
          id={annSnippetsId}
          label={t.todo.announcementsSnippetsLabel}
          checked={settings.showAnnouncementSnippets}
          onToggle={() =>
            commitPatch({
              showAnnouncementSnippets: !settingsRef.current.showAnnouncementSnippets,
            })
          }
        />

        <CourseFilterList
          idPrefix={`${baseId}-ann-course`}
          label={t.todo.announcementsCoursesLabel}
          courseGroups={courseGroups}
          disabledKeys={settings.disabledAnnouncementCourses}
          onToggleCourse={(key) => toggleDisabledCourse('disabledAnnouncementCourses', key)}
        />
      </div>

      <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-700 dark:bg-slate-800/50">
        <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
          {t.todo.completedSectionHeading}
        </h3>

        <SwitchRow
          id={compEnableId}
          label={t.todo.completedEnableLabel}
          checked={settings.showCompletedTab}
          onToggle={() =>
            commitPatch({ showCompletedTab: !settingsRef.current.showCompletedTab })
          }
        />

        <SwitchRow
          id={compGradedFirstId}
          label={t.todo.completedGradedFirstLabel}
          checked={settings.completedGradedFirst}
          onToggle={() =>
            commitPatch({ completedGradedFirst: !settingsRef.current.completedGradedFirst })
          }
        />

        <div className="flex items-center justify-between gap-3">
          <label htmlFor={compSortId} className="text-xs font-medium text-slate-700 dark:text-slate-300">
            {t.todo.completedSortLabel}
          </label>
          <select
            id={compSortId}
            value={settings.completedSortDirection}
            onChange={(e) =>
              commitPatch({ completedSortDirection: e.target.value as CompletedSortDirection })
            }
            className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-1 focus:ring-sky-600 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
          >
            {COMPLETED_SORT_DIRECTIONS.map((dir) => (
              <option key={dir} value={dir}>
                {t.todo.completedSortOptions[dir]}
              </option>
            ))}
          </select>
        </div>

        <SwitchRow
          id={compScoresId}
          label={t.todo.completedShowScoresLabel}
          checked={settings.completedShowScores}
          onToggle={() =>
            commitPatch({ completedShowScores: !settingsRef.current.completedShowScores })
          }
        />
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
          fontSizeValue={drafts.fontSize ?? String(settings.fontSize)}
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
