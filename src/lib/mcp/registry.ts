import { browser } from 'wxt/browser';
import { ensureOffscreenDocument } from '../action-icon';
import { CanvasApiError } from '../canvas/api';
import type { OcMessage } from '../messages';
import { isCanvasOriginUrl, listCustomSites } from '../sites';
import { getMcpSettings, mcpCourseKey, type McpSettings } from '../storage/mcp-store';
import {
  defaultCanvasReader,
  isAssignmentBucket,
  type AssignmentBucket,
  type McpCanvasReader,
} from './canvas-reader';
import {
  DEFAULT_READ_FILE_CHARS,
  detectFileFormat,
  MAX_FILE_BYTES,
  MAX_READ_FILE_CHARS,
  type ExtractFileRequest,
  type ExtractFileResult,
} from './file-extractor';
import { clampInt, paginateItems, validateNumericId } from './text';

export const MCP_TOOL_NAMES = [
  'list_courses',
  'get_course_syllabus',
  'list_assignments',
  'get_assignment',
  'list_modules',
  'list_course_files',
  'read_file',
  'list_announcements',
  'list_discussions',
  'get_grades',
  'get_upcoming',
] as const;

export type McpToolName = (typeof MCP_TOOL_NAMES)[number];

const ALLOWED_TOOL_SET: ReadonlySet<string> = new Set(MCP_TOOL_NAMES);
const MAX_RESPONSE_JSON_BYTES = 64 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;

export type McpToolResult =
  | { ok: true; result: Record<string, unknown> }
  | { ok: false; error: string };

export interface McpRegistryDeps {
  getSettings: () => Promise<McpSettings>;
  listCustomSites: () => Promise<string[]>;
  reader: McpCanvasReader;
  extractFile: (req: ExtractFileRequest) => Promise<ExtractFileResult>;
  now: () => Date;
}

async function defaultExtractFileViaOffscreen(req: ExtractFileRequest): Promise<ExtractFileResult> {
  await ensureOffscreenDocument();
  const message: OcMessage = {
    type: 'oc/offscreen-extract-file',
    downloadUrl: req.downloadUrl,
    credentials: req.credentials,
    contentType: req.contentType,
    filename: req.filename,
    maxBytes: req.maxBytes ?? MAX_FILE_BYTES,
    offset: req.offset ?? 0,
    maxChars: req.maxChars ?? DEFAULT_READ_FILE_CHARS,
  };
  const reply = (await browser.runtime.sendMessage(message)) as ExtractFileResult | null | undefined;
  if (!reply || typeof reply !== 'object' || typeof reply.ok !== 'boolean') {
    return { ok: false, error: 'Offscreen file extractor did not respond.' };
  }
  return reply;
}

function defaultDeps(): McpRegistryDeps {
  return {
    getSettings: getMcpSettings,
    listCustomSites,
    reader: defaultCanvasReader,
    extractFile: defaultExtractFileViaOffscreen,
    now: () => new Date(),
  };
}

function asArgsRecord(rawArgs: unknown): Record<string, unknown> | null {
  if (rawArgs === undefined || rawArgs === null) return {};
  if (typeof rawArgs !== 'object' || Array.isArray(rawArgs)) return null;
  return rawArgs as Record<string, unknown>;
}

/** Rejects any relay-supplied URL or path parameter attempts. */
function hasForbiddenUrlOrPathArg(args: Record<string, unknown>): boolean {
  for (const key of ['url', 'path', 'endpoint', 'href', 'download_url', 'fetch_url']) {
    if (key in args && args[key] !== undefined) return true;
  }
  return false;
}

function resolvePermittedOrigin(
  requestedOrigin: unknown,
  settings: McpSettings,
  customSites: readonly string[],
): { ok: true; origin: string } | { ok: false; error: string } {
  const knownPermitted = settings.knownOrigins
    .map((entry) => entry.origin)
    .filter((origin) => isCanvasOriginUrl(origin, customSites));

  if (knownPermitted.length === 0) {
    return {
      ok: false,
      error: 'No known Canvas site is available. Open Canvas in Chrome first.',
    };
  }

  if (requestedOrigin === undefined || requestedOrigin === null || requestedOrigin === '') {
    return { ok: true, origin: knownPermitted[0]! };
  }

  if (typeof requestedOrigin !== 'string') {
    return { ok: false, error: 'Invalid origin parameter.' };
  }

  const trimmed = requestedOrigin.trim().replace(/\/+$/, '');
  if (!knownPermitted.includes(trimmed)) {
    return {
      ok: false,
      error: 'Origin is not in the known Canvas sites list or lacks browser site permission.',
    };
  }
  return { ok: true, origin: trimmed };
}

function allowedCourseIdsForOrigin(origin: string, settings: McpSettings): Set<string> {
  const prefix = `${origin}|`;
  const ids = new Set<string>();
  for (const [key, allowed] of Object.entries(settings.allowedCourses)) {
    if (allowed === true && key.startsWith(prefix)) {
      const courseId = key.slice(prefix.length);
      if (courseId) ids.add(courseId);
    }
  }
  return ids;
}

function requireAllowedCourse(
  origin: string,
  rawCourseId: unknown,
  settings: McpSettings,
): { ok: true; courseId: string } | { ok: false; error: string } {
  const courseId = validateNumericId(rawCourseId);
  if (!courseId) {
    return { ok: false, error: 'Invalid course_id: expected a positive numeric ID.' };
  }
  if (settings.allowedCourses[mcpCourseKey(origin, courseId)] !== true) {
    return {
      ok: false,
      error: 'Course is not in the OpenCampus AI access allowlist.',
    };
  }
  return { ok: true, courseId };
}

function mapCanvasError(err: unknown): string {
  if (err instanceof CanvasApiError) {
    if (err.status === 401) {
      return 'Canvas session is unauthorized (HTTP 401). Sign in to Canvas in Chrome and try again.';
    }
    if (err.status === 403) {
      return err.message === 'rate-limited'
        ? 'Canvas rate limit exceeded. Try again shortly.'
        : 'Canvas denied access to this resource (HTTP 403).';
    }
    if (err.status === 404) {
      return 'Requested item was not found in Canvas (HTTP 404).';
    }
    if (err.status > 0) {
      return `Canvas API request failed (HTTP ${err.status}).`;
    }
    return `Canvas request failed (${err.message}).`;
  }
  return 'Could not complete Canvas read request.';
}

function enforceSizeBound(result: Record<string, unknown>): Record<string, unknown> {
  const encoder = new TextEncoder();
  if (encoder.encode(JSON.stringify(result)).byteLength <= MAX_RESPONSE_JSON_BYTES) {
    return result;
  }
  // Trim the largest string or array field gracefully if a single page ever exceeds 64 KB.
  const copy: Record<string, unknown> = { ...result, truncated: true };
  for (const [key, val] of Object.entries(copy)) {
    if (typeof val === 'string' && val.length > 10_000) {
      copy[key] = val.slice(0, 10_000);
      if (encoder.encode(JSON.stringify(copy)).byteLength <= MAX_RESPONSE_JSON_BYTES) return copy;
    }
    if (Array.isArray(val) && val.length > 1) {
      let arr = val.slice();
      while (arr.length > 1 && encoder.encode(JSON.stringify({ ...copy, [key]: arr })).byteLength > MAX_RESPONSE_JSON_BYTES) {
        arr = arr.slice(0, Math.max(1, Math.floor(arr.length / 2)));
      }
      copy[key] = arr;
      if (encoder.encode(JSON.stringify(copy)).byteLength <= MAX_RESPONSE_JSON_BYTES) return copy;
    }
  }
  return copy;
}

export async function executeMcpTool(
  name: string,
  rawArgs: unknown,
  depOverrides: Partial<McpRegistryDeps> = {},
): Promise<McpToolResult> {
  const deps: McpRegistryDeps = { ...defaultDeps(), ...depOverrides };

  if (!ALLOWED_TOOL_SET.has(name)) {
    return { ok: false, error: `Unknown tool: ${name}` };
  }

  const args = asArgsRecord(rawArgs);
  if (!args) {
    return { ok: false, error: 'Tool arguments must be a JSON object.' };
  }
  if (hasForbiddenUrlOrPathArg(args)) {
    return { ok: false, error: 'Direct URL or path arguments are not allowed.' };
  }

  const settings = await deps.getSettings();
  if (!settings.enabled) {
    return { ok: false, error: 'OpenCampus AI access is disabled.' };
  }

  const customSites = await deps.listCustomSites();
  const originRes = resolvePermittedOrigin(args.origin, settings, customSites);
  if (!originRes.ok) return originRes;
  const { origin } = originRes;
  const allowedIds = allowedCourseIdsForOrigin(origin, settings);

  try {
    switch (name as McpToolName) {
      case 'list_courses': {
        if (allowedIds.size === 0) {
          return { ok: true, result: { origin, courses: [], next_cursor: null, total: 0 } };
        }
        const active = await deps.reader.getActiveCourses(origin);
        const filtered = active
          .filter((c) => allowedIds.has(c.courseId))
          .map((c) => ({ id: c.courseId, name: c.name, course_code: c.courseCode }));
        const paged = paginateItems(filtered, args.cursor, args.limit, 25, 50);
        if (!paged.ok) return paged;
        return {
          ok: true,
          result: enforceSizeBound({
            origin,
            courses: paged.page,
            next_cursor: paged.nextCursor,
            total: paged.total,
          }),
        };
      }

      case 'get_course_syllabus': {
        const course = requireAllowedCourse(origin, args.course_id, settings);
        if (!course.ok) return course;
        const syllabus = await deps.reader.getCourseSyllabus(origin, course.courseId);
        return { ok: true, result: enforceSizeBound({ origin, ...syllabus }) };
      }

      case 'list_assignments': {
        const course = requireAllowedCourse(origin, args.course_id, settings);
        if (!course.ok) return course;
        let bucket: AssignmentBucket | undefined;
        if (args.bucket !== undefined && args.bucket !== null && args.bucket !== '') {
          if (!isAssignmentBucket(args.bucket)) {
            return { ok: false, error: 'Invalid bucket filter.' };
          }
          bucket = args.bucket;
        }
        const assignments = await deps.reader.getCourseAssignments(origin, course.courseId, bucket);
        const paged = paginateItems(assignments, args.cursor, args.limit, 25, 50);
        if (!paged.ok) return paged;
        return {
          ok: true,
          result: enforceSizeBound({
            origin,
            course_id: course.courseId,
            assignments: paged.page,
            next_cursor: paged.nextCursor,
            total: paged.total,
          }),
        };
      }

      case 'get_assignment': {
        const course = requireAllowedCourse(origin, args.course_id, settings);
        if (!course.ok) return course;
        const assignmentId = validateNumericId(args.assignment_id);
        if (!assignmentId) {
          return { ok: false, error: 'Invalid assignment_id: expected a positive numeric ID.' };
        }
        const detail = await deps.reader.getAssignmentDetail(origin, course.courseId, assignmentId);
        return { ok: true, result: enforceSizeBound({ origin, course_id: course.courseId, ...detail }) };
      }

      case 'list_modules': {
        const course = requireAllowedCourse(origin, args.course_id, settings);
        if (!course.ok) return course;
        const modules = await deps.reader.getCourseModules(origin, course.courseId);
        const paged = paginateItems(modules, args.cursor, args.limit, 15, 30);
        if (!paged.ok) return paged;
        return {
          ok: true,
          result: enforceSizeBound({
            origin,
            course_id: course.courseId,
            modules: paged.page,
            next_cursor: paged.nextCursor,
            total: paged.total,
          }),
        };
      }

      case 'list_course_files': {
        const course = requireAllowedCourse(origin, args.course_id, settings);
        if (!course.ok) return course;
        let search: string | undefined;
        if (args.search !== undefined && args.search !== null && args.search !== '') {
          if (typeof args.search !== 'string' || args.search.trim().length > 100) {
            return { ok: false, error: 'Invalid search query (max 100 characters).' };
          }
          search = args.search.trim();
        }
        const files = await deps.reader.getCourseFiles(origin, course.courseId, search);
        const paged = paginateItems(files, args.cursor, args.limit, 25, 50);
        if (!paged.ok) return paged;
        return {
          ok: true,
          result: enforceSizeBound({
            origin,
            course_id: course.courseId,
            files: paged.page,
            next_cursor: paged.nextCursor,
            total: paged.total,
          }),
        };
      }

      case 'read_file': {
        const course = requireAllowedCourse(origin, args.course_id, settings);
        if (!course.ok) return course;
        const fileId = validateNumericId(args.file_id);
        if (!fileId) {
          return { ok: false, error: 'Invalid file_id: expected a positive numeric ID.' };
        }
        const offset = clampInt(args.offset, 0, 0, 5_000_000);
        const maxChars = clampInt(args.max_chars, DEFAULT_READ_FILE_CHARS, 1, MAX_READ_FILE_CHARS);

        const info = await deps.reader.getCourseFileDownloadInfo(origin, course.courseId, fileId);
        if (info.locked) {
          return { ok: false, error: 'File is locked in Canvas and cannot be read.' };
        }
        if (info.size_bytes !== null && info.size_bytes > MAX_FILE_BYTES) {
          return { ok: false, error: 'File exceeds the 20 MB maximum size limit.' };
        }
        if (detectFileFormat(info.content_type, info.display_name) === null) {
          return {
            ok: false,
            error: 'Unsupported file format. Supported formats: PDF, PPTX, DOCX, HTML, and plain text.',
          };
        }
        if (!info.download_url) {
          return { ok: false, error: 'Could not obtain a download URL for this Canvas file.' };
        }

        const extracted = await deps.extractFile({
          downloadUrl: info.download_url,
          credentials: info.credentials,
          contentType: info.content_type,
          filename: info.display_name,
          maxBytes: MAX_FILE_BYTES,
          offset,
          maxChars,
        });
        if (!extracted.ok) return extracted;

        return {
          ok: true,
          result: enforceSizeBound({
            origin,
            course_id: course.courseId,
            file_id: info.id,
            display_name: info.display_name,
            content_type: info.content_type,
            format: extracted.format,
            size_bytes: info.size_bytes,
            page_count: extracted.pageCount,
            offset: extracted.offset,
            next_offset: extracted.nextOffset,
            total_chars: extracted.totalChars,
            truncated: extracted.truncated,
            text: extracted.text,
          }),
        };
      }

      case 'list_announcements': {
        const days = clampInt(args.days, 30, 1, 180);
        let targetCourseIds: string[];
        if (args.course_id !== undefined && args.course_id !== null && args.course_id !== '') {
          const course = requireAllowedCourse(origin, args.course_id, settings);
          if (!course.ok) return course;
          targetCourseIds = [course.courseId];
        } else {
          targetCourseIds = [...allowedIds].sort();
        }
        if (targetCourseIds.length === 0) {
          return { ok: true, result: { origin, announcements: [], next_cursor: null, total: 0 } };
        }
        const to = deps.now();
        const from = new Date(to.getTime() - days * DAY_MS);
        const announcements = (
          await deps.reader.getCourseAnnouncements(origin, targetCourseIds, from, to)
        )
          .filter((a) => allowedIds.has(a.course_id))
          .sort((a, b) => Date.parse(b.posted_at) - Date.parse(a.posted_at));
        const paged = paginateItems(announcements, args.cursor, args.limit, 15, 30);
        if (!paged.ok) return paged;
        return {
          ok: true,
          result: enforceSizeBound({
            origin,
            announcements: paged.page,
            next_cursor: paged.nextCursor,
            total: paged.total,
          }),
        };
      }

      case 'list_discussions': {
        const course = requireAllowedCourse(origin, args.course_id, settings);
        if (!course.ok) return course;
        const discussions = await deps.reader.getCourseDiscussions(origin, course.courseId);
        const paged = paginateItems(discussions, args.cursor, args.limit, 15, 30);
        if (!paged.ok) return paged;
        return {
          ok: true,
          result: enforceSizeBound({
            origin,
            course_id: course.courseId,
            discussions: paged.page,
            next_cursor: paged.nextCursor,
            total: paged.total,
          }),
        };
      }

      case 'get_grades': {
        if (args.course_id !== undefined && args.course_id !== null && args.course_id !== '') {
          const course = requireAllowedCourse(origin, args.course_id, settings);
          if (!course.ok) return course;
          const grading = await deps.reader.getCourseGradingData(origin, course.courseId);
          return {
            ok: true,
            result: enforceSizeBound({
              origin,
              course_id: grading.courseId,
              course_name: grading.courseName,
              course_code: grading.courseCode,
              apply_assignment_group_weights: grading.applyAssignmentGroupWeights,
              hide_final_grades: grading.hideFinalGrades,
              current_score: grading.currentScore,
              current_grade: grading.currentGrade,
              grading_scheme: grading.gradingScheme,
              groups: grading.groups.map((g) => ({
                id: g.id,
                name: g.name,
                group_weight: g.groupWeight,
                rules: g.rules,
                assignments: g.assignments.map((a) => ({
                  id: a.id,
                  title: a.title,
                  due_at: a.dueAt,
                  points_possible: a.pointsPossible,
                  grading_type: a.gradingType,
                  omit_from_final_grade: a.omitFromFinalGrade,
                  submission: a.submission,
                })),
              })),
            }),
          };
        }

        if (allowedIds.size === 0) {
          return { ok: true, result: { origin, courses: [] } };
        }
        const [courses, scores] = await Promise.all([
          deps.reader.getActiveCourses(origin),
          deps.reader.getCourseScores(origin),
        ]);
        const summary = courses
          .filter((c) => allowedIds.has(c.courseId))
          .map((c) => {
            const score = scores.get(c.courseId);
            return {
              id: c.courseId,
              name: c.name,
              course_code: c.courseCode,
              current_score: score?.score ?? null,
              current_grade: score?.grade ?? null,
            };
          });
        return { ok: true, result: enforceSizeBound({ origin, courses: summary }) };
      }

      case 'get_upcoming': {
        if (allowedIds.size === 0) {
          return { ok: true, result: { origin, items: [], next_cursor: null, total: 0 } };
        }
        const daysAhead = clampInt(args.days_ahead, 14, 1, 60);
        const daysBack = clampInt(args.days_back, 7, 0, 30);
        const now = deps.now();
        const from = new Date(now.getTime() - daysBack * DAY_MS);
        const to = new Date(now.getTime() + daysAhead * DAY_MS);
        const snapshot = await deps.reader.getUpcomingSnapshot(origin, [...allowedIds], from, to);
        const courseNameById = new Map(snapshot.courses.map((c) => [c.courseId, c.name]));
        const items = snapshot.items
          .filter((item) => item.courseId !== null && allowedIds.has(item.courseId))
          .map((item) => ({
            id: item.id,
            type: item.plannableType,
            course_id: item.courseId,
            course_name: item.courseId ? (courseNameById.get(item.courseId) ?? null) : null,
            title: item.title,
            due_at: item.dueAt,
            start_at: item.startAt,
            end_at: item.endAt,
            all_day: item.allDay,
            missing: item.missing,
            completed: item.completed,
            html_url: item.url === '#' ? null : item.url,
          }));
        const paged = paginateItems(items, args.cursor, args.limit, 25, 50);
        if (!paged.ok) return paged;
        return {
          ok: true,
          result: enforceSizeBound({
            origin,
            window_start: from.toISOString(),
            window_end: to.toISOString(),
            items: paged.page,
            next_cursor: paged.nextCursor,
            total: paged.total,
          }),
        };
      }
    }
  } catch (err) {
    return { ok: false, error: mapCanvasError(err) };
  }
}
