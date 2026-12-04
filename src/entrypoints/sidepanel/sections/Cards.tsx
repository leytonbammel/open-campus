import { useEffect, useId, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import {
  DEFAULT_CARD_SETTINGS,
  getCardSettings,
  SettingsTooLargeError,
  updateCardSettings,
  watchSettings,
  type CardSettings,
} from '@/lib/storage/settings';
import { t } from '@/lib/strings';
import { isHexColor, isSafeImageUrl } from '@/lib/themes/schema';

const KNOWN_COURSES_PREFIX = 'knownCourses:';
const DEBOUNCE_MS = 400;
const ASSIGNMENT_COUNT_MIN = 1;
const ASSIGNMENT_COUNT_MAX = 10;

interface KnownCourse {
  id: string;
  name: string;
}

interface OriginCourseGroup {
  origin: string;
  hostname: string;
  courses: KnownCourse[];
}

type BooleanCardKey = keyof typeof t.cards.toggles;

const APPEARANCE_TOGGLES: readonly BooleanCardKey[] = [
  'useThemePalette',
  'useThemeImages',
  'gradient',
  'hideOverlay',
];

const EXTRAS_TOGGLES: readonly BooleanCardKey[] = [
  'showGrades',
  'gradesOnHover',
  'showAssignments',
  'showPastDue',
];

const LAYOUT_TOGGLES: readonly BooleanCardKey[] = ['condensed', 'fullWidth'];

function clampAssignmentCount(value: number): number {
  return Math.min(ASSIGNMENT_COUNT_MAX, Math.max(ASSIGNMENT_COUNT_MIN, Math.round(value)));
}

function parseHostname(origin: string): string {
  try {
    return new URL(origin).hostname || origin;
  } catch {
    return origin;
  }
}

function parseCourseList(raw: unknown): KnownCourse[] {
  if (!Array.isArray(raw)) return [];
  const out: KnownCourse[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue;
    const record = item as Record<string, unknown>;
    const id = typeof record.id === 'string' && record.id.length > 0 ? record.id : null;
    const name = typeof record.name === 'string' && record.name.trim().length > 0 ? record.name.trim() : null;
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name });
  }
  return out;
}

async function readKnownCourses(): Promise<OriginCourseGroup[]> {
  const all = await browser.storage.local.get(null);
  const groups: OriginCourseGroup[] = [];
  for (const [key, value] of Object.entries(all)) {
    if (!key.startsWith(KNOWN_COURSES_PREFIX)) continue;
    const origin = key.slice(KNOWN_COURSES_PREFIX.length);
    if (!origin) continue;
    const courses = parseCourseList(value);
    if (courses.length === 0) continue;
    groups.push({ origin, hostname: parseHostname(origin), courses });
  }
  groups.sort((a, b) => a.hostname.localeCompare(b.hostname) || a.origin.localeCompare(b.origin));
  return groups;
}

interface ToggleRowProps {
  id: string;
  label: string;
  checked: boolean;
  onToggle: () => void;
}

function ToggleRow({ id, label, checked, onToggle }: ToggleRowProps) {
  return (
    <div className="flex items-center justify-between gap-3">
      <label htmlFor={id} className="text-xs font-medium text-slate-700 dark:text-slate-300">
        {label}
      </label>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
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

export default function CardsSection() {
  const [cardSettings, setCardSettings] = useState<CardSettings>(DEFAULT_CARD_SETTINGS);
  const [courseGroups, setCourseGroups] = useState<OriginCourseGroup[]>([]);
  const [countDraft, setCountDraft] = useState<string | null>(null);
  const [colorDrafts, setColorDrafts] = useState<Record<string, string>>({});
  const [imageDrafts, setImageDrafts] = useState<Record<string, string>>({});
  const [colorErrors, setColorErrors] = useState<Record<string, string>>({});
  const [imageErrors, setImageErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const cardSettingsRef = useRef<CardSettings>(DEFAULT_CARD_SETTINGS);
  const hasLiveOrLocalUpdateRef = useRef(false);
  const writeSeqRef = useRef(0);
  const coursesSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const pendingColorsRef = useRef<Map<string, string | null>>(new Map());
  const pendingImagesRef = useRef<Map<string, string | null>>(new Map());
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const baseId = useId();
  const headingId = `${baseId}-heading`;
  const countInputId = `${baseId}-assignment-count`;

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;

    const refreshCourses = () => {
      const seq = ++coursesSeqRef.current;
      readKnownCourses()
        .then((groups) => {
          if (!cancelled && coursesSeqRef.current === seq) setCourseGroups(groups);
        })
        .catch(() => {
          if (!cancelled && coursesSeqRef.current === seq) setError(t.cards.loadError);
        });
    };

    const unsubscribeSettings = watchSettings((_s, nextCardSettings) => {
      if (cancelled) return;
      hasLiveOrLocalUpdateRef.current = true;
      writeSeqRef.current += 1;
      cardSettingsRef.current = nextCardSettings;
      setCardSettings(nextCardSettings);
    });

    const onLocalStorageChanged = (changes: Record<string, unknown>, area: string) => {
      if (area !== 'local') return;
      if (Object.keys(changes).some((k) => k.startsWith(KNOWN_COURSES_PREFIX))) {
        refreshCourses();
      }
    };
    browser.storage.onChanged.addListener(onLocalStorageChanged);

    getCardSettings()
      .then((initial) => {
        if (cancelled || hasLiveOrLocalUpdateRef.current) return;
        cardSettingsRef.current = initial;
        setCardSettings(initial);
      })
      .catch(() => {
        if (!cancelled) setError(t.cards.loadError);
      });

    refreshCourses();

    return () => {
      cancelled = true;
      mountedRef.current = false;
      unsubscribeSettings();
      browser.storage.onChanged.removeListener(onLocalStorageChanged);
      if (debounceTimerRef.current !== null) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, []);

  function commitCardPatch(patch: Partial<CardSettings>, onSuccess?: () => void) {
    setError(null);
    hasLiveOrLocalUpdateRef.current = true;
    const seq = ++writeSeqRef.current;
    const next: CardSettings = { ...cardSettingsRef.current, ...patch };
    cardSettingsRef.current = next;
    setCardSettings(next);

    void updateCardSettings(patch)
      .then(() => {
        if (mountedRef.current) onSuccess?.();
      })
      .catch((err: unknown) => {
        if (!mountedRef.current) return;
        setError(err instanceof SettingsTooLargeError ? t.cards.tooLarge : t.cards.saveError);
        void getCardSettings()
          .then((persisted) => {
            if (!mountedRef.current || writeSeqRef.current !== seq) return;
            cardSettingsRef.current = persisted;
            setCardSettings(persisted);
          })
          .catch(() => {});
      });
  }

  function handleToggle(key: BooleanCardKey) {
    const nextValue = !cardSettingsRef.current[key];
    commitCardPatch({ [key]: nextValue });
  }

  function handleAssignmentCountChange(raw: string) {
    if (raw === '') {
      setCountDraft('');
      return;
    }
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed)) return;
    const clamped = clampAssignmentCount(parsed);
    setCountDraft(null);
    commitCardPatch({ assignmentCount: clamped });
  }

  function clearDebounceTimer() {
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }

  function flushPendingPerCard() {
    clearDebounceTimer();
    const hasColors = pendingColorsRef.current.size > 0;
    const hasImages = pendingImagesRef.current.size > 0;
    if (!hasColors && !hasImages) return;

    const patch: Partial<CardSettings> = {};
    const flushedColors = new Map(pendingColorsRef.current);
    const flushedImages = new Map(pendingImagesRef.current);

    if (hasColors) {
      const nextColors = { ...cardSettingsRef.current.perCardColors };
      for (const [courseId, val] of flushedColors) {
        if (val === null) delete nextColors[courseId];
        else nextColors[courseId] = val;
      }
      patch.perCardColors = nextColors;
      pendingColorsRef.current.clear();
    }

    if (hasImages) {
      const nextImages = { ...cardSettingsRef.current.perCardImages };
      for (const [courseId, val] of flushedImages) {
        if (val === null) delete nextImages[courseId];
        else nextImages[courseId] = val;
      }
      patch.perCardImages = nextImages;
      pendingImagesRef.current.clear();
    }

    commitCardPatch(patch, () => {
      if (flushedColors.size > 0) {
        setColorDrafts((prev) => {
          const next = { ...prev };
          for (const [courseId, val] of flushedColors) {
            if (next[courseId] === (val ?? '')) delete next[courseId];
          }
          return next;
        });
      }
      if (flushedImages.size > 0) {
        setImageDrafts((prev) => {
          const next = { ...prev };
          for (const [courseId, val] of flushedImages) {
            if (next[courseId] === (val ?? '')) delete next[courseId];
          }
          return next;
        });
      }
    });
  }

  function schedulePerCardFlush() {
    clearDebounceTimer();
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      flushPendingPerCard();
    }, DEBOUNCE_MS);
  }

  function handleCourseColorChange(courseId: string, raw: string) {
    setColorDrafts((prev) => ({ ...prev, [courseId]: raw }));

    if (raw === '' || isHexColor(raw)) {
      setColorErrors((prev) => {
        if (!(courseId in prev)) return prev;
        const next = { ...prev };
        delete next[courseId];
        return next;
      });
      pendingColorsRef.current.set(courseId, raw === '' ? null : raw);
      schedulePerCardFlush();
    } else {
      pendingColorsRef.current.delete(courseId);
      setColorErrors((prev) => ({ ...prev, [courseId]: t.cards.invalidColor }));
    }
  }

  function handleCourseImageChange(courseId: string, raw: string) {
    setImageDrafts((prev) => ({ ...prev, [courseId]: raw }));

    if (raw === '' || isSafeImageUrl(raw)) {
      setImageErrors((prev) => {
        if (!(courseId in prev)) return prev;
        const next = { ...prev };
        delete next[courseId];
        return next;
      });
      pendingImagesRef.current.set(courseId, raw === '' ? null : raw);
      schedulePerCardFlush();
    } else {
      pendingImagesRef.current.delete(courseId);
      setImageErrors((prev) => ({ ...prev, [courseId]: t.cards.invalidImageUrl }));
    }
  }

  function handleResetCourse(courseId: string) {
    pendingColorsRef.current.delete(courseId);
    pendingImagesRef.current.delete(courseId);

    setColorDrafts((prev) => {
      if (!(courseId in prev)) return prev;
      const next = { ...prev };
      delete next[courseId];
      return next;
    });
    setImageDrafts((prev) => {
      if (!(courseId in prev)) return prev;
      const next = { ...prev };
      delete next[courseId];
      return next;
    });
    setColorErrors((prev) => {
      if (!(courseId in prev)) return prev;
      const next = { ...prev };
      delete next[courseId];
      return next;
    });
    setImageErrors((prev) => {
      if (!(courseId in prev)) return prev;
      const next = { ...prev };
      delete next[courseId];
      return next;
    });

    const nextColors = { ...cardSettingsRef.current.perCardColors };
    const nextImages = { ...cardSettingsRef.current.perCardImages };
    delete nextColors[courseId];
    delete nextImages[courseId];

    commitCardPatch({ perCardColors: nextColors, perCardImages: nextImages });
  }

  function renderCourseRow(course: KnownCourse, rowKey: string) {
    const colorValue =
      course.id in colorDrafts ? colorDrafts[course.id]! : (cardSettings.perCardColors[course.id] ?? '');
    const imageValue =
      course.id in imageDrafts ? imageDrafts[course.id]! : (cardSettings.perCardImages[course.id] ?? '');
    const colorErr = colorErrors[course.id];
    const imageErr = imageErrors[course.id];

    const colorInputId = `${baseId}-color-${rowKey}`;
    const colorErrorId = `${colorInputId}-error`;
    const imageInputId = `${baseId}-image-${rowKey}`;
    const imageErrorId = `${imageInputId}-error`;

    return (
      <li
        key={rowKey}
        className="space-y-2 rounded-md border border-slate-200 bg-white p-2.5 dark:border-slate-700 dark:bg-slate-900/60"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
            {course.name}
          </span>
          <button
            type="button"
            onClick={() => handleResetCourse(course.id)}
            className="shrink-0 cursor-pointer rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            {t.cards.resetCourse}
          </button>
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={colorInputId}
              className="text-[11px] font-medium text-slate-700 dark:text-slate-300"
            >
              {t.cards.courseColorLabel}
            </label>
            <div className="flex items-center gap-1.5">
              <input
                type="color"
                aria-label={`${course.name} ${t.cards.colorPickerSuffix}`}
                value={isHexColor(colorValue) ? colorValue : '#64748b'}
                onChange={(e) => handleCourseColorChange(course.id, e.target.value)}
                onBlur={flushPendingPerCard}
                className="h-6 w-7 cursor-pointer rounded border border-slate-300 bg-transparent p-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:border-slate-600"
              />
              <input
                id={colorInputId}
                type="text"
                value={colorValue}
                placeholder={t.cards.courseColorPlaceholder}
                onChange={(e) => handleCourseColorChange(course.id, e.target.value)}
                onBlur={flushPendingPerCard}
                aria-invalid={colorErr ? 'true' : undefined}
                aria-describedby={colorErr ? colorErrorId : undefined}
                className={`w-24 rounded border bg-white px-1.5 py-0.5 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:bg-slate-900 dark:text-slate-100 ${
                  colorErr ? 'border-red-500 dark:border-red-400' : 'border-slate-300 dark:border-slate-600'
                }`}
              />
            </div>
          </div>
          {colorErr && (
            <p id={colorErrorId} role="alert" className="text-[11px] text-red-700 dark:text-red-300">
              {colorErr}
            </p>
          )}
        </div>

        <div className="space-y-1">
          <label
            htmlFor={imageInputId}
            className="block text-[11px] font-medium text-slate-700 dark:text-slate-300"
          >
            {t.cards.courseImageLabel}
          </label>
          <input
            id={imageInputId}
            type="url"
            value={imageValue}
            placeholder={t.cards.courseImagePlaceholder}
            onChange={(e) => handleCourseImageChange(course.id, e.target.value)}
            onBlur={flushPendingPerCard}
            aria-invalid={imageErr ? 'true' : undefined}
            aria-describedby={imageErr ? imageErrorId : undefined}
            className={`w-full rounded border bg-white px-2 py-1 text-xs text-slate-900 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:bg-slate-900 dark:text-slate-100 ${
              imageErr ? 'border-red-500 dark:border-red-400' : 'border-slate-300 dark:border-slate-600'
            }`}
          />
          {imageErr && (
            <p id={imageErrorId} role="alert" className="text-[11px] text-red-700 dark:text-red-300">
              {imageErr}
            </p>
          )}
        </div>
      </li>
    );
  }

  return (
    <section aria-labelledby={headingId} className="space-y-4">
      <h2 id={headingId} className="text-sm font-semibold text-slate-900 dark:text-slate-100">
        {t.cards.heading}
      </h2>

      {error && (
        <p
          role="alert"
          className="rounded-md border border-red-200 bg-red-50 px-2.5 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/60 dark:text-red-300"
        >
          {error}
        </p>
      )}

      <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/50 p-3 dark:border-slate-700 dark:bg-slate-800/50">
        <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
          {t.cards.appearanceHeading}
        </h3>
        {APPEARANCE_TOGGLES.map((key) => (
          <ToggleRow
            key={key}
            id={`${baseId}-toggle-${key}`}
            label={t.cards.toggles[key]}
            checked={cardSettings[key]}
            onToggle={() => handleToggle(key)}
          />
        ))}
      </div>

      <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/50 p-3 dark:border-slate-700 dark:bg-slate-800/50">
        <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
          {t.cards.extrasHeading}
        </h3>
        {EXTRAS_TOGGLES.map((key) => (
          <ToggleRow
            key={key}
            id={`${baseId}-toggle-${key}`}
            label={t.cards.toggles[key]}
            checked={cardSettings[key]}
            onToggle={() => handleToggle(key)}
          />
        ))}
        <div className="flex items-center justify-between gap-3 pt-1">
          <label
            htmlFor={countInputId}
            className="text-xs font-medium text-slate-700 dark:text-slate-300"
          >
            {t.cards.assignmentCountLabel}
          </label>
          <input
            id={countInputId}
            type="number"
            min={ASSIGNMENT_COUNT_MIN}
            max={ASSIGNMENT_COUNT_MAX}
            value={countDraft ?? String(cardSettings.assignmentCount)}
            onChange={(e) => handleAssignmentCountChange(e.target.value)}
            onBlur={() => setCountDraft(null)}
            className="w-16 rounded-md border border-slate-300 bg-white px-2 py-1 text-right text-xs text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
          />
        </div>
      </div>

      <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/50 p-3 dark:border-slate-700 dark:bg-slate-800/50">
        <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
          {t.cards.layoutHeading}
        </h3>
        {LAYOUT_TOGGLES.map((key) => (
          <ToggleRow
            key={key}
            id={`${baseId}-toggle-${key}`}
            label={t.cards.toggles[key]}
            checked={cardSettings[key]}
            onToggle={() => handleToggle(key)}
          />
        ))}
      </div>

      <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/50 p-3 dark:border-slate-700 dark:bg-slate-800/50">
        <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
          {t.cards.perCourseHeading}
        </h3>

        {courseGroups.length === 0 ? (
          <p className="text-xs text-slate-600 dark:text-slate-400">{t.cards.emptyCourses}</p>
        ) : courseGroups.length === 1 ? (
          <ul className="space-y-2">
            {courseGroups[0]!.courses.map((course) =>
              renderCourseRow(course, `${courseGroups[0]!.origin}:${course.id}`),
            )}
          </ul>
        ) : (
          <div className="space-y-3">
            {courseGroups.map((group) => (
              <div key={group.origin} className="space-y-1.5">
                <h4 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  {group.hostname}
                </h4>
                <ul className="space-y-2">
                  {group.courses.map((course) =>
                    renderCourseRow(course, `${group.origin}:${course.id}`),
                  )}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
