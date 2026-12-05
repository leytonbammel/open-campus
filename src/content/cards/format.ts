import type { CourseScore, UpcomingItem } from '../../lib/canvas/types';
import type { CardSettings } from '../../lib/storage/settings';
import { t } from '../../lib/strings';

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;
const MS_PER_DAY = 24 * MS_PER_HOUR;

const TIME_FORMAT = new Intl.DateTimeFormat('en-US', {
  hour: 'numeric',
  minute: '2-digit',
});

const WEEKDAY_FORMAT = new Intl.DateTimeFormat('en-US', {
  weekday: 'short',
});

const MONTH_DAY_FORMAT = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
});

function normalizeSpaces(value: string): string {
  return value.replace(/[\u202f\u00a0]/g, ' ');
}

function localDayDiff(from: Date, to: Date): number {
  const fromUtc = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
  const toUtc = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
  return Math.round((toUtc - fromUtc) / MS_PER_DAY);
}

export function formatScore(s: CourseScore | undefined): string | null {
  if (!s) return null;
  if (typeof s.score === 'number' && Number.isFinite(s.score)) {
    const rounded = Math.round(s.score * 10) / 10;
    return `${rounded}%`;
  }
  if (typeof s.grade === 'string' && s.grade.trim().length > 0) {
    return s.grade.trim();
  }
  return null;
}

export function formatDue(dueAt: string, now: Date): { text: string; overdue: boolean } {
  const due = new Date(dueAt);
  const dueMs = due.getTime();
  if (Number.isNaN(dueMs)) {
    return { text: '', overdue: false };
  }

  const diffMs = dueMs - now.getTime();
  if (diffMs < 0) {
    const monthDay = normalizeSpaces(MONTH_DAY_FORMAT.format(due));
    return { text: `${t.cards.overdue} · ${monthDay}`, overdue: true };
  }

  if (diffMs < MS_PER_HOUR) {
    const mins = Math.max(1, Math.floor(diffMs / MS_PER_MINUTE));
    return { text: `${t.cards.dueIn} ${mins} ${t.cards.dueMinutes}`, overdue: false };
  }

  const dayDiff = localDayDiff(now, due);
  if (dayDiff === 0) {
    const time = normalizeSpaces(TIME_FORMAT.format(due));
    return { text: `${t.cards.dueToday} ${time}`, overdue: false };
  }

  if (dayDiff === 1) {
    const time = normalizeSpaces(TIME_FORMAT.format(due));
    return { text: `${t.cards.dueTomorrow} ${time}`, overdue: false };
  }

  if (dayDiff >= 2 && dayDiff <= 6) {
    const weekday = normalizeSpaces(WEEKDAY_FORMAT.format(due));
    const time = normalizeSpaces(TIME_FORMAT.format(due));
    return { text: `${t.cards.due} ${weekday} ${time}`, overdue: false };
  }

  const monthDay = normalizeSpaces(MONTH_DAY_FORMAT.format(due));
  return { text: `${t.cards.due} ${monthDay}`, overdue: false };
}

export function pickItems(
  items: UpcomingItem[],
  courseId: string,
  cs: CardSettings,
  now: Date,
): UpcomingItem[] {
  const nowMs = now.getTime();
  const matched: Array<{ item: UpcomingItem; dueMs: number }> = [];

  for (const item of items) {
    if (item.courseId !== courseId || item.done || !item.dueAt) continue;
    const dueMs = Date.parse(item.dueAt);
    if (Number.isNaN(dueMs)) continue;
    if (!cs.showPastDue && dueMs < nowMs) continue;
    matched.push({ item, dueMs });
  }

  matched.sort((a, b) => a.dueMs - b.dueMs);
  const limit = Math.max(0, cs.assignmentCount);
  return matched.slice(0, limit).map((entry) => entry.item);
}
