import { canvasGetAll, canvasGetAllComplete, type PaginatedResult } from './api';
import { cached } from './cache';
import type {
  ActiveCourse,
  CourseScore,
  DashboardCard,
  PlannableType,
  UpcomingItem,
} from './types';

export type { PaginatedResult } from './api';
export type {
  ActiveCourse,
  CourseScore,
  DashboardCard,
  PlannableType,
  UpcomingItem,
} from './types';

const CARDS_TTL_MS = 10 * 60 * 1000;
const ACTIVE_COURSES_TTL_MS = 10 * 60 * 1000;
const SCORES_TTL_MS = 5 * 60 * 1000;
const ITEMS_TTL_MS = 5 * 60 * 1000;

const DASHBOARD_CARDS_PATH = '/api/v1/dashboard/dashboard_cards';
const ACTIVE_COURSES_PATH = '/api/v1/courses?enrollment_state=active&per_page=100';
const COURSE_SCORES_PATH =
  '/api/v1/courses?enrollment_state=active&include[]=total_scores&per_page=100';

const KNOWN_PLANNABLE_TYPES: ReadonlySet<PlannableType> = new Set([
  'assignment',
  'quiz',
  'discussion_topic',
  'calendar_event',
  'announcement',
  'planner_note',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toId(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'string' && value.trim().length > 0) return value;
  return null;
}

function toNonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

function toPlannableType(value: unknown): PlannableType {
  if (typeof value === 'string' && KNOWN_PLANNABLE_TYPES.has(value as PlannableType)) {
    return value as PlannableType;
  }
  return 'other';
}

function mapLocation(plannable: Record<string, unknown>): string | null {
  const name = toNonEmptyString(plannable.location_name);
  const address = toNonEmptyString(plannable.location_address);
  if (name && address && name !== address) return `${name}, ${address}`;
  return name ?? address;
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

function mapActiveCourse(raw: unknown): ActiveCourse | null {
  if (!isRecord(raw)) return null;
  const courseId = toId(raw.id);
  if (!courseId) return null;

  const courseCode = typeof raw.course_code === 'string' ? raw.course_code : '';
  const name = toNonEmptyString(raw.name) ?? toNonEmptyString(raw.course_code) ?? courseId;

  return {
    courseId,
    name,
    courseCode,
  };
}

function mapUpcomingItem(raw: unknown): UpcomingItem | null {
  if (!isRecord(raw) || !isRecord(raw.plannable)) return null;
  const id = toId(raw.plannable_id) ?? toId(raw.plannable.id);
  const title = toNonEmptyString(raw.plannable.title);
  if (!id || !title) return null;

  const plannableType = toPlannableType(raw.plannable_type);
  const submissions = isRecord(raw.submissions) ? raw.submissions : null;
  const override = isRecord(raw.planner_override) ? raw.planner_override : null;
  const assignmentId =
    plannableType === 'assignment' ? id : toId(raw.plannable.assignment_id);
  const overrideId = toId(override?.id);
  const markedComplete = override?.marked_complete === true;
  const isNonWork = plannableType === 'announcement' || plannableType === 'calendar_event';
  const isGraded =
    plannableType === 'assignment' ||
    plannableType === 'quiz' ||
    (plannableType === 'discussion_topic' &&
      (raw.plannable.assignment_id != null || submissions !== null));
  const rawCompleted =
    markedComplete ||
    submissions?.submitted === true ||
    submissions?.graded === true;

  return {
    id,
    plannableType,
    courseId: toId(raw.course_id),
    assignmentId,
    overrideId,
    markedComplete,
    title,
    dueAt:
      typeof raw.plannable_date === 'string' && raw.plannable_date.length > 0
        ? raw.plannable_date
        : null,
    startAt: toNonEmptyString(raw.plannable.start_at),
    endAt: toNonEmptyString(raw.plannable.end_at),
    allDay: raw.plannable.all_day === true,
    location: mapLocation(raw.plannable),
    isGraded,
    completed: isGraded && rawCompleted,
    url: resolveSameOriginUrl(raw.html_url),
    done: isNonWork || rawCompleted,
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

export function getCalendarPlannerItems(
  from: Date,
  to: Date,
  options?: { bypassCache?: boolean },
): Promise<PaginatedResult<UpcomingItem>> {
  const cacheName = `planner:${formatLocalDay(from)}:${formatLocalDay(to)}`;
  const path = `/api/v1/planner/items?start_date=${from.toISOString()}&end_date=${to.toISOString()}&per_page=100`;
  const load = async (): Promise<PaginatedResult<UpcomingItem>> => {
    const result = await canvasGetAllComplete<unknown>(path);
    const items: UpcomingItem[] = [];
    let droppedMalformed = 0;
    for (const raw of result.items) {
      const mapped = mapUpcomingItem(raw);
      if (mapped === null) droppedMalformed++;
      else items.push(mapped);
    }
    return {
      items,
      complete: result.complete && droppedMalformed === 0,
    };
  };
  return options?.bypassCache
    ? cached(cacheName, ITEMS_TTL_MS, load, Date.now, { bypassCache: true })
    : cached(cacheName, ITEMS_TTL_MS, load);
}

export function getActiveCourses(
  options?: { bypassCache?: boolean },
): Promise<PaginatedResult<ActiveCourse>> {
  const load = async (): Promise<PaginatedResult<ActiveCourse>> => {
    const result = await canvasGetAllComplete<unknown>(ACTIVE_COURSES_PATH);
    const items: ActiveCourse[] = [];
    let droppedMalformed = 0;
    for (const raw of result.items) {
      const mapped = mapActiveCourse(raw);
      if (mapped === null) droppedMalformed++;
      else items.push(mapped);
    }
    return {
      items,
      complete: result.complete && droppedMalformed === 0,
    };
  };
  return options?.bypassCache
    ? cached('active_courses', ACTIVE_COURSES_TTL_MS, load, Date.now, { bypassCache: true })
    : cached('active_courses', ACTIVE_COURSES_TTL_MS, load);
}

function mapMissingSubmission(raw: unknown): UpcomingItem | null {
  if (!isRecord(raw)) return null;
  const assignmentId = toId(raw.id);
  const title = toNonEmptyString(raw.name);
  if (!assignmentId || !title) return null;

  const quizId = toId(raw.quiz_id);
  const discussionId = isRecord(raw.discussion_topic) ? toId(raw.discussion_topic.id) : null;

  let plannableType: PlannableType;
  let id: string;
  if (raw.is_quiz_assignment === true || quizId !== null) {
    plannableType = 'quiz';
    id = quizId ?? assignmentId;
  } else if (discussionId !== null) {
    plannableType = 'discussion_topic';
    id = discussionId;
  } else {
    plannableType = 'assignment';
    id = assignmentId;
  }

  const override = isRecord(raw.planner_override) ? raw.planner_override : null;
  const overrideId = toId(override?.id);
  const markedComplete = override?.marked_complete === true;

  return {
    id,
    plannableType,
    courseId: toId(raw.course_id),
    assignmentId,
    overrideId,
    markedComplete,
    title,
    dueAt: toNonEmptyString(raw.due_at),
    startAt: null,
    endAt: null,
    allDay: false,
    location: null,
    isGraded: true,
    completed: markedComplete,
    url: resolveSameOriginUrl(raw.html_url),
    done: markedComplete,
    missing: true,
  };
}

export function getMissingSubmissions(
  courseIds: readonly string[],
  options?: { bypassCache?: boolean },
): Promise<PaginatedResult<UpcomingItem>> {
  const sortedIds = Array.from(
    new Set(courseIds.map((id) => id.trim()).filter((id) => id.length > 0)),
  ).sort();
  if (sortedIds.length === 0) {
    return Promise.resolve({ items: [], complete: true });
  }

  const cacheName = `missing:${sortedIds.join(',')}`;
  const courseParams = sortedIds
    .map((id) => `&course_ids[]=${encodeURIComponent(id)}`)
    .join('');
  const path = `/api/v1/users/self/missing_submissions?include[]=planner_overrides&filter[]=submittable&per_page=100${courseParams}`;

  const load = async (): Promise<PaginatedResult<UpcomingItem>> => {
    const result = await canvasGetAllComplete<unknown>(path);
    const items: UpcomingItem[] = [];
    let droppedMalformed = 0;
    for (const raw of result.items) {
      const mapped = mapMissingSubmission(raw);
      if (mapped === null) droppedMalformed++;
      else items.push(mapped);
    }
    return {
      items,
      complete: result.complete && droppedMalformed === 0,
    };
  };

  return options?.bypassCache
    ? cached(cacheName, ITEMS_TTL_MS, load, Date.now, { bypassCache: true })
    : cached(cacheName, ITEMS_TTL_MS, load);
}
