import {
  CanvasApiError,
  canvasFetch,
  canvasGetAll,
  canvasGetAllComplete,
  type CanvasRequestOptions,
  type PaginatedResult,
} from './api';
import { cached, type CacheOptions } from './cache';
import type {
  ActiveCourse,
  AssignmentGroupRules,
  CourseAnnouncement,
  CourseAssignment,
  CourseAssignmentGroup,
  CourseAssignmentSubmission,
  CourseGradingData,
  CourseScore,
  DashboardCard,
  GradingSchemeEntry,
  GradingType,
  PlannableType,
  UpcomingItem,
} from './types';

export type { CanvasRequestOptions, PaginatedResult } from './api';
export type EndpointOptions = CanvasRequestOptions & { bypassCache?: boolean };
export type {
  ActiveCourse,
  AssignmentGroupRules,
  CourseAnnouncement,
  CourseAssignment,
  CourseAssignmentGroup,
  CourseAssignmentSubmission,
  CourseGradingData,
  CourseScore,
  DashboardCard,
  GradingSchemeEntry,
  GradingType,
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

function toRequestOptions(options?: EndpointOptions): CanvasRequestOptions | undefined {
  if (!options || (options.origin === undefined && options.credentials === undefined)) {
    return undefined;
  }
  return { origin: options.origin, credentials: options.credentials };
}

function toCacheOptions(options?: EndpointOptions): CacheOptions | undefined {
  if (
    !options ||
    (options.bypassCache !== true &&
      options.origin === undefined &&
      options.credentials === undefined)
  ) {
    return undefined;
  }
  return {
    ...(options.bypassCache ? { bypassCache: true } : {}),
    ...(options.origin !== undefined ? { origin: options.origin } : {}),
    ...(options.credentials !== undefined ? { credentials: options.credentials } : {}),
  };
}

function cachedEndpoint<T>(
  name: string,
  ttlMs: number,
  load: () => Promise<T>,
  options?: EndpointOptions,
): Promise<T> {
  const cacheOpts = toCacheOptions(options);
  return cacheOpts ? cached(name, ttlMs, load, Date.now, cacheOpts) : cached(name, ttlMs, load);
}

function resolveSameOriginUrl(htmlUrl: unknown, baseOrigin: string = location.origin): string {
  if (typeof htmlUrl !== 'string' || htmlUrl.trim().length === 0) return '#';
  try {
    const resolved = new URL(htmlUrl, baseOrigin);
    if (resolved.origin === 'null' || resolved.origin !== baseOrigin) return '#';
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

function mapUpcomingItem(raw: unknown, baseOrigin: string = location.origin): UpcomingItem | null {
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
    url: resolveSameOriginUrl(raw.html_url, baseOrigin),
    done: isNonWork || rawCompleted,
    missing: submissions?.missing === true,
  };
}

export function getDashboardCards(options?: EndpointOptions): Promise<DashboardCard[]> {
  const reqOpts = toRequestOptions(options);
  return cachedEndpoint(
    'dashboard_cards',
    CARDS_TTL_MS,
    async () => {
      const raw = reqOpts
        ? await canvasGetAll<unknown>(DASHBOARD_CARDS_PATH, undefined, reqOpts)
        : await canvasGetAll<unknown>(DASHBOARD_CARDS_PATH);
      return raw.map(mapDashboardCard).filter((card): card is DashboardCard => card !== null);
    },
    options,
  );
}

export async function getCourseScores(options?: EndpointOptions): Promise<Map<string, CourseScore>> {
  const reqOpts = toRequestOptions(options);
  const scores = await cachedEndpoint(
    'course_scores',
    SCORES_TTL_MS,
    async () => {
      const raw = reqOpts
        ? await canvasGetAll<unknown>(COURSE_SCORES_PATH, undefined, reqOpts)
        : await canvasGetAll<unknown>(COURSE_SCORES_PATH);
      return raw.map(mapCourseScore).filter((score): score is CourseScore => score !== null);
    },
    options,
  );
  return new Map(scores.map((score) => [score.courseId, score]));
}

export function getUpcomingItems(from: Date, options?: EndpointOptions): Promise<UpcomingItem[]> {
  const reqOpts = toRequestOptions(options);
  const baseOrigin = options?.origin ?? location.origin;
  const cacheName = `planner:${formatLocalDay(from)}`;
  const path = `/api/v1/planner/items?start_date=${from.toISOString()}&per_page=100`;
  return cachedEndpoint(
    cacheName,
    ITEMS_TTL_MS,
    async () => {
      const raw = reqOpts
        ? await canvasGetAll<unknown>(path, undefined, reqOpts)
        : await canvasGetAll<unknown>(path);
      return raw
        .map((entry) => mapUpcomingItem(entry, baseOrigin))
        .filter((item): item is UpcomingItem => item !== null);
    },
    options,
  );
}

export function getCalendarPlannerItems(
  from: Date,
  to: Date,
  options?: EndpointOptions,
): Promise<PaginatedResult<UpcomingItem>> {
  const reqOpts = toRequestOptions(options);
  const baseOrigin = options?.origin ?? location.origin;
  const cacheName = `planner:${formatLocalDay(from)}:${formatLocalDay(to)}`;
  const path = `/api/v1/planner/items?start_date=${from.toISOString()}&end_date=${to.toISOString()}&per_page=100`;
  const load = async (): Promise<PaginatedResult<UpcomingItem>> => {
    const result = reqOpts
      ? await canvasGetAllComplete<unknown>(path, undefined, reqOpts)
      : await canvasGetAllComplete<unknown>(path);
    const items: UpcomingItem[] = [];
    let droppedMalformed = 0;
    for (const raw of result.items) {
      const mapped = mapUpcomingItem(raw, baseOrigin);
      if (mapped === null) droppedMalformed++;
      else items.push(mapped);
    }
    return {
      items,
      complete: result.complete && droppedMalformed === 0,
    };
  };
  return cachedEndpoint(cacheName, ITEMS_TTL_MS, load, options);
}

export function getActiveCourses(
  options?: EndpointOptions,
): Promise<PaginatedResult<ActiveCourse>> {
  const reqOpts = toRequestOptions(options);
  const load = async (): Promise<PaginatedResult<ActiveCourse>> => {
    const result = reqOpts
      ? await canvasGetAllComplete<unknown>(ACTIVE_COURSES_PATH, undefined, reqOpts)
      : await canvasGetAllComplete<unknown>(ACTIVE_COURSES_PATH);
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
  return cachedEndpoint('active_courses', ACTIVE_COURSES_TTL_MS, load, options);
}

function mapMissingSubmission(raw: unknown, baseOrigin: string = location.origin): UpcomingItem | null {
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
    url: resolveSameOriginUrl(raw.html_url, baseOrigin),
    done: markedComplete,
    missing: true,
  };
}

export function getMissingSubmissions(
  courseIds: readonly string[],
  options?: EndpointOptions,
): Promise<PaginatedResult<UpcomingItem>> {
  const sortedIds = Array.from(
    new Set(courseIds.map((id) => id.trim()).filter((id) => id.length > 0)),
  ).sort();
  if (sortedIds.length === 0) {
    return Promise.resolve({ items: [], complete: true });
  }

  const reqOpts = toRequestOptions(options);
  const baseOrigin = options?.origin ?? location.origin;
  const cacheName = `missing:${sortedIds.join(',')}`;
  const courseParams = sortedIds
    .map((id) => `&course_ids[]=${encodeURIComponent(id)}`)
    .join('');
  const path = `/api/v1/users/self/missing_submissions?include[]=planner_overrides&filter[]=submittable&per_page=100${courseParams}`;

  const load = async (): Promise<PaginatedResult<UpcomingItem>> => {
    const result = reqOpts
      ? await canvasGetAllComplete<unknown>(path, undefined, reqOpts)
      : await canvasGetAllComplete<unknown>(path);
    const items: UpcomingItem[] = [];
    let droppedMalformed = 0;
    for (const raw of result.items) {
      const mapped = mapMissingSubmission(raw, baseOrigin);
      if (mapped === null) droppedMalformed++;
      else items.push(mapped);
    }
    return {
      items,
      complete: result.complete && droppedMalformed === 0,
    };
  };

  return cachedEndpoint(cacheName, ITEMS_TTL_MS, load, options);
}

const CONCURRENT_COURSE_FETCHES = 4;
const COURSE_CONTEXT_RE = /^course_(.+)$/;
const KNOWN_GRADING_TYPES: ReadonlySet<GradingType> = new Set([
  'points',
  'percent',
  'letter_grade',
  'gpa_scale',
  'pass_fail',
  'not_graded',
]);

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  const worker = async (): Promise<void> => {
    while (nextIndex < items.length) {
      const idx = nextIndex++;
      results[idx] = await fn(items[idx]!);
    }
  };

  const workerCount = Math.min(Math.max(1, limit), items.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}

function isCoursePermissionStatus(err: unknown): boolean {
  return err instanceof CanvasApiError && (err.status === 401 || err.status === 403 || err.status === 404);
}

function decodeHtmlEntities(text: string): string {
  return text.replace(
    /&(#x[0-9a-f]+|#\d+|nbsp|amp|lt|gt|quot|apos|#39);/gi,
    (_full, entity: string) => {
      const lower = entity.toLowerCase();
      if (lower === 'nbsp') return ' ';
      if (lower === 'amp') return '&';
      if (lower === 'lt') return '<';
      if (lower === 'gt') return '>';
      if (lower === 'quot') return '"';
      if (lower === 'apos' || lower === '#39') return "'";
      if (lower.startsWith('#x')) {
        const code = Number.parseInt(lower.slice(2), 16);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : '';
      }
      if (lower.startsWith('#')) {
        const code = Number.parseInt(lower.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : '';
      }
      return '';
    },
  );
}

/** Strips HTML to a clean single-line plain-text snippet without touching the live DOM. */
export function stripHtmlToSnippet(html: unknown, maxLength = 160): string {
  if (typeof html !== 'string' || html.trim().length === 0) return '';
  const withoutBlocks = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<(?:br\s*\/?|\/(?:p|div|li|h[1-6]|tr|blockquote))\b[^>]*>/gi, ' ')
    .replace(/<[^>]*>/g, '');
  const decoded = decodeHtmlEntities(withoutBlocks).replace(/\s+/g, ' ').trim();
  if (decoded.length <= maxLength) return decoded;
  const slice = decoded.slice(0, Math.max(1, maxLength - 1)).trimEnd();
  return `${slice}…`;
}

function mapAnnouncement(raw: unknown, baseOrigin: string = location.origin): CourseAnnouncement | null {
  if (!isRecord(raw)) return null;
  const id = toId(raw.id);
  const title = toNonEmptyString(raw.title);
  if (!id || !title) return null;

  let courseId: string | null = null;
  if (typeof raw.context_code === 'string') {
    const match = COURSE_CONTEXT_RE.exec(raw.context_code.trim());
    if (match?.[1]) courseId = match[1];
  }
  courseId ??= toId(raw.course_id);
  if (!courseId) return null;

  const postedAt =
    toNonEmptyString(raw.posted_at) ??
    toNonEmptyString(raw.delayed_post_at) ??
    toNonEmptyString(raw.created_at);
  if (!postedAt || !Number.isFinite(Date.parse(postedAt))) return null;

  const author = isRecord(raw.author) ? raw.author : null;

  return {
    id,
    courseId,
    title,
    postedAt,
    url: resolveSameOriginUrl(raw.html_url, baseOrigin),
    snippet: stripHtmlToSnippet(raw.message),
    unread: raw.read_state === 'unread',
    authorName: toNonEmptyString(author?.display_name),
  };
}

export function getCourseAnnouncements(
  courseIds: readonly string[],
  from: Date,
  to: Date,
  options?: EndpointOptions,
): Promise<PaginatedResult<CourseAnnouncement>> {
  const sortedIds = Array.from(
    new Set(courseIds.map((id) => id.trim()).filter((id) => id.length > 0)),
  ).sort();
  if (sortedIds.length === 0) {
    return Promise.resolve({ items: [], complete: true });
  }

  const reqOpts = toRequestOptions(options);
  const baseOrigin = options?.origin ?? location.origin;
  const cacheName = `announcements:${sortedIds.join(',')}:${formatLocalDay(from)}:${formatLocalDay(to)}`;
  const buildPath = (ids: readonly string[]) => {
    const contexts = ids.map((id) => `&context_codes[]=course_${encodeURIComponent(id)}`).join('');
    return (
      `/api/v1/announcements?per_page=50&active_only=true` +
      `&start_date=${encodeURIComponent(from.toISOString())}` +
      `&end_date=${encodeURIComponent(to.toISOString())}` +
      contexts
    );
  };

  const mapRawList = (rawItems: readonly unknown[]): { items: CourseAnnouncement[]; dropped: number } => {
    const items: CourseAnnouncement[] = [];
    let dropped = 0;
    for (const raw of rawItems) {
      const mapped = mapAnnouncement(raw, baseOrigin);
      if (mapped === null) dropped++;
      else items.push(mapped);
    }
    return { items, dropped };
  };

  const load = async (): Promise<PaginatedResult<CourseAnnouncement>> => {
    try {
      const result = reqOpts
        ? await canvasGetAllComplete<unknown>(buildPath(sortedIds), undefined, reqOpts)
        : await canvasGetAllComplete<unknown>(buildPath(sortedIds));
      const { items, dropped } = mapRawList(result.items);
      return { items, complete: result.complete && dropped === 0 };
    } catch (err: unknown) {
      // Canvas rejects the whole batched announcements call if any single course lacks
      // "View Announcements" permission. Fall back per-course so other courses still load.
      if (!isCoursePermissionStatus(err) || sortedIds.length <= 1) {
        throw err;
      }

      const settled = await mapWithConcurrency(
        sortedIds,
        CONCURRENT_COURSE_FETCHES,
        async (id) => {
          try {
            const res = reqOpts
              ? await canvasGetAllComplete<unknown>(buildPath([id]), undefined, reqOpts)
              : await canvasGetAllComplete<unknown>(buildPath([id]));
            return { ok: true as const, res };
          } catch (courseErr: unknown) {
            if (isCoursePermissionStatus(courseErr)) {
              return { ok: true as const, res: { items: [] as unknown[], complete: true } };
            }
            return { ok: false as const, err: courseErr };
          }
        },
      );

      let anyOk = false;
      let firstError: unknown = null;
      const merged: CourseAnnouncement[] = [];
      let complete = true;

      for (const entry of settled) {
        if (!entry.ok) {
          firstError ??= entry.err;
          complete = false;
          continue;
        }
        anyOk = true;
        const { items, dropped } = mapRawList(entry.res.items);
        merged.push(...items);
        if (!entry.res.complete || dropped > 0) complete = false;
      }

      if (!anyOk && firstError !== null) {
        throw firstError;
      }
      return { items: merged, complete };
    }
  };

  return cachedEndpoint(cacheName, ITEMS_TTL_MS, load, options);
}

function toGradingType(value: unknown): GradingType {
  if (typeof value === 'string' && KNOWN_GRADING_TYPES.has(value as GradingType)) {
    return value as GradingType;
  }
  return 'points';
}

function mapCourseAssignmentSubmission(raw: unknown): CourseAssignmentSubmission | null {
  if (!isRecord(raw)) return null;
  const workflowState = typeof raw.workflow_state === 'string' ? raw.workflow_state : '';
  const score = typeof raw.score === 'number' && Number.isFinite(raw.score) ? raw.score : null;
  const grade = toNonEmptyString(raw.grade);
  const submittedAt = toNonEmptyString(raw.submitted_at);
  const gradedAt = toNonEmptyString(raw.graded_at);
  const excused = raw.excused === true;
  const missing = raw.missing === true;
  const graded =
    !excused &&
    (workflowState === 'graded' || gradedAt !== null || score !== null || grade !== null);
  const submitted =
    submittedAt !== null || workflowState === 'submitted' || workflowState === 'pending_review';

  return {
    submitted,
    graded,
    excused,
    missing,
    score,
    grade,
    submittedAt,
    gradedAt,
  };
}

function mapCourseAssignment(
  raw: unknown,
  fallbackCourseId: string,
  fallbackGroupId: string | null = null,
  baseOrigin: string = location.origin,
): CourseAssignment | null {
  if (!isRecord(raw)) return null;
  if (raw.published === false) return null;

  const id = toId(raw.id);
  const title = toNonEmptyString(raw.name);
  if (!id || !title) return null;

  const courseId = toId(raw.course_id) ?? fallbackCourseId;
  const quizId = toId(raw.quiz_id);
  const discussionId = isRecord(raw.discussion_topic) ? toId(raw.discussion_topic.id) : null;

  let plannableType: 'assignment' | 'quiz' | 'discussion_topic';
  let plannableId: string;
  if (raw.is_quiz_assignment === true || quizId !== null) {
    plannableType = 'quiz';
    plannableId = quizId ?? id;
  } else if (discussionId !== null) {
    plannableType = 'discussion_topic';
    plannableId = discussionId;
  } else {
    plannableType = 'assignment';
    plannableId = id;
  }

  const pointsPossible =
    typeof raw.points_possible === 'number' && Number.isFinite(raw.points_possible)
      ? raw.points_possible
      : null;

  return {
    id,
    plannableType,
    plannableId,
    courseId,
    assignmentGroupId: toId(raw.assignment_group_id) ?? fallbackGroupId,
    title,
    dueAt: toNonEmptyString(raw.due_at),
    url: resolveSameOriginUrl(raw.html_url, baseOrigin),
    pointsPossible,
    gradingType: toGradingType(raw.grading_type),
    omitFromFinalGrade: raw.omit_from_final_grade === true,
    submission: mapCourseAssignmentSubmission(raw.submission),
  };
}

function getCourseAssignmentsSingle(
  courseId: string,
  options?: EndpointOptions,
): Promise<CourseAssignment[]> {
  const reqOpts = toRequestOptions(options);
  const baseOrigin = options?.origin ?? location.origin;
  const cacheName = `course_assignments:${courseId}`;
  const path = `/api/v1/courses/${encodeURIComponent(courseId)}/assignments?include[]=submission&per_page=100`;
  const load = async (): Promise<CourseAssignment[]> => {
    const raw = reqOpts
      ? await canvasGetAll<unknown>(path, undefined, reqOpts)
      : await canvasGetAll<unknown>(path);
    return raw
      .map((entry) => mapCourseAssignment(entry, courseId, null, baseOrigin))
      .filter((item): item is CourseAssignment => item !== null);
  };
  return cachedEndpoint(cacheName, ITEMS_TTL_MS, load, options);
}

export async function getCoursesAssignments(
  courseIds: readonly string[],
  options?: EndpointOptions,
): Promise<Map<string, CourseAssignment[]>> {
  const sortedIds = Array.from(
    new Set(courseIds.map((id) => id.trim()).filter((id) => id.length > 0)),
  ).sort();
  if (sortedIds.length === 0) return new Map();

  const settled = await mapWithConcurrency(
    sortedIds,
    CONCURRENT_COURSE_FETCHES,
    async (courseId) => {
      try {
        const items = await getCourseAssignmentsSingle(courseId, options);
        return { courseId, ok: true as const, items };
      } catch (err: unknown) {
        if (isCoursePermissionStatus(err)) {
          return { courseId, ok: true as const, items: [] as CourseAssignment[] };
        }
        return { courseId, ok: false as const, err };
      }
    },
  );

  const result = new Map<string, CourseAssignment[]>();
  let anyOk = false;
  let firstError: unknown = null;
  for (const entry of settled) {
    if (entry.ok) {
      anyOk = true;
      result.set(entry.courseId, entry.items);
    } else {
      firstError ??= entry.err;
      result.set(entry.courseId, []);
    }
  }
  if (!anyOk && firstError !== null) {
    throw firstError;
  }
  return result;
}

function mapAssignmentGroupRules(raw: unknown): AssignmentGroupRules {
  if (!isRecord(raw)) {
    return { dropLowest: 0, dropHighest: 0, neverDropIds: [] };
  }
  const dropLowest =
    typeof raw.drop_lowest === 'number' && Number.isFinite(raw.drop_lowest) && raw.drop_lowest > 0
      ? Math.floor(raw.drop_lowest)
      : 0;
  const dropHighest =
    typeof raw.drop_highest === 'number' && Number.isFinite(raw.drop_highest) && raw.drop_highest > 0
      ? Math.floor(raw.drop_highest)
      : 0;
  const neverDropIds = Array.isArray(raw.never_drop)
    ? raw.never_drop.map(toId).filter((id): id is string => id !== null)
    : [];
  return { dropLowest, dropHighest, neverDropIds };
}

function mapAssignmentGroup(
  raw: unknown,
  courseId: string,
  baseOrigin: string = location.origin,
): CourseAssignmentGroup | null {
  if (!isRecord(raw)) return null;
  const id = toId(raw.id);
  const name = toNonEmptyString(raw.name);
  if (!id || !name) return null;

  const groupWeight =
    typeof raw.group_weight === 'number' && Number.isFinite(raw.group_weight) && raw.group_weight > 0
      ? raw.group_weight
      : 0;
  const rawAssignments = Array.isArray(raw.assignments) ? raw.assignments : [];
  const assignments = rawAssignments
    .map((entry) => mapCourseAssignment(entry, courseId, id, baseOrigin))
    .filter((item): item is CourseAssignment => item !== null);

  return {
    id,
    name,
    groupWeight,
    rules: mapAssignmentGroupRules(raw.rules),
    assignments,
  };
}

function mapGradingScheme(raw: unknown): GradingSchemeEntry[] {
  if (!Array.isArray(raw)) return [];
  const parsed: GradingSchemeEntry[] = [];
  for (const entry of raw) {
    if (isRecord(entry)) {
      const name = toNonEmptyString(entry.name);
      const value =
        typeof entry.value === 'number' && Number.isFinite(entry.value) ? entry.value : null;
      if (name && value !== null) parsed.push({ name, value });
    } else if (Array.isArray(entry) && entry.length >= 2) {
      const name = toNonEmptyString(entry[0]);
      const value =
        typeof entry[1] === 'number' && Number.isFinite(entry[1]) ? entry[1] : null;
      if (name && value !== null) parsed.push({ name, value });
    }
  }
  if (parsed.length === 0) return [];

  const maxVal = Math.max(...parsed.map((e) => e.value));
  const scale = maxVal <= 1.5 ? 100 : 1;
  return parsed
    .map((e) => ({
      name: e.name,
      value: Math.round(e.value * scale * 100) / 100,
    }))
    .sort((a, b) => b.value - a.value);
}

interface CourseGradeMeta {
  courseId: string;
  courseName: string;
  courseCode: string;
  applyAssignmentGroupWeights: boolean;
  hideFinalGrades: boolean;
  currentScore: number | null;
  currentGrade: string | null;
  gradingScheme: GradingSchemeEntry[];
}

export async function getCourseGradingData(
  courseId: string,
  options?: EndpointOptions,
): Promise<CourseGradingData> {
  const cleanId = courseId.trim();
  const reqOpts = toRequestOptions(options);
  const baseOrigin = options?.origin ?? location.origin;
  const metaCacheName = `course_grade_meta:${cleanId}`;
  const groupsCacheName = `course_assignment_groups:${cleanId}`;

  const loadMeta = async (): Promise<CourseGradeMeta> => {
    const path = `/api/v1/courses/${encodeURIComponent(cleanId)}?include[]=total_scores&include[]=grading_scheme`;
    const { data } = reqOpts
      ? await canvasFetch<unknown>(path, reqOpts)
      : await canvasFetch<unknown>(path);
    const rec = isRecord(data) ? data : {};
    const score = mapCourseScore(rec);
    return {
      courseId: toId(rec.id) ?? cleanId,
      courseName: toNonEmptyString(rec.name) ?? toNonEmptyString(rec.course_code) ?? cleanId,
      courseCode: typeof rec.course_code === 'string' ? rec.course_code : '',
      applyAssignmentGroupWeights: rec.apply_assignment_group_weights === true,
      hideFinalGrades: rec.hide_final_grades === true,
      currentScore: score?.score ?? null,
      currentGrade: score?.grade ?? null,
      gradingScheme: mapGradingScheme(rec.grading_scheme),
    };
  };

  const loadGroups = async (): Promise<CourseAssignmentGroup[]> => {
    const path = `/api/v1/courses/${encodeURIComponent(cleanId)}/assignment_groups?include[]=assignments&include[]=submission&per_page=100`;
    const raw = reqOpts
      ? await canvasGetAll<unknown>(path, undefined, reqOpts)
      : await canvasGetAll<unknown>(path);
    return raw
      .map((entry) => mapAssignmentGroup(entry, cleanId, baseOrigin))
      .filter((group): group is CourseAssignmentGroup => group !== null);
  };

  const [meta, groups] = await Promise.all([
    cachedEndpoint(metaCacheName, ITEMS_TTL_MS, loadMeta, options),
    cachedEndpoint(groupsCacheName, ITEMS_TTL_MS, loadGroups, options),
  ]);

  return {
    ...meta,
    groups,
  };
}
