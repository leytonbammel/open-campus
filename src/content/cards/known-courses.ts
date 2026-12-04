import { browser } from 'wxt/browser';
import { getDashboardCards } from '../../lib/canvas/endpoints';

export const KNOWN_COURSES_PREFIX = 'knownCourses:';

export interface KnownCourse {
  id: string;
  name: string;
}

const lastWrittenByOrigin = new Map<string, string>();

export function knownCoursesKey(origin: string): string {
  return `${KNOWN_COURSES_PREFIX}${origin}`;
}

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
