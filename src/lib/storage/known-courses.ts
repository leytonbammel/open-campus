import { browser } from 'wxt/browser';

export const KNOWN_COURSES_PREFIX = 'knownCourses:';

export interface KnownCourse {
  id: string;
  name: string;
}

export interface OriginCourseGroup {
  origin: string;
  hostname: string;
  courses: KnownCourse[];
}

export function knownCoursesKey(origin: string): string {
  return `${KNOWN_COURSES_PREFIX}${origin}`;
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
    const name =
      typeof record.name === 'string' && record.name.trim().length > 0 ? record.name.trim() : null;
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name });
  }
  return out;
}

interface StorageWithGetKeys {
  getKeys?: () => Promise<string[]>;
}

export async function readKnownCourses(): Promise<OriginCourseGroup[]> {
  const local = browser.storage.local as typeof browser.storage.local & StorageWithGetKeys;
  let items: Record<string, unknown>;

  if (typeof local.getKeys === 'function') {
    try {
      const keys = (await local.getKeys()).filter((k) => k.startsWith(KNOWN_COURSES_PREFIX));
      items = keys.length > 0 ? await local.get(keys) : {};
    } catch {
      items = await local.get(null);
    }
  } else {
    items = await local.get(null);
  }

  const groups: OriginCourseGroup[] = [];
  for (const [key, value] of Object.entries(items)) {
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
