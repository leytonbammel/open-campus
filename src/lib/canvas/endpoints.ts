import { canvasGetAll } from './api';
import { cached } from './cache';
import type { CourseScore, DashboardCard, UpcomingItem } from './types';

export type { CourseScore, DashboardCard, UpcomingItem } from './types';

const CARDS_TTL_MS = 10 * 60 * 1000;
const SCORES_TTL_MS = 5 * 60 * 1000;
const ITEMS_TTL_MS = 5 * 60 * 1000;

const DASHBOARD_CARDS_PATH = '/api/v1/dashboard/dashboard_cards';
const COURSE_SCORES_PATH =
  '/api/v1/courses?enrollment_state=active&include[]=total_scores&per_page=100';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toId(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'string' && value.trim().length > 0) return value;
  return null;
}

function formatLocalDay(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function resolveSameOriginUrl(htmlUrl: unknown): string {
  if (typeof htmlUrl !== 'string' || htmlUrl.trim().length === 0) return '#';
  try {
    const resolved = new URL(htmlUrl, location.origin);
    if (resolved.origin === 'null' || resolved.origin !== location.origin) return '#';
    return resolved.href;
  } catch {
    return '#';
  }
}

function mapDashboardCard(raw: unknown): DashboardCard | null {
  if (!isRecord(raw)) return null;
  const courseId = toId(raw.id);
  const shortName =
    typeof raw.shortName === 'string' && raw.shortName.trim().length > 0 ? raw.shortName : null;
  if (!courseId || !shortName) return null;

  return {
    courseId,
    shortName,
    courseCode: typeof raw.courseCode === 'string' ? raw.courseCode : '',
    href: typeof raw.href === 'string' ? raw.href : '',
    image: typeof raw.image === 'string' && raw.image.length > 0 ? raw.image : null,
  };
}

function mapCourseScore(raw: unknown): CourseScore | null {
  if (!isRecord(raw)) return null;
  const courseId = toId(raw.id);
  if (!courseId) return null;

  if (raw.hide_final_grades === true || !Array.isArray(raw.enrollments)) {
    return { courseId, score: null, grade: null };
  }

  const student = raw.enrollments.find((entry) => isRecord(entry) && entry.type === 'student');
  if (!isRecord(student)) {
    return { courseId, score: null, grade: null };
  }

  const rawScore = student.computed_current_score;
  const score = typeof rawScore === 'number' && Number.isFinite(rawScore) ? rawScore : null;

  const rawGrade = student.computed_current_grade;
  const grade = typeof rawGrade === 'string' && rawGrade.trim().length > 0 ? rawGrade : null;

  return { courseId, score, grade };
}

function mapUpcomingItem(raw: unknown): UpcomingItem | null {
  if (!isRecord(raw) || !isRecord(raw.plannable)) return null;
  const id = toId(raw.plannable_id) ?? toId(raw.plannable.id);
  const title =
    typeof raw.plannable.title === 'string' && raw.plannable.title.trim().length > 0
      ? raw.plannable.title
      : null;
  if (!id || !title) return null;

  const submissions = isRecord(raw.submissions) ? raw.submissions : null;
  const override = isRecord(raw.planner_override) ? raw.planner_override : null;
  const isNonWork =
    raw.plannable_type === 'announcement' || raw.plannable_type === 'calendar_event';

  return {
    courseId: toId(raw.course_id),
    title,
    dueAt:
      typeof raw.plannable_date === 'string' && raw.plannable_date.length > 0
        ? raw.plannable_date
        : null,
    url: resolveSameOriginUrl(raw.html_url),
    done:
      isNonWork ||
      override?.marked_complete === true ||
      submissions?.submitted === true ||
      submissions?.graded === true,
    missing: submissions?.missing === true,
  };
}

export function getDashboardCards(): Promise<DashboardCard[]> {
  return cached('dashboard_cards', CARDS_TTL_MS, async () => {
    const raw = await canvasGetAll<unknown>(DASHBOARD_CARDS_PATH);
    return raw.map(mapDashboardCard).filter((card): card is DashboardCard => card !== null);
  });
}

export async function getCourseScores(): Promise<Map<string, CourseScore>> {
  const scores = await cached('course_scores', SCORES_TTL_MS, async () => {
    const raw = await canvasGetAll<unknown>(COURSE_SCORES_PATH);
    return raw.map(mapCourseScore).filter((score): score is CourseScore => score !== null);
  });
  return new Map(scores.map((score) => [score.courseId, score]));
}

export function getUpcomingItems(from: Date): Promise<UpcomingItem[]> {
  const cacheName = `planner:${formatLocalDay(from)}`;
  const path = `/api/v1/planner/items?start_date=${from.toISOString()}&per_page=100`;
  return cached(cacheName, ITEMS_TTL_MS, async () => {
    const raw = await canvasGetAll<unknown>(path);
    return raw.map(mapUpcomingItem).filter((item): item is UpcomingItem => item !== null);
  });
}
