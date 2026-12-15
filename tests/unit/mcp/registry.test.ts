import { describe, expect, test, vi } from 'vitest';
import { CanvasApiError } from '../../../src/lib/canvas/api';
import type { McpCanvasReader } from '../../../src/lib/mcp/canvas-reader';
import {
  executeMcpTool,
  MCP_TOOL_NAMES,
  type McpRegistryDeps,
} from '../../../src/lib/mcp/registry';
import { mcpCourseKey, type McpSettings } from '../../../src/lib/storage/mcp-store';

const CANVAS = 'https://school.instructure.com';
const CUSTOM = 'https://canvas.university.edu';
const ALLOWED_COURSE = '101';
const BLOCKED_COURSE = '999';

function makeSettings(overrides: Partial<McpSettings> = {}): McpSettings {
  return {
    enabled: true,
    allowlistInitialized: true,
    allowedCourses: {
      [mcpCourseKey(CANVAS, ALLOWED_COURSE)]: true,
    },
    knownOrigins: [{ origin: CANVAS, lastSeenAt: 1000 }],
    ...overrides,
  };
}

function makeReader(overrides: Partial<McpCanvasReader> = {}): McpCanvasReader {
  return {
    getActiveCourses: vi.fn(async () => [
      { courseId: ALLOWED_COURSE, name: 'Algorithms', courseCode: 'CS 301' },
      { courseId: BLOCKED_COURSE, name: 'Private Seminar', courseCode: 'PRIV 999' },
    ]),
    getCourseSyllabus: vi.fn(async (_o, id) => ({
      course_id: id,
      name: 'Algorithms',
      course_code: 'CS 301',
      syllabus_text: 'Read CLRS',
      truncated: false,
    })),
    getCourseAssignments: vi.fn(async () => [
      {
        id: '10',
        name: 'HW 1',
        due_at: '2026-12-20T23:59:00Z',
        points_possible: 100,
        grading_type: 'points',
        submission_types: ['online_upload'],
        published: true,
        html_url: `${CANVAS}/courses/101/assignments/10`,
        submission: null,
      },
    ]),
    getAssignmentDetail: vi.fn(async () => ({
      id: '10',
      name: 'HW 1',
      due_at: '2026-12-20T23:59:00Z',
      unlock_at: null,
      lock_at: null,
      points_possible: 100,
      grading_type: 'points',
      submission_types: ['online_upload'],
      allowed_extensions: ['pdf'],
      published: true,
      html_url: `${CANVAS}/courses/101/assignments/10`,
      submission: null,
      description_text: 'Solve problems 1-3.',
      description_truncated: false,
      rubric: [{ description: 'Correctness', long_description: null, points: 100, ratings: [] }],
    })),
    getCourseModules: vi.fn(async () => [
      {
        id: '50',
        name: 'Week 1',
        position: 1,
        state: 'unlocked',
        unlock_at: null,
        items: [
          {
            id: '51',
            title: 'Lecture 1.pdf',
            type: 'File',
            content_id: '777',
            indent: 0,
            html_url: `${CANVAS}/courses/101/modules/items/51`,
          },
        ],
      },
    ]),
    getCourseFiles: vi.fn(async () => [
      {
        id: '777',
        display_name: 'Lecture 1.pdf',
        content_type: 'application/pdf',
        size_bytes: 12000,
        updated_at: '2026-12-10T00:00:00Z',
        locked: false,
        supported_for_read: true,
      },
    ]),
    getCourseFileDownloadInfo: vi.fn(async () => ({
      id: '777',
      display_name: 'Lecture 1.pdf',
      content_type: 'application/pdf',
      size_bytes: 12000,
      locked: false,
      download_url: 'https://cdn.inst-fs-iad-prod.inscloudgate.net/signed',
      credentials: 'omit' as const,
    })),
    getCourseAnnouncements: vi.fn(async () => [
      {
        id: '301',
        course_id: ALLOWED_COURSE,
        title: 'Office hours moved',
        posted_at: '2026-12-14T12:00:00Z',
        author_name: 'Prof Smith',
        unread: true,
        message_text: 'See you Thursday.',
        message_truncated: false,
        html_url: `${CANVAS}/courses/101/discussion_topics/301`,
      },
      {
        id: '302',
        course_id: BLOCKED_COURSE,
        title: 'Leaked announcement',
        posted_at: '2026-12-14T13:00:00Z',
        author_name: 'Prof Hidden',
        unread: true,
        message_text: 'Should be filtered out.',
        message_truncated: false,
        html_url: `${CANVAS}/courses/999/discussion_topics/302`,
      },
    ]),
    getCourseDiscussions: vi.fn(async () => [
      {
        id: '401',
        title: 'Week 1 Q&A',
        posted_at: '2026-12-11T10:00:00Z',
        last_reply_at: '2026-12-12T10:00:00Z',
        author_name: 'TA',
        reply_count: 4,
        pinned: true,
        locked: false,
        message_text: 'Post questions here.',
        message_truncated: false,
        html_url: `${CANVAS}/courses/101/discussion_topics/401`,
      },
    ]),
    getCourseScores: vi.fn(
      async () =>
        new Map([
          [ALLOWED_COURSE, { courseId: ALLOWED_COURSE, score: 94.5, grade: 'A' }],
          [BLOCKED_COURSE, { courseId: BLOCKED_COURSE, score: 62.0, grade: 'D' }],
        ]),
    ),
    getCourseGradingData: vi.fn(async () => ({
      courseId: ALLOWED_COURSE,
      courseName: 'Algorithms',
      courseCode: 'CS 301',
      applyAssignmentGroupWeights: true,
      hideFinalGrades: false,
      currentScore: 94.5,
      currentGrade: 'A',
      gradingScheme: [{ name: 'A', value: 93 }],
      groups: [],
    })),
    getUpcomingSnapshot: vi.fn(async () => ({
      courses: [
        { courseId: ALLOWED_COURSE, name: 'Algorithms', courseCode: 'CS 301' },
        { courseId: BLOCKED_COURSE, name: 'Private Seminar', courseCode: 'PRIV 999' },
      ],
      items: [
        {
          id: '10',
          plannableType: 'assignment' as const,
          courseId: ALLOWED_COURSE,
          assignmentId: '10',
          overrideId: null,
          markedComplete: false,
          title: 'HW 1',
          dueAt: '2026-12-20T23:59:00Z',
          startAt: null,
          endAt: null,
          allDay: false,
          location: null,
          isGraded: true,
          completed: false,
          url: `${CANVAS}/courses/101/assignments/10`,
          done: false,
          missing: false,
        },
        {
          id: '99',
          plannableType: 'assignment' as const,
          courseId: BLOCKED_COURSE,
          assignmentId: '99',
          overrideId: null,
          markedComplete: false,
          title: 'Secret Assignment',
          dueAt: '2026-12-21T23:59:00Z',
          startAt: null,
          endAt: null,
          allDay: false,
          location: null,
          isGraded: true,
          completed: false,
          url: `${CANVAS}/courses/999/assignments/99`,
          done: false,
          missing: false,
        },
      ],
    })),
    ...overrides,
  };
}

function makeDeps(overrides: Partial<McpRegistryDeps> = {}): McpRegistryDeps {
  return {
    getSettings: vi.fn(async () => makeSettings()),
    listCustomSites: vi.fn(async () => []),
    reader: makeReader(),
    extractFile: vi.fn(async () => ({
      ok: true as const,
      format: 'pdf' as const,
      text: 'Slide 1 content',
      totalChars: 15,
      offset: 0,
      nextOffset: null,
      truncated: false,
      pageCount: 1,
    })),
    now: () => new Date('2026-12-15T18:00:00.000Z'),
    ...overrides,
  };
}

describe('MCP tool registry security & behavior', () => {
  test('exposes the exact 11 read-only tools and rejects unknown tool names', async () => {
    expect(MCP_TOOL_NAMES).toHaveLength(11);
    const deps = makeDeps();
    const res = await executeMcpTool('delete_assignment', { course_id: ALLOWED_COURSE }, deps);
    expect(res.ok).toBe(false);
    expect(deps.reader.getActiveCourses).not.toHaveBeenCalled();
  });

  test('refuses all tool calls when AI access is disabled', async () => {
    const deps = makeDeps({ getSettings: async () => makeSettings({ enabled: false }) });
    const res = await executeMcpTool('list_courses', {}, deps);
    expect(res).toEqual({ ok: false, error: 'OpenCampus AI access is disabled.' });
    expect(deps.reader.getActiveCourses).not.toHaveBeenCalled();
  });

  test('rejects relay-supplied URL or path parameters without fetching', async () => {
    const deps = makeDeps();
    for (const badArgs of [
      { url: 'https://evil.example/api/v1/courses' },
      { path: '/api/v1/users/self' },
      { endpoint: '/api/v1/courses/101' },
      { course_id: '../999' },
      { course_id: 'https://school.instructure.com/courses/101' },
    ]) {
      const res = await executeMcpTool('get_course_syllabus', badArgs, deps);
      expect(res.ok).toBe(false);
    }
    expect(deps.reader.getCourseSyllabus).not.toHaveBeenCalled();
  });

  test('enforces known-origins list and custom-site permissions before fetching', async () => {
    const deps = makeDeps({
      getSettings: async () =>
        makeSettings({
          knownOrigins: [
            { origin: CANVAS, lastSeenAt: 1000 },
            { origin: CUSTOM, lastSeenAt: 2000 },
          ],
          allowedCourses: { [mcpCourseKey(CUSTOM, ALLOWED_COURSE)]: true },
        }),
      listCustomSites: async () => [], // custom site permission revoked!
    });

    // Unknown origin refused
    const unknownRes = await executeMcpTool(
      'list_courses',
      { origin: 'https://other.instructure.com' },
      deps,
    );
    expect(unknownRes.ok).toBe(false);

    // Revoked custom site refused
    const revokedRes = await executeMcpTool('list_courses', { origin: CUSTOM }, deps);
    expect(revokedRes.ok).toBe(false);
    expect(deps.reader.getActiveCourses).not.toHaveBeenCalled();
  });

  test('refuses courses outside the allowlist on every course-scoped tool without fetching', async () => {
    const deps = makeDeps();
    const cases: Array<[string, Record<string, unknown>]> = [
      ['get_course_syllabus', { course_id: BLOCKED_COURSE }],
      ['list_assignments', { course_id: BLOCKED_COURSE }],
      ['get_assignment', { course_id: BLOCKED_COURSE, assignment_id: '10' }],
      ['list_modules', { course_id: BLOCKED_COURSE }],
      ['list_course_files', { course_id: BLOCKED_COURSE }],
      ['read_file', { course_id: BLOCKED_COURSE, file_id: '777' }],
      ['list_announcements', { course_id: BLOCKED_COURSE }],
      ['list_discussions', { course_id: BLOCKED_COURSE }],
      ['get_grades', { course_id: BLOCKED_COURSE }],
    ];

    for (const [tool, args] of cases) {
      const res = await executeMcpTool(tool, args, deps);
      expect(res).toEqual({
        ok: false,
        error: 'Course is not in the OpenCampus AI access allowlist.',
      });
    }

    expect(deps.reader.getCourseSyllabus).not.toHaveBeenCalled();
    expect(deps.reader.getCourseAssignments).not.toHaveBeenCalled();
    expect(deps.reader.getAssignmentDetail).not.toHaveBeenCalled();
    expect(deps.reader.getCourseModules).not.toHaveBeenCalled();
    expect(deps.reader.getCourseFiles).not.toHaveBeenCalled();
    expect(deps.reader.getCourseFileDownloadInfo).not.toHaveBeenCalled();
    expect(deps.reader.getCourseAnnouncements).not.toHaveBeenCalled();
    expect(deps.reader.getCourseDiscussions).not.toHaveBeenCalled();
    expect(deps.reader.getCourseGradingData).not.toHaveBeenCalled();
  });

  test('filters multi-course tools strictly to allowed courses', async () => {
    const deps = makeDeps();

    const courses = await executeMcpTool('list_courses', {}, deps);
    expect(courses.ok).toBe(true);
    if (courses.ok) {
      expect(courses.result.courses).toEqual([
        { id: ALLOWED_COURSE, name: 'Algorithms', course_code: 'CS 301' },
      ]);
    }

    const grades = await executeMcpTool('get_grades', {}, deps);
    expect(grades.ok).toBe(true);
    if (grades.ok) {
      expect(grades.result.courses).toEqual([
        {
          id: ALLOWED_COURSE,
          name: 'Algorithms',
          course_code: 'CS 301',
          current_score: 94.5,
          current_grade: 'A',
        },
      ]);
    }

    const announcements = await executeMcpTool('list_announcements', {}, deps);
    expect(announcements.ok).toBe(true);
    if (announcements.ok) {
      expect(announcements.result.announcements).toHaveLength(1);
      expect((announcements.result.announcements as Array<{ course_id: string }>)[0]?.course_id).toBe(
        ALLOWED_COURSE,
      );
    }

    const upcoming = await executeMcpTool('get_upcoming', {}, deps);
    expect(upcoming.ok).toBe(true);
    if (upcoming.ok) {
      expect(upcoming.result.items).toHaveLength(1);
      expect((upcoming.result.items as Array<{ course_id: string }>)[0]?.course_id).toBe(
        ALLOWED_COURSE,
      );
    }
  });

  test('read_file verifies course ownership, checks locks/size/format, and delegates to offscreen extractor', async () => {
    const deps = makeDeps();
    const res = await executeMcpTool(
      'read_file',
      { course_id: ALLOWED_COURSE, file_id: '777', offset: 0, max_chars: 1000 },
      deps,
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.result).toMatchObject({
        course_id: ALLOWED_COURSE,
        file_id: '777',
        format: 'pdf',
        text: 'Slide 1 content',
      });
    }
    expect(deps.reader.getCourseFileDownloadInfo).toHaveBeenCalledWith(CANVAS, ALLOWED_COURSE, '777');
    expect(deps.extractFile).toHaveBeenCalledWith(
      expect.objectContaining({
        downloadUrl: 'https://cdn.inst-fs-iad-prod.inscloudgate.net/signed',
        credentials: 'omit',
      }),
    );

    // Oversized file refused before offscreen extraction
    const bigDeps = makeDeps({
      reader: makeReader({
        getCourseFileDownloadInfo: vi.fn(async () => ({
          id: '777',
          display_name: 'huge.pdf',
          content_type: 'application/pdf',
          size_bytes: 50 * 1024 * 1024,
          locked: false,
          download_url: 'https://cdn.example/huge.pdf',
          credentials: 'omit' as const,
        })),
      }),
    });
    const bigRes = await executeMcpTool('read_file', { course_id: ALLOWED_COURSE, file_id: '777' }, bigDeps);
    expect(bigRes.ok).toBe(false);
    expect(bigDeps.extractFile).not.toHaveBeenCalled();
  });

  test('maps CanvasApiError to safe status-only messages without leaking sensitive bodies', async () => {
    const deps = makeDeps({
      reader: makeReader({
        getCourseSyllabus: vi.fn(async () => {
          throw new CanvasApiError(401, 'http-401');
        }),
      }),
    });
    const res = await executeMcpTool('get_course_syllabus', { course_id: ALLOWED_COURSE }, deps);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toContain('HTTP 401');
    }
  });

  test('enforces output size cap on large tool responses', async () => {
    const hugeList = Array.from({ length: 50 }, (_, i) => ({
      id: String(i + 1),
      title: `Post ${i + 1}`,
      posted_at: '2026-12-10T00:00:00Z',
      last_reply_at: null,
      author_name: 'User',
      reply_count: 0,
      pinned: false,
      locked: false,
      message_text: 'x'.repeat(2900),
      message_truncated: false,
      html_url: null,
    }));
    const deps = makeDeps({
      reader: makeReader({ getCourseDiscussions: vi.fn(async () => hugeList) }),
    });
    const res = await executeMcpTool(
      'list_discussions',
      { course_id: ALLOWED_COURSE, limit: 30 },
      deps,
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(new TextEncoder().encode(JSON.stringify(res.result)).byteLength).toBeLessThanOrEqual(64 * 1024);
      expect(res.result.truncated).toBe(true);
    }
  });
});
