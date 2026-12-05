import { ALL_DAY_REMINDER_MINUTES } from './config';
import type { ActiveCourse, UpcomingItem } from '../canvas/types';
import { courseKey } from '../storage/calendar-store';
import { t } from '../strings';

const DUE_EVENT_DURATION_MS = 30 * 60 * 1000;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export type GoogleEventTime = { dateTime: string } | { date: string };

export interface GoogleReminderOverride {
  method: 'popup';
  minutes: number;
}

export interface GoogleExtendedPrivate {
  ocOrigin: string;
  ocUserId: string;
  ocItemType: string;
  ocItemId: string;
}

export interface GoogleEventBody {
  summary: string;
  description: string;
  location?: string;
  start: GoogleEventTime;
  end: GoogleEventTime;
  reminders: { useDefault: false; overrides: GoogleReminderOverride[] };
  source?: { title: string; url: string };
  extendedProperties: { private: GoogleExtendedPrivate };
}

export interface MapItemInput {
  item: UpcomingItem;
  course: ActiveCourse | null;
  origin: string;
  userId: string;
  remindersMinutes: readonly number[];
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

function formatDateParts(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function extractDateOnly(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const match = DATE_ONLY_RE.exec(trimmed);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    return isValidCalendarDate(year, month, day) ? formatDateParts(year, month, day) : null;
  }
  const ms = Date.parse(trimmed);
  if (Number.isNaN(ms)) return null;
  const dt = new Date(ms);
  return formatDateParts(dt.getFullYear(), dt.getMonth() + 1, dt.getDate());
}

function addDaysToDateOnly(dateStr: string, days: number): string {
  const match = DATE_ONLY_RE.exec(dateStr);
  if (!match) {
    throw new Error(`Invalid date-only string: ${dateStr}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(Date.UTC(year, month - 1, day + days));
  return formatDateParts(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

function parseDateOnlyLocalMs(dateStr: string): number {
  const match = DATE_ONLY_RE.exec(dateStr);
  if (!match) return NaN;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!isValidCalendarDate(year, month, day)) return NaN;
  return new Date(year, month - 1, day, 0, 0, 0, 0).getTime();
}

function parseEventTimeMs(time: { dateTime?: string; date?: string } | undefined): number {
  if (!time) return NaN;
  if (typeof time.dateTime === 'string' && time.dateTime.length > 0) {
    return Date.parse(time.dateTime);
  }
  if (typeof time.date === 'string' && time.date.length > 0) {
    return parseDateOnlyLocalMs(time.date);
  }
  return NaN;
}

export function computeSyncWindow(now: Date, windowWeeks: number): { start: Date; end: Date } {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const end = new Date(
    start.getFullYear(),
    start.getMonth(),
    start.getDate() + windowWeeks * 7,
    0,
    0,
    0,
    0,
  );
  return { start, end };
}

export function addWeeksIso(iso: string, weeks: number): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) {
    throw new Error(`Invalid ISO timestamp: ${iso}`);
  }
  return new Date(ms + weeks * WEEK_MS).toISOString();
}

export function isSyncableItem(
  item: UpcomingItem,
  activeCourseIds: ReadonlySet<string>,
  disabledCourses: Readonly<Record<string, true>>,
  origin: string,
): boolean {
  const typeAllowed =
    item.plannableType === 'assignment' ||
    item.plannableType === 'quiz' ||
    item.plannableType === 'calendar_event' ||
    (item.plannableType === 'discussion_topic' && item.isGraded);
  if (!typeAllowed) return false;

  if (item.courseId !== null) {
    if (!activeCourseIds.has(item.courseId)) return false;
    if (disabledCourses[courseKey(origin, item.courseId)] === true) return false;
  } else if (item.plannableType !== 'calendar_event') {
    return false;
  }

  if (item.plannableType === 'calendar_event') {
    const raw = item.startAt ?? item.dueAt;
    if (item.allDay) return extractDateOnly(raw) !== null;
    return raw !== null && !Number.isNaN(Date.parse(raw));
  }

  return item.dueAt !== null && !Number.isNaN(Date.parse(item.dueAt));
}

/**
 * Maps a syncable Canvas `UpcomingItem` into a Google Calendar event body.
 * Callers must filter items with `isSyncableItem` first; throws if required date fields are missing or invalid.
 */
export function mapItemToEventBody(input: MapItemInput): GoogleEventBody {
  const { item, course, origin, userId, remindersMinutes } = input;
  // Never read item.done: it is forced true for calendar_event & announcement for the dashboard.
  const isDone = item.plannableType !== 'calendar_event' && item.completed;

  const courseLabel = course ? course.courseCode.trim() || course.name.trim() : '';
  const baseSummary = courseLabel ? `${courseLabel}: ${item.title}` : item.title;
  const summary = isDone ? `${t.calendar.donePrefix}${baseSummary}` : baseSummary;

  let start: GoogleEventTime;
  let end: GoogleEventTime;

  if (item.plannableType === 'calendar_event' && item.allDay) {
    const startDate = extractDateOnly(item.startAt ?? item.dueAt);
    if (!startDate) {
      throw new Error(`Invalid all-day date for Canvas item ${item.id}`);
    }
    const endDate = extractDateOnly(item.endAt);
    const lastInclusive = endDate && endDate > startDate ? endDate : startDate;
    start = { date: startDate };
    end = { date: addDaysToDateOnly(lastInclusive, 1) };
  } else if (item.plannableType === 'calendar_event') {
    const startMs = Date.parse(item.startAt ?? item.dueAt ?? '');
    if (Number.isNaN(startMs)) {
      throw new Error(`Invalid start time for Canvas item ${item.id}`);
    }
    const parsedEndMs = item.endAt ? Date.parse(item.endAt) : NaN;
    const endMs =
      !Number.isNaN(parsedEndMs) && parsedEndMs >= startMs
        ? parsedEndMs
        : startMs + DUE_EVENT_DURATION_MS;
    start = { dateTime: new Date(startMs).toISOString() };
    end = { dateTime: new Date(endMs).toISOString() };
  } else {
    const startMs = Date.parse(item.dueAt ?? '');
    if (Number.isNaN(startMs)) {
      throw new Error(`Invalid dueAt for Canvas item ${item.id}`);
    }
    start = { dateTime: new Date(startMs).toISOString() };
    end = { dateTime: new Date(startMs + DUE_EVENT_DURATION_MS).toISOString() };
  }

  let overrides: GoogleReminderOverride[];
  if (isDone) {
    overrides = [];
  } else if (item.plannableType === 'calendar_event' && item.allDay) {
    overrides = [{ method: 'popup', minutes: ALL_DAY_REMINDER_MINUTES }];
  } else {
    overrides = remindersMinutes.map((minutes) => ({ method: 'popup', minutes }));
  }

  const hasValidUrl = item.url.length > 0 && item.url !== '#';
  const body: GoogleEventBody = {
    summary,
    description: hasValidUrl ? `${t.calendar.openInCanvas}${item.url}` : '',
    start,
    end,
    reminders: { useDefault: false, overrides },
    extendedProperties: {
      private: {
        ocOrigin: origin,
        ocUserId: userId,
        ocItemType: item.plannableType,
        ocItemId: item.id,
      },
    },
  };

  if (item.location && item.location.trim().length > 0) {
    body.location = item.location;
  }

  if (hasValidUrl) {
    body.source = { title: t.calendar.sourceTitle, url: item.url };
  }

  return body;
}

export function eventStartMs(start: { dateTime?: string; date?: string } | undefined): number {
  return parseEventTimeMs(start);
}

export function eventEndMs(end: { dateTime?: string; date?: string } | undefined): number {
  return parseEventTimeMs(end);
}
