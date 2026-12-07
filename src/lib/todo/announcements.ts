import type { CourseAnnouncement } from '../canvas/types';
import { courseKey } from '../storage/calendar-store';
import type { ProgressTimeframe } from '../storage/todo-settings';
import { resolveSidebarWindow } from './window';

export interface BuildAnnouncementsInput {
  announcements: readonly CourseAnnouncement[];
  origin: string;
  disabledCourseKeys: readonly string[];
  announcementsDays?: number;
  progressTimeframe?: ProgressTimeframe;
  lookbackDays?: number;
  upcomingDays?: number;
  now: Date;
}

export function computeAnnouncementsWindow(
  now: Date,
  pastDays: number,
): { from: Date; to: Date } {
  const from = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - Math.max(0, Math.round(pastDays)),
    0,
    0,
    0,
    0,
  );
  const to = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    23,
    59,
    59,
    999,
  );
  return { from, to };
}

export function buildAnnouncementsList(input: BuildAnnouncementsInput): CourseAnnouncement[] {
  const {
    announcements,
    origin,
    disabledCourseKeys,
    announcementsDays,
    progressTimeframe,
    lookbackDays,
    upcomingDays,
    now,
  } = input;
  const disabled = new Set(disabledCourseKeys);
  const pastDays =
    progressTimeframe !== undefined
      ? resolveSidebarWindow(now, {
          progressTimeframe,
          lookbackDays: lookbackDays ?? announcementsDays ?? 14,
          upcomingDays: upcomingDays ?? 14,
        }).pastDays
      : (announcementsDays ?? lookbackDays ?? 14);
  const { from, to } = computeAnnouncementsWindow(now, pastDays);
  const fromMs = from.getTime();
  const toMs = to.getTime();

  const seen = new Set<string>();
  const entries: Array<{ item: CourseAnnouncement; postedMs: number }> = [];

  for (const item of announcements) {
    if (seen.has(item.id)) continue;
    if (origin && disabled.has(courseKey(origin, item.courseId))) continue;
    const postedMs = Date.parse(item.postedAt);
    if (!Number.isFinite(postedMs) || postedMs < fromMs || postedMs > toMs) continue;
    seen.add(item.id);
    entries.push({ item, postedMs });
  }

  entries.sort((a, b) => {
    if (a.postedMs !== b.postedMs) return b.postedMs - a.postedMs;
    const titleCmp = a.item.title.localeCompare(b.item.title, undefined, { sensitivity: 'base' });
    if (titleCmp !== 0) return titleCmp;
    return a.item.id.localeCompare(b.item.id);
  });

  return entries.map((e) => e.item);
}
