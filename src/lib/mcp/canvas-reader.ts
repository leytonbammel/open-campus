import { CanvasApiError, canvasFetch, canvasGetAll, canvasGetAllComplete } from '../canvas/api';
import {
  getActiveCourses,
  getCalendarPlannerItems,
  getCourseGradingData,
  getCourseScores,
  getMissingSubmissions,
} from '../canvas/endpoints';
import type { ActiveCourse, CourseGradingData, CourseScore, UpcomingItem } from '../canvas/types';
import { detectFileFormat } from './file-extractor';
import { htmlToReadableText } from './text';

// Strictly GET-only Canvas API reader for MCP tools.
// Imports NOTHING from `src/lib/canvas/write.ts`.
// Every URL is constructed locally from a validated Canvas origin and validated numeric IDs.

const ALLOWED_BUCKETS = new Set([
  'past',
  'overdue',
  'undated',
  'ungraded',
  'unsubmitted',
  'upcoming',
  'future',
]);

export type AssignmentBucket =
  | 'past'
  | 'overdue'
  | 'undated'
  | 'ungraded'
  | 'unsubmitted'
  | 'upcoming'
  | 'future';

export function isAssignmentBucket(value: unknown): value is AssignmentBucket {
  return typeof value === 'string' && ALLOWED_BUCKETS.has(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toId(value: unknown): string | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value);
  if (typeof value === 'string' && value.trim().length > 0) return value.trim();
  return null;
}

function toStringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function toNumberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function resolveCanvasUrl(rawUrl: unknown, origin: string): string | null {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) return null;
  try {
    const resolved = new URL(rawUrl, origin);
    if (resolved.origin !== origin) return null;
    return resolved.href;
  } catch {
    return null;
  }
}

export interface McpSubmissionSummary {
  submitted: boolean;
  graded: boolean;
  missing: boolean;
  late: boolean;
  excused: boolean;
  score: number | null;
  grade: string | null;
  submitted_at: string | null;
  graded_at: string | null;
}

function mapSubmission(raw: unknown): McpSubmissionSummary | null {
  if (!isRecord(raw)) return null;
  const workflowState = typeof raw.workflow_state === 'string' ? raw.workflow_state : '';
  const score = toNumberOrNull(raw.score);
  const grade = toStringOrNull(raw.grade);
  const submittedAt = toStringOrNull(raw.submitted_at);
  const gradedAt = toStringOrNull(raw.graded_at);
  const excused = raw.excused === true;
  return {
    submitted:
      submittedAt !== null ||
      workflowState === 'submitted' ||
      workflowState === 'pending_review' ||
      workflowState === 'graded',
    graded: !excused && (workflowState === 'graded' || gradedAt !== null || score !== null || grade !== null),
    missing: raw.missing === true,
    late: raw.late === true,
    excused,
    score,
    grade,
    submitted_at: submittedAt,
    graded_at: gradedAt,
  };
}

export interface McpSyllabusResult {
  course_id: string;
  name: string;
  course_code: string;
  syllabus_text: string;
  truncated: boolean;
}

export interface McpAssignmentSummary {
  id: string;
  name: string;
  due_at: string | null;
  points_possible: number | null;
  grading_type: string | null;
  submission_types: string[];
  published: boolean;
  html_url: string | null;
  submission: McpSubmissionSummary | null;
}

export interface McpRubricCriterion {
  description: string;
  long_description: string | null;
  points: number | null;
  ratings: Array<{ description: string; points: number | null }>;
}

export interface McpAssignmentDetail extends McpAssignmentSummary {
  unlock_at: string | null;
  lock_at: string | null;
  allowed_extensions: string[];
  description_text: string;
  description_truncated: boolean;
  rubric: McpRubricCriterion[];
}

export interface McpModuleItem {
  id: string;
  title: string;
  type: string;
  content_id: string | null;
  indent: number;
  html_url: string | null;
}

export interface McpModuleSummary {
  id: string;
  name: string;
  position: number | null;
  state: string | null;
  unlock_at: string | null;
  items: McpModuleItem[];
}

export interface McpCourseFileSummary {
  id: string;
  display_name: string;
  content_type: string | null;
  size_bytes: number | null;
  updated_at: string | null;
  locked: boolean;
  supported_for_read: boolean;
}

export interface McpFileDownloadInfo {
  id: string;
  display_name: string;
  content_type: string | null;
  size_bytes: number | null;
  locked: boolean;
  download_url: string | null;
  credentials: 'omit' | 'include';
}

export interface McpAnnouncementSummary {
  id: string;
  course_id: string;
  title: string;
  posted_at: string;
  author_name: string | null;
  unread: boolean;
  message_text: string;
  message_truncated: boolean;
  html_url: string | null;
}

export interface McpDiscussionSummary {
  id: string;
  title: string;
  posted_at: string | null;
  last_reply_at: string | null;
  author_name: string | null;
  reply_count: number | null;
  pinned: boolean;
  locked: boolean;
  message_text: string;
  message_truncated: boolean;
  html_url: string | null;
}

export interface McpCanvasReader {
  getActiveCourses(origin: string): Promise<ActiveCourse[]>;
  getCourseSyllabus(origin: string, courseId: string): Promise<McpSyllabusResult>;
  getCourseAssignments(
    origin: string,
    courseId: string,
    bucket?: AssignmentBucket,
  ): Promise<McpAssignmentSummary[]>;
  getAssignmentDetail(
    origin: string,
    courseId: string,
    assignmentId: string,
  ): Promise<McpAssignmentDetail>;
  getCourseModules(origin: string, courseId: string): Promise<McpModuleSummary[]>;
  getCourseFiles(origin: string, courseId: string, search?: string): Promise<McpCourseFileSummary[]>;
  getCourseFileDownloadInfo(
    origin: string,
    courseId: string,
    fileId: string,
  ): Promise<McpFileDownloadInfo>;
  getCourseAnnouncements(
    origin: string,
    courseIds: readonly string[],
    from: Date,
    to: Date,
  ): Promise<McpAnnouncementSummary[]>;
  getCourseDiscussions(origin: string, courseId: string): Promise<McpDiscussionSummary[]>;
  getCourseScores(origin: string): Promise<Map<string, CourseScore>>;
  getCourseGradingData(origin: string, courseId: string): Promise<CourseGradingData>;
  getUpcomingSnapshot(
    origin: string,
    allowedCourseIds: readonly string[],
    from: Date,
    to: Date,
  ): Promise<{ courses: ActiveCourse[]; items: UpcomingItem[] }>;
}

const SW_OPTIONS = (origin: string) => ({ origin, credentials: 'include' as const });

function isCoursePermissionStatus(err: unknown): boolean {
  return err instanceof CanvasApiError && (err.status === 401 || err.status === 403 || err.status === 404);
}

export const defaultCanvasReader: McpCanvasReader = {
  async getActiveCourses(origin) {
    const res = await getActiveCourses(SW_OPTIONS(origin));
    return res.items;
  },

  async getCourseSyllabus(origin, courseId) {
    const { data } = await canvasFetch<unknown>(
      `/api/v1/courses/${encodeURIComponent(courseId)}?include[]=syllabus_body`,
      SW_OPTIONS(origin),
    );
    const rec = isRecord(data) ? data : {};
    const { text, truncated } = htmlToReadableText(rec.syllabus_body, 30_000);
    return {
      course_id: toId(rec.id) ?? courseId,
      name: toStringOrNull(rec.name) ?? toStringOrNull(rec.course_code) ?? courseId,
      course_code: typeof rec.course_code === 'string' ? rec.course_code : '',
      syllabus_text: text,
      truncated,
    };
  },

  async getCourseAssignments(origin, courseId, bucket) {
    const bucketParam = bucket ? `&bucket=${encodeURIComponent(bucket)}` : '';
    const raw = await canvasGetAll<unknown>(
      `/api/v1/courses/${encodeURIComponent(courseId)}/assignments?include[]=submission&order_by=due_at&per_page=100${bucketParam}`,
      5,
      SW_OPTIONS(origin),
    );
    const out: McpAssignmentSummary[] = [];
    for (const entry of raw) {
      if (!isRecord(entry) || entry.published === false) continue;
      const id = toId(entry.id);
      const name = toStringOrNull(entry.name);
      if (!id || !name) continue;
      out.push({
        id,
        name,
        due_at: toStringOrNull(entry.due_at),
        points_possible: toNumberOrNull(entry.points_possible),
        grading_type: toStringOrNull(entry.grading_type),
        submission_types: Array.isArray(entry.submission_types)
          ? entry.submission_types.filter((s): s is string => typeof s === 'string')
          : [],
        published: entry.published !== false,
        html_url: resolveCanvasUrl(entry.html_url, origin),
        submission: mapSubmission(entry.submission),
      });
    }
    return out;
  },

  async getAssignmentDetail(origin, courseId, assignmentId) {
    const { data } = await canvasFetch<unknown>(
      `/api/v1/courses/${encodeURIComponent(courseId)}/assignments/${encodeURIComponent(assignmentId)}?include[]=submission`,
      SW_OPTIONS(origin),
    );
    const rec = isRecord(data) ? data : {};
    const id = toId(rec.id) ?? assignmentId;
    const { text, truncated } = htmlToReadableText(rec.description, 30_000);
    const rubricRaw = Array.isArray(rec.rubric) ? rec.rubric : [];
    const rubric: McpRubricCriterion[] = [];
    for (const crit of rubricRaw) {
      if (!isRecord(crit)) continue;
      const desc = toStringOrNull(crit.description);
      if (!desc) continue;
      const ratingsRaw = Array.isArray(crit.ratings) ? crit.ratings : [];
      const ratings = ratingsRaw.flatMap((r) =>
        isRecord(r) && toStringOrNull(r.description)
          ? [{ description: toStringOrNull(r.description)!, points: toNumberOrNull(r.points) }]
          : [],
      );
      rubric.push({
        description: desc,
        long_description: toStringOrNull(crit.long_description),
        points: toNumberOrNull(crit.points),
        ratings,
      });
    }

    return {
      id,
      name: toStringOrNull(rec.name) ?? assignmentId,
      due_at: toStringOrNull(rec.due_at),
      unlock_at: toStringOrNull(rec.unlock_at),
      lock_at: toStringOrNull(rec.lock_at),
      points_possible: toNumberOrNull(rec.points_possible),
      grading_type: toStringOrNull(rec.grading_type),
      submission_types: Array.isArray(rec.submission_types)
        ? rec.submission_types.filter((s): s is string => typeof s === 'string')
        : [],
      allowed_extensions: Array.isArray(rec.allowed_extensions)
        ? rec.allowed_extensions.filter((s): s is string => typeof s === 'string')
        : [],
      published: rec.published !== false,
      html_url: resolveCanvasUrl(rec.html_url, origin),
      submission: mapSubmission(rec.submission),
      description_text: text,
      description_truncated: truncated,
      rubric,
    };
  },

  async getCourseModules(origin, courseId) {
    const raw = await canvasGetAll<unknown>(
      `/api/v1/courses/${encodeURIComponent(courseId)}/modules?include[]=items&per_page=50`,
      5,
      SW_OPTIONS(origin),
    );
    const modules: McpModuleSummary[] = [];
    for (const entry of raw) {
      if (!isRecord(entry)) continue;
      const id = toId(entry.id);
      const name = toStringOrNull(entry.name);
      if (!id || !name) continue;
      const rawItems = Array.isArray(entry.items) ? entry.items : [];
      const items: McpModuleItem[] = [];
      for (const item of rawItems) {
        if (!isRecord(item)) continue;
        const itemId = toId(item.id);
        const title = toStringOrNull(item.title);
        if (!itemId || !title) continue;
        items.push({
          id: itemId,
          title,
          type: toStringOrNull(item.type) ?? 'Unknown',
          content_id: toId(item.content_id),
          indent: typeof item.indent === 'number' && Number.isFinite(item.indent) ? item.indent : 0,
          html_url: resolveCanvasUrl(item.html_url, origin),
        });
      }
      modules.push({
        id,
        name,
        position: toNumberOrNull(entry.position),
        state: toStringOrNull(entry.state),
        unlock_at: toStringOrNull(entry.unlock_at),
        items,
      });
    }
    return modules;
  },

  async getCourseFiles(origin, courseId, search) {
    const searchParam = search ? `&search_term=${encodeURIComponent(search)}` : '';
    const raw = await canvasGetAll<unknown>(
      `/api/v1/courses/${encodeURIComponent(courseId)}/files?per_page=100${searchParam}`,
      5,
      SW_OPTIONS(origin),
    );
    const files: McpCourseFileSummary[] = [];
    for (const entry of raw) {
      if (!isRecord(entry)) continue;
      const id = toId(entry.id);
      const displayName = toStringOrNull(entry.display_name) ?? toStringOrNull(entry.filename);
      if (!id || !displayName) continue;
      const contentType = toStringOrNull(entry['content-type']) ?? toStringOrNull(entry.content_type);
      const locked = entry.locked === true || entry.locked_for_user === true;
      files.push({
        id,
        display_name: displayName,
        content_type: contentType,
        size_bytes: toNumberOrNull(entry.size),
        updated_at: toStringOrNull(entry.updated_at),
        locked,
        supported_for_read: !locked && detectFileFormat(contentType, displayName) !== null,
      });
    }
    return files;
  },

  async getCourseFileDownloadInfo(origin, courseId, fileId) {
    // Querying `/courses/:courseId/files/:fileId` guarantees the file belongs to `courseId`.
    const { data } = await canvasFetch<unknown>(
      `/api/v1/courses/${encodeURIComponent(courseId)}/files/${encodeURIComponent(fileId)}`,
      SW_OPTIONS(origin),
    );
    const rec = isRecord(data) ? data : {};
    const id = toId(rec.id) ?? fileId;
    const displayName = toStringOrNull(rec.display_name) ?? toStringOrNull(rec.filename) ?? fileId;
    const contentType = toStringOrNull(rec['content-type']) ?? toStringOrNull(rec.content_type);
    const sizeBytes = toNumberOrNull(rec.size);
    const locked = rec.locked === true || rec.locked_for_user === true;
    if (locked) {
      return {
        id,
        display_name: displayName,
        content_type: contentType,
        size_bytes: sizeBytes,
        locked: true,
        download_url: null,
        credentials: 'omit',
      };
    }

    // Prefer Canvas's pre-signed public_url (`credentials: 'omit'` avoids sending Canvas cookies to CDN).
    let downloadUrl: string | null = null;
    let credentials: 'omit' | 'include' = 'omit';
    try {
      const pub = await canvasFetch<unknown>(
        `/api/v1/files/${encodeURIComponent(id)}/public_url`,
        SW_OPTIONS(origin),
      );
      const pubUrl = isRecord(pub.data) ? toStringOrNull(pub.data.public_url) : null;
      if (pubUrl && pubUrl.startsWith('https://')) {
        downloadUrl = pubUrl;
        credentials = 'omit';
      }
    } catch {
      // Fall back to Canvas-origin file URL below.
    }

    if (!downloadUrl) {
      const fallbackUrl = resolveCanvasUrl(rec.url, origin);
      if (fallbackUrl) {
        downloadUrl = fallbackUrl;
        credentials = 'include';
      }
    }

    return {
      id,
      display_name: displayName,
      content_type: contentType,
      size_bytes: sizeBytes,
      locked: false,
      download_url: downloadUrl,
      credentials,
    };
  },

  async getCourseAnnouncements(origin, courseIds, from, to) {
    const ids = [...new Set(courseIds)];
    if (ids.length === 0) return [];

    const buildPath = (batch: readonly string[]) => {
      const contexts = batch.map((id) => `&context_codes[]=course_${encodeURIComponent(id)}`).join('');
      return (
        `/api/v1/announcements?per_page=50&active_only=true` +
        `&start_date=${encodeURIComponent(from.toISOString())}` +
        `&end_date=${encodeURIComponent(to.toISOString())}` +
        contexts
      );
    };

    const mapRaw = (rawList: readonly unknown[]): McpAnnouncementSummary[] => {
      const items: McpAnnouncementSummary[] = [];
      for (const raw of rawList) {
        if (!isRecord(raw)) continue;
        const id = toId(raw.id);
        const title = toStringOrNull(raw.title);
        if (!id || !title) continue;
        let courseId: string | null = null;
        if (typeof raw.context_code === 'string') {
          const match = /^course_(\d+)$/.exec(raw.context_code.trim());
          if (match?.[1]) courseId = match[1];
        }
        courseId ??= toId(raw.course_id);
        if (!courseId) continue;
        const postedAt =
          toStringOrNull(raw.posted_at) ??
          toStringOrNull(raw.delayed_post_at) ??
          toStringOrNull(raw.created_at);
        if (!postedAt) continue;
        const author = isRecord(raw.author) ? raw.author : null;
        const { text, truncated } = htmlToReadableText(raw.message, 4000);
        items.push({
          id,
          course_id: courseId,
          title,
          posted_at: postedAt,
          author_name: toStringOrNull(author?.display_name),
          unread: raw.read_state === 'unread',
          message_text: text,
          message_truncated: truncated,
          html_url: resolveCanvasUrl(raw.html_url, origin),
        });
      }
      return items;
    };

    try {
      const res = await canvasGetAllComplete<unknown>(buildPath(ids), 3, SW_OPTIONS(origin));
      return mapRaw(res.items);
    } catch (err) {
      if (!isCoursePermissionStatus(err) || ids.length <= 1) throw err;
      const merged: McpAnnouncementSummary[] = [];
      for (const id of ids) {
        try {
          const res = await canvasGetAllComplete<unknown>(buildPath([id]), 2, SW_OPTIONS(origin));
          merged.push(...mapRaw(res.items));
        } catch (courseErr) {
          if (!isCoursePermissionStatus(courseErr)) throw courseErr;
        }
      }
      return merged;
    }
  },

  async getCourseDiscussions(origin, courseId) {
    const raw = await canvasGetAll<unknown>(
      `/api/v1/courses/${encodeURIComponent(courseId)}/discussion_topics?per_page=50`,
      3,
      SW_OPTIONS(origin),
    );
    const out: McpDiscussionSummary[] = [];
    for (const entry of raw) {
      if (!isRecord(entry)) continue;
      const id = toId(entry.id);
      const title = toStringOrNull(entry.title);
      if (!id || !title) continue;
      const author = isRecord(entry.author) ? entry.author : null;
      const { text, truncated } = htmlToReadableText(entry.message, 3000);
      out.push({
        id,
        title,
        posted_at: toStringOrNull(entry.posted_at) ?? toStringOrNull(entry.created_at),
        last_reply_at: toStringOrNull(entry.last_reply_at),
        author_name: toStringOrNull(author?.display_name),
        reply_count: toNumberOrNull(entry.discussion_subentry_count),
        pinned: entry.pinned === true,
        locked: entry.locked === true || entry.locked_for_user === true,
        message_text: text,
        message_truncated: truncated,
        html_url: resolveCanvasUrl(entry.html_url, origin),
      });
    }
    return out;
  },

  getCourseScores(origin) {
    return getCourseScores(SW_OPTIONS(origin));
  },

  getCourseGradingData(origin, courseId) {
    return getCourseGradingData(courseId, SW_OPTIONS(origin));
  },

  async getUpcomingSnapshot(origin, allowedCourseIds, from, to) {
    const opts = SW_OPTIONS(origin);
    const [coursesRes, plannerRes, missingRes] = await Promise.all([
      getActiveCourses(opts),
      getCalendarPlannerItems(from, to, opts),
      getMissingSubmissions(allowedCourseIds, opts).catch(() => ({ items: [] as UpcomingItem[], complete: false })),
    ]);

    const seen = new Set<string>();
    const items: UpcomingItem[] = [];
    for (const item of [...missingRes.items, ...plannerRes.items]) {
      const key = `${item.plannableType}\0${item.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push(item);
    }
    return { courses: coursesRes.items, items };
  },
};
