import { browser } from 'wxt/browser';
import { getDashboardCards } from '../../lib/canvas/endpoints';
import {
  KNOWN_COURSES_PREFIX,
  knownCoursesKey,
  type KnownCourse,
} from '../../lib/storage/known-courses';

export { KNOWN_COURSES_PREFIX, knownCoursesKey, type KnownCourse };

const lastWrittenByOrigin = new Map<string, string>();

export function resetKnownCoursesState(): void {
  lastWrittenByOrigin.clear();
}

export async function recordKnownCourses(
  origin: string = globalThis.location?.origin ?? '',
): Promise<void> {
  if (!origin || !origin.startsWith('https://')) return;

  let dashboardCards;
  try {
    dashboardCards = await getDashboardCards();
  } catch {
    return;
  }

  const courses: KnownCourse[] = [];
  const seen = new Set<string>();
  for (const card of dashboardCards) {
    const id = card.courseId;
    const name = card.shortName.trim();
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    courses.push({ id, name });
  }

  const serialized = JSON.stringify(courses);
  if (lastWrittenByOrigin.get(origin) === serialized) return;

  try {
    await browser.storage.local.set({ [knownCoursesKey(origin)]: courses });
    lastWrittenByOrigin.set(origin, serialized);
  } catch {
    // Best-effort cache for the side panel; ignore storage failures.
  }
}

/**
 * Merges active courses into `knownCourses:<origin>` without overwriting user-friendly
 * `shortName` labels already captured from dashboard cards.
 */
export async function mergeKnownCoursesFromActive(
  origin: string,
  activeCourses: readonly { courseId: string; name: string; courseCode: string }[],
): Promise<void> {
  if (!origin || !origin.startsWith('https://') || activeCourses.length === 0) return;

  const key = knownCoursesKey(origin);
  let existingRaw: unknown;
  try {
    existingRaw = (await browser.storage.local.get(key))[key];
  } catch {
    return;
  }

  const merged: KnownCourse[] = [];
  const seen = new Set<string>();
  if (Array.isArray(existingRaw)) {
    for (const item of existingRaw) {
      if (typeof item !== 'object' || item === null) continue;
      const rec = item as Record<string, unknown>;
      const id = typeof rec.id === 'string' && rec.id.length > 0 ? rec.id : null;
      const name = typeof rec.name === 'string' && rec.name.trim().length > 0 ? rec.name.trim() : null;
      if (!id || !name || seen.has(id)) continue;
      seen.add(id);
      merged.push({ id, name });
    }
  }

  let added = false;
  for (const course of activeCourses) {
    const id = course.courseId.trim();
    const label = course.name.trim() || course.courseCode.trim();
    if (!id || !label || seen.has(id)) continue;
    seen.add(id);
    merged.push({ id, name: label });
    added = true;
  }

  if (!added) return;
  const serialized = JSON.stringify(merged);
  if (lastWrittenByOrigin.get(origin) === serialized) return;

  try {
    await browser.storage.local.set({ [key]: merged });
    lastWrittenByOrigin.set(origin, serialized);
  } catch {
    // Best-effort cache for the side panel; ignore storage failures.
  }
}
