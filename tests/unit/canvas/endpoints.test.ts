import { beforeEach, describe, expect, test, vi } from 'vitest';
import dashboardCardsFixture from '../../fixtures/canvas/dashboard_cards.json';
import coursesTotalScoresFixture from '../../fixtures/canvas/courses_total_scores.json';
import missingSubmissionsFixture from '../../fixtures/canvas/missing_submissions.json';
import plannerItemsFixture from '../../fixtures/canvas/planner_items.json';

vi.mock('../../../src/lib/canvas/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/lib/canvas/api')>();
  return {
    CanvasApiError: actual.CanvasApiError,
    canvasFetch: vi.fn(),
    canvasGetAll: vi.fn(),
    canvasGetAllComplete: vi.fn(),
  };
});

vi.mock('../../../src/lib/canvas/cache', () => ({
  cached: vi.fn((_name: string, _ttlMs: number, load: () => Promise<unknown>) => load()),
}));

import { CanvasApiError, canvasFetch, canvasGetAll, canvasGetAllComplete } from '../../../src/lib/canvas/api';
import { cached } from '../../../src/lib/canvas/cache';
import {
  getActiveCourses,
  getCalendarPlannerItems,
  getCourseAnnouncements,
  getCourseGradingData,
  getCourseScores,
  getCoursesAssignments,
  getDashboardCards,
  getMissingSubmissions,
  getUpcomingItems,
  stripHtmlToSnippet,
} from '../../../src/lib/canvas/endpoints';

const mockCanvasFetch = vi.mocked(canvasFetch);
const mockCanvasGetAll = vi.mocked(canvasGetAll);
const mockCanvasGetAllComplete = vi.mocked(canvasGetAllComplete);
const mockCached = vi.mocked(cached);

const FIVE_MIN = 5 * 60 * 1000;
const TEN_MIN = 10 * 60 * 1000;

const HIDDEN_ID = '202';
const LETTER_ID = '303';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('getDashboardCards', () => {
  test('maps dashboard cards fixture and drops malformed entries', async () => {
    mockCanvasGetAll.mockResolvedValueOnce(dashboardCardsFixture);

    const cards = await getDashboardCards();

    expect(cards).toEqual([
      {
        courseId: '101',
        shortName: 'Intro to CS',
        courseCode: 'CS 101',
        href: '/courses/101',
        image: 'https://canvas.example.edu/files/42/download',
      },
      {
        courseId: '102',
        shortName: 'Calculus II',
        courseCode: 'MATH 202',
        href: '/courses/102',
        image: null,
      },
    ]);
  });
});

describe('getCourseScores', () => {
  test('maps courses_total_scores fixture into a CourseScore Map', async () => {
    mockCanvasGetAll.mockResolvedValueOnce(coursesTotalScoresFixture);

    const scores = await getCourseScores();

    expect(scores).toBeInstanceOf(Map);
    expect(scores.size).toBe(6);
    expect(scores.get('101')).toEqual({ courseId: '101', score: 93.4, grade: 'A' });
    expect(scores.get(HIDDEN_ID)).toEqual({ courseId: HIDDEN_ID, score: null, grade: null });
    expect(scores.get(LETTER_ID)).toEqual({ courseId: LETTER_ID, score: null, grade: 'P' });
    expect(scores.get('404')).toEqual({ courseId: '404', score: null, grade: null });
    expect(scores.get('505')).toEqual({ courseId: '505', score: null, grade: null });
    expect(scores.get('606')).toEqual({ courseId: '606', score: 0, grade: 'F' });
  });

  test('caches JSON-serializable data rather than a Map instance', async () => {
    mockCanvasGetAll.mockResolvedValueOnce(coursesTotalScoresFixture);
    let cachedPayload: unknown;
    mockCached.mockImplementationOnce(async (_name, _ttlMs, load) => {
      const value = await load();
      cachedPayload = JSON.parse(JSON.stringify(value));
      return cachedPayload as never;
    });

    const scores = await getCourseScores();

    expect(scores).toBeInstanceOf(Map);
    expect(scores.get('101')).toEqual({ courseId: '101', score: 93.4, grade: 'A' });
  });
});

describe('getUpcomingItems', () => {
  test('maps planner_items fixture with status flags, same-origin urls, and malformed filtering', async () => {
    mockCanvasGetAll.mockResolvedValueOnce(plannerItemsFixture);

    const items = await getUpcomingItems(new Date('2026-12-03T12:00:00.000Z'));

    expect(items).toHaveLength(10);
    expect(items[0]).toEqual({
      id: '5001',
      plannableType: 'assignment',
      courseId: '101',
      assignmentId: '5001',
      overrideId: null,
      markedComplete: false,
      title: 'Problem Set 4',
      dueAt: '2026-12-05T23:59:00Z',
      startAt: null,
      endAt: null,
      allDay: false,
      location: null,
      isGraded: true,
      completed: false,
      url: `${location.origin}/courses/101/assignments/5001`,
      done: false,
      missing: false,
    });
    expect(items.find((i) => i.title === 'Submitted essay')?.done).toBe(true);
    expect(items.find((i) => i.title === 'Submitted essay')?.completed).toBe(true);
    expect(items.find((i) => i.title === 'Graded quiz')).toMatchObject({
      done: true,
      completed: true,
      assignmentId: '7000',
      overrideId: null,
      markedComplete: false,
    });
    expect(items.find((i) => i.title === 'Missing lab')?.missing).toBe(true);
    expect(items.find((i) => i.title === 'Missing lab')?.done).toBe(false);
    expect(items.find((i) => i.title === 'Marked complete reading')).toMatchObject({
      id: '5005',
      plannableType: 'discussion_topic',
      assignmentId: null,
      overrideId: '91',
      markedComplete: true,
      isGraded: false,
      completed: false,
      done: true,
    });
    expect(items.find((i) => i.title === 'Welcome announcement')).toMatchObject({
      id: '5006',
      plannableType: 'announcement',
      isGraded: false,
      completed: false,
      done: true,
    });
    expect(items.find((i) => i.title === 'Office hours')).toEqual({
      id: '5007',
      plannableType: 'calendar_event',
      courseId: null,
      assignmentId: null,
      overrideId: null,
      markedComplete: false,
      title: 'Office hours',
      dueAt: '2026-12-09T16:00:00Z',
      startAt: '2026-12-09T16:00:00Z',
      endAt: '2026-12-09T17:00:00Z',
      allDay: false,
      location: 'Science Hall 204',
      isGraded: false,
      completed: false,
      url: `${location.origin}/calendar?event_id=5007`,
      done: true,
      missing: false,
    });
    expect(items.find((i) => i.title === 'External phishing link')).toEqual({
      id: '5008',
      plannableType: 'assignment',
      courseId: '101',
      assignmentId: '5008',
      overrideId: null,
      markedComplete: false,
      title: 'External phishing link',
      dueAt: null,
      startAt: null,
      endAt: null,
      allDay: false,
      location: null,
      isGraded: true,
      completed: false,
      url: '#',
      done: false,
      missing: false,
    });
    expect(items.find((i) => i.title === 'Graded discussion')).toEqual({
      id: '5010',
      plannableType: 'discussion_topic',
      courseId: '102',
      assignmentId: '7001',
      overrideId: null,
      markedComplete: false,
      title: 'Graded discussion',
      dueAt: '2026-12-10T23:59:00Z',
      startAt: null,
      endAt: null,
      allDay: false,
      location: null,
      isGraded: true,
      completed: true,
      url: `${location.origin}/courses/102/discussion_topics/5010`,
      done: true,
      missing: false,
    });
    expect(items.find((i) => i.title === 'Study for midterm')).toEqual({
      id: '5011',
      plannableType: 'planner_note',
      courseId: null,
      assignmentId: null,
      overrideId: null,
      markedComplete: false,
      title: 'Study for midterm',
      dueAt: '2026-12-11T15:00:00Z',
      startAt: null,
      endAt: null,
      allDay: false,
      location: null,
      isGraded: false,
      completed: false,
      url: `${location.origin}/planner`,
      done: false,
      missing: false,
    });
  });

  test('replaces javascript: and protocol-relative cross-origin urls with #', async () => {
    mockCanvasGetAll.mockResolvedValueOnce([
      {
        course_id: 101,
        plannable_id: 1,
        plannable_type: 'assignment',
        plannable_date: null,
        submissions: false,
        plannable: { id: 1, title: 'JS link' },
        html_url: 'javascript:alert(1)',
      },
      {
        course_id: 101,
        plannable_id: 2,
        plannable_type: 'assignment',
        plannable_date: null,
        submissions: false,
        plannable: { id: 2, title: 'Proto-relative' },
        html_url: '//evil.example/x',
      },
    ]);

    const items = await getUpcomingItems(new Date('2026-12-03T12:00:00.000Z'));

    expect(items.map((i) => i.url)).toEqual(['#', '#']);
  });

  test('treats discussion_topic as graded when submissions is an object or assignment_id is set, and reads calendar fields only from raw.plannable', async () => {
    mockCanvasGetAll.mockResolvedValueOnce([
      {
        course_id: 101,
        plannable_id: 10,
        plannable_type: 'discussion_topic',
        plannable_date: '2026-12-10T12:00:00Z',
        submissions: { submitted: false, graded: true, missing: false },
        plannable: { id: 10, title: 'Discussion via submissions object' },
        html_url: '/courses/101/discussion_topics/10',
        planner_override: null,
      },
      {
        course_id: 101,
        plannable_id: 11,
        plannable_type: 'discussion_topic',
        plannable_date: '2026-12-10T12:00:00Z',
        submissions: false,
        plannable: { id: 11, title: 'Discussion marked complete via assignment_id', assignment_id: 88 },
        html_url: '/courses/101/discussion_topics/11',
        planner_override: { marked_complete: true },
      },
      {
        course_id: null,
        plannable_id: 12,
        plannable_type: 'calendar_event',
        plannable_date: '2026-12-12T00:00:00Z',
        start_at: '2026-12-01T00:00:00Z',
        end_at: '2026-12-01T01:00:00Z',
        all_day: false,
        location_name: 'Top-level should be ignored',
        submissions: false,
        plannable: {
          id: 12,
          title: 'Campus holiday',
          start_at: '2026-12-12T00:00:00Z',
          end_at: '2026-12-13T00:00:00Z',
          all_day: true,
          location_name: 'Main Quad',
          location_address: '100 College Ave',
        },
        html_url: '/calendar?event_id=12',
        planner_override: { marked_complete: true },
      },
      {
        course_id: 101,
        plannable_id: 13,
        plannable_type: 'wiki_page',
        plannable_date: '2026-12-14T12:00:00Z',
        submissions: false,
        plannable: { id: 13, title: 'Syllabus page' },
        html_url: '/courses/101/pages/syllabus',
        planner_override: null,
      },
    ]);

    const items = await getUpcomingItems(new Date('2026-12-03T12:00:00.000Z'));

    expect(items[0]).toMatchObject({
      id: '10',
      isGraded: true,
      completed: true,
      done: true,
    });
    expect(items[1]).toMatchObject({
      id: '11',
      isGraded: true,
      completed: true,
      done: true,
    });
    expect(items[2]).toMatchObject({
      id: '12',
      plannableType: 'calendar_event',
      startAt: '2026-12-12T00:00:00Z',
      endAt: '2026-12-13T00:00:00Z',
      allDay: true,
      location: 'Main Quad, 100 College Ave',
      isGraded: false,
      completed: false,
      done: true,
    });
    expect(items[3]).toMatchObject({
      id: '13',
      plannableType: 'other',
      isGraded: false,
      completed: false,
      done: false,
    });
  });
});

describe('getCalendarPlannerItems', () => {
  test('fetches paginated planner items with start_date and end_date, caches under planner:<from>:<to>, and preserves complete:false', async () => {
    mockCanvasGetAllComplete.mockResolvedValueOnce({
      items: [plannerItemsFixture[0]],
      complete: false,
    });

    // 2026-12-04T02:00:00.000Z is 2026-12-03 20:00 in America/Chicago (local time).
    const from = new Date('2026-12-04T02:00:00.000Z');
    const to = new Date('2027-01-01T02:00:00.000Z');
    const result = await getCalendarPlannerItems(from, to);

    expect(mockCached).toHaveBeenLastCalledWith(
      'planner:2026-12-03:2026-12-31',
      FIVE_MIN,
      expect.any(Function),
    );
    expect(mockCanvasGetAllComplete).toHaveBeenLastCalledWith(
      '/api/v1/planner/items?start_date=2026-12-04T02:00:00.000Z&end_date=2027-01-01T02:00:00.000Z&per_page=100',
    );
    expect(result.complete).toBe(false);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]!.id).toBe('5001');
  });

  test('passes bypassCache option to cached when bypassCache:true', async () => {
    mockCanvasGetAllComplete.mockResolvedValueOnce({
      items: [],
      complete: true,
    });

    const from = new Date('2026-12-04T02:00:00.000Z');
    const to = new Date('2027-01-01T02:00:00.000Z');
    const result = await getCalendarPlannerItems(from, to, { bypassCache: true });

    expect(mockCached).toHaveBeenLastCalledWith(
      'planner:2026-12-03:2026-12-31',
      FIVE_MIN,
      expect.any(Function),
      Date.now,
      { bypassCache: true },
    );
    expect(result).toEqual({ items: [], complete: true });
  });

  test('marks complete:false when any raw planner item is malformed', async () => {
    mockCanvasGetAllComplete.mockResolvedValueOnce({
      items: [
        plannerItemsFixture[0],
        { plannable_id: 9999, plannable_type: 'assignment', plannable: { id: 9999 } }, // missing title
      ],
      complete: true,
    });

    const from = new Date('2026-12-04T02:00:00.000Z');
    const to = new Date('2027-01-01T02:00:00.000Z');
    const result = await getCalendarPlannerItems(from, to);

    expect(result.items).toHaveLength(1);
    expect(result.items[0]!.id).toBe('5001');
    expect(result.complete).toBe(false);
  });
});

describe('getActiveCourses', () => {
  test('fetches active courses, caches under active_courses, and preserves complete:false', async () => {
    mockCanvasGetAllComplete.mockResolvedValueOnce({
      items: [
        { id: 101, name: 'Intro to CS', course_code: 'CS 101' },
        { id: '202', name: 'Calculus II' },
      ],
      complete: false,
    });

    const result = await getActiveCourses();

    expect(mockCached).toHaveBeenLastCalledWith('active_courses', TEN_MIN, expect.any(Function));
    expect(mockCanvasGetAllComplete).toHaveBeenLastCalledWith(
      '/api/v1/courses?enrollment_state=active&per_page=100',
    );
    expect(result).toEqual({
      items: [
        { courseId: '101', name: 'Intro to CS', courseCode: 'CS 101' },
        { courseId: '202', name: 'Calculus II', courseCode: '' },
      ],
      complete: false,
    });
  });

  test('keeps nameless restricted courses labelled with course_code or id while keeping complete:true', async () => {
    mockCanvasGetAllComplete.mockResolvedValueOnce({
      items: [
        { id: 101, name: 'Intro to CS', course_code: 'CS 101' },
        { id: 303, name: '   ', course_code: 'HIST 101' },
        { id: 304, access_restricted_by_date: true },
      ],
      complete: true,
    });

    const result = await getActiveCourses();

    expect(result).toEqual({
      items: [
        { courseId: '101', name: 'Intro to CS', courseCode: 'CS 101' },
        { courseId: '303', name: 'HIST 101', courseCode: 'HIST 101' },
        { courseId: '304', name: '304', courseCode: '' },
      ],
      complete: true,
    });
  });

  test('drops malformed courses missing id and marks complete:false', async () => {
    mockCanvasGetAllComplete.mockResolvedValueOnce({
      items: [
        { id: 101, name: 'Intro to CS', course_code: 'CS 101' },
        { name: 'Missing ID', course_code: 'BAD 1' },
        null,
      ],
      complete: true,
    });

    const result = await getActiveCourses();

    expect(result).toEqual({
      items: [{ courseId: '101', name: 'Intro to CS', courseCode: 'CS 101' }],
      complete: false,
    });
  });

  test('passes bypassCache option to cached when bypassCache:true', async () => {
    mockCanvasGetAllComplete.mockResolvedValueOnce({
      items: [{ id: 101, name: 'Intro to CS', course_code: 'CS 101' }],
      complete: true,
    });

    const result = await getActiveCourses({ bypassCache: true });

    expect(mockCached).toHaveBeenLastCalledWith(
      'active_courses',
      TEN_MIN,
      expect.any(Function),
      Date.now,
      { bypassCache: true },
    );
    expect(result).toEqual({
      items: [{ courseId: '101', name: 'Intro to CS', courseCode: 'CS 101' }],
      complete: true,
    });
  });
});

describe('endpoint paths, cache keys, and TTLs', () => {
  test('passes exact request paths, cache names, and TTLs for all three endpoints', async () => {
    mockCanvasGetAll.mockResolvedValue([]);

    await getDashboardCards();
    expect(mockCached).toHaveBeenLastCalledWith('dashboard_cards', TEN_MIN, expect.any(Function));
    expect(mockCanvasGetAll).toHaveBeenLastCalledWith('/api/v1/dashboard/dashboard_cards');

    await getCourseScores();
    expect(mockCached).toHaveBeenLastCalledWith('course_scores', FIVE_MIN, expect.any(Function));
    expect(mockCanvasGetAll).toHaveBeenLastCalledWith(
      '/api/v1/courses?enrollment_state=active&include[]=total_scores&per_page=100',
    );

    // 2026-12-04T02:00:00.000Z is 2026-12-03 20:00 in America/Chicago (local time).
    const from = new Date('2026-12-04T02:00:00.000Z');
    await getUpcomingItems(from);
    expect(mockCached).toHaveBeenLastCalledWith(
      'planner:2026-12-03',
      FIVE_MIN,
      expect.any(Function),
    );
    expect(mockCanvasGetAll).toHaveBeenLastCalledWith(
      '/api/v1/planner/items?start_date=2026-12-04T02:00:00.000Z&per_page=100',
    );
  });
});

describe('getMissingSubmissions', () => {
  test('skips fetch and returns empty complete result when courseIds is empty', async () => {
    const result = await getMissingSubmissions([]);
    expect(result).toEqual({ items: [], complete: true });
    expect(mockCached).not.toHaveBeenCalled();
    expect(mockCanvasGetAllComplete).not.toHaveBeenCalled();
  });

  test('fetches with sorted deduplicated course_ids[], maps assignment/quiz/discussion items, and caches under missing:<ids>', async () => {
    mockCanvasGetAllComplete.mockResolvedValueOnce({
      items: missingSubmissionsFixture,
      complete: true,
    });

    const result = await getMissingSubmissions(['102', '101', '102']);

    expect(mockCached).toHaveBeenLastCalledWith('missing:101,102', FIVE_MIN, expect.any(Function));
    expect(mockCanvasGetAllComplete).toHaveBeenLastCalledWith(
      '/api/v1/users/self/missing_submissions?include[]=planner_overrides&filter[]=submittable&per_page=100&course_ids[]=101&course_ids[]=102',
    );
    expect(result).toEqual({
      complete: true,
      items: [
        {
          id: '8001',
          plannableType: 'assignment',
          courseId: '101',
          assignmentId: '8001',
          overrideId: null,
          markedComplete: false,
          title: 'Old Essay',
          dueAt: '2026-10-15T23:59:00Z',
          startAt: null,
          endAt: null,
          allDay: false,
          location: null,
          isGraded: true,
          completed: false,
          url: `${location.origin}/courses/101/assignments/8001`,
          done: false,
          missing: true,
        },
        {
          id: '9002',
          plannableType: 'quiz',
          courseId: '101',
          assignmentId: '8002',
          overrideId: null,
          markedComplete: false,
          title: 'Missing Midterm Quiz',
          dueAt: '2026-10-20T18:00:00Z',
          startAt: null,
          endAt: null,
          allDay: false,
          location: null,
          isGraded: true,
          completed: false,
          url: `${location.origin}/courses/101/quizzes/9002`,
          done: false,
          missing: true,
        },
        {
          id: '9003',
          plannableType: 'discussion_topic',
          courseId: '102',
          assignmentId: '8003',
          overrideId: null,
          markedComplete: false,
          title: 'Missing Discussion',
          dueAt: '2026-10-25T23:59:00Z',
          startAt: null,
          endAt: null,
          allDay: false,
          location: null,
          isGraded: true,
          completed: false,
          url: `${location.origin}/courses/102/discussion_topics/9003`,
          done: false,
          missing: true,
        },
        {
          id: '8004',
          plannableType: 'assignment',
          courseId: '102',
          assignmentId: '8004',
          overrideId: '305',
          markedComplete: true,
          title: 'Already Checked Off Missing',
          dueAt: '2026-10-10T23:59:00Z',
          startAt: null,
          endAt: null,
          allDay: false,
          location: null,
          isGraded: true,
          completed: true,
          url: `${location.origin}/courses/102/assignments/8004`,
          done: true,
          missing: true,
        },
      ],
    });
  });

  test('passes bypassCache and marks complete:false when malformed items are dropped', async () => {
    mockCanvasGetAllComplete.mockResolvedValueOnce({
      items: [missingSubmissionsFixture[0], { id: 999 }, null],
      complete: true,
    });

    const result = await getMissingSubmissions(['101'], { bypassCache: true });

    expect(mockCached).toHaveBeenLastCalledWith(
      'missing:101',
      FIVE_MIN,
      expect.any(Function),
      Date.now,
      { bypassCache: true },
    );
    expect(result.items).toHaveLength(1);
    expect(result.complete).toBe(false);
  });
});

describe('stripHtmlToSnippet', () => {
  test('strips tags, scripts, styles, decodes entities, and truncates cleanly', () => {
    expect(
      stripHtmlToSnippet(
        '<style>body{color:red}</style><p>Exam &amp; Review<br>Room <b>204</b>&nbsp;&#39;A&#39;</p><script>alert(1)</script>',
      ),
    ).toBe("Exam & Review Room 204 'A'");
    expect(stripHtmlToSnippet('a'.repeat(50), 10)).toBe('aaaaaaaaa…');
    expect(stripHtmlToSnippet(null)).toBe('');
  });
});

describe('getCourseAnnouncements', () => {
  const from = new Date('2026-11-20T06:00:00.000Z');
  const to = new Date('2026-12-06T05:59:59.999Z');

  test('skips network when courseIds is empty', async () => {
    expect(await getCourseAnnouncements([], from, to)).toEqual({ items: [], complete: true });
    expect(mockCanvasGetAllComplete).not.toHaveBeenCalled();
  });

  test('passes explicit start_date, end_date, and sorted context_codes[]', async () => {
    mockCanvasGetAllComplete.mockResolvedValueOnce({
      items: [
        {
          id: 901,
          title: 'Midterm Room Change',
          context_code: 'course_102',
          posted_at: '2026-12-05T15:00:00Z',
          html_url: '/courses/102/discussion_topics/901',
          message: '<p>Moved to <strong>Hall B</strong>.</p>',
          read_state: 'unread',
          author: { display_name: 'Prof. Ada' },
        },
        {
          id: 902,
          title: 'External link sanitized',
          context_code: 'course_101',
          posted_at: '2026-12-04T12:00:00Z',
          html_url: 'https://evil.example/x',
          message: '',
          read_state: 'read',
        },
      ],
      complete: true,
    });

    const result = await getCourseAnnouncements(['102', '101', '102'], from, to);

    const calledPath = mockCanvasGetAllComplete.mock.calls[0]?.[0] as string;
    expect(calledPath).toContain(`start_date=${encodeURIComponent(from.toISOString())}`);
    expect(calledPath).toContain(`end_date=${encodeURIComponent(to.toISOString())}`);
    expect(calledPath).toContain('&context_codes[]=course_101&context_codes[]=course_102');
    expect(result).toEqual({
      complete: true,
      items: [
        {
          id: '901',
          courseId: '102',
          title: 'Midterm Room Change',
          postedAt: '2026-12-05T15:00:00Z',
          url: `${location.origin}/courses/102/discussion_topics/901`,
          snippet: 'Moved to Hall B.',
          unread: true,
          authorName: 'Prof. Ada',
        },
        {
          id: '902',
          courseId: '101',
          title: 'External link sanitized',
          postedAt: '2026-12-04T12:00:00Z',
          url: '#',
          snippet: '',
          unread: false,
          authorName: null,
        },
      ],
    });
  });

  test('falls back to per-course fetches when batched request returns 403', async () => {
    mockCanvasGetAllComplete
      .mockRejectedValueOnce(new CanvasApiError(403, 'http-403'))
      .mockResolvedValueOnce({
        items: [
          {
            id: 910,
            title: 'Allowed course announcement',
            context_code: 'course_101',
            posted_at: '2026-12-05T10:00:00Z',
            html_url: '/courses/101/discussion_topics/910',
            message: 'Hello',
          },
        ],
        complete: true,
      })
      .mockRejectedValueOnce(new CanvasApiError(403, 'http-403'));

    const result = await getCourseAnnouncements(['101', '102'], from, to);

    expect(mockCanvasGetAllComplete).toHaveBeenCalledTimes(3);
    expect(result.items.map((a) => a.id)).toEqual(['910']);
    expect(result.complete).toBe(true);
  });
});

describe('getCoursesAssignments', () => {
  test('maps graded, submitted, excused, and placeholder unsubmitted submissions accurately', async () => {
    mockCanvasGetAll.mockResolvedValueOnce([
      {
        id: 1,
        course_id: 101,
        name: 'Unsubmitted placeholder',
        due_at: '2026-12-10T23:59:00Z',
        html_url: '/courses/101/assignments/1',
        points_possible: 50,
        grading_type: 'points',
        omit_from_final_grade: false,
        published: true,
        submission: {
          workflow_state: 'unsubmitted',
          score: null,
          grade: null,
          submitted_at: null,
          graded_at: null,
          excused: false,
          missing: false,
        },
      },
      {
        id: 2,
        course_id: 101,
        name: 'Graded Quiz',
        is_quiz_assignment: true,
        quiz_id: 77,
        due_at: '2026-12-04T18:00:00Z',
        html_url: '/courses/101/quizzes/77',
        points_possible: 20,
        grading_type: 'points',
        published: true,
        submission: {
          workflow_state: 'graded',
          score: 18,
          grade: '18',
          submitted_at: '2026-12-04T17:00:00Z',
          graded_at: '2026-12-05T09:00:00Z',
          excused: false,
          missing: false,
        },
      },
      {
        id: 3,
        course_id: 101,
        name: 'Draft Unpublished',
        published: false,
      },
    ]);

    const map = await getCoursesAssignments(['101']);
    const list = map.get('101') ?? [];
    expect(list).toHaveLength(2);
    expect(list[0]?.submission).toEqual({
      submitted: false,
      graded: false,
      excused: false,
      missing: false,
      score: null,
      grade: null,
      submittedAt: null,
      gradedAt: null,
    });
    expect(list[1]).toMatchObject({
      id: '2',
      plannableType: 'quiz',
      plannableId: '77',
      pointsPossible: 20,
      submission: {
        submitted: true,
        graded: true,
        score: 18,
        gradedAt: '2026-12-05T09:00:00Z',
      },
    });
  });

  test('skips 403 course without failing other courses', async () => {
    mockCanvasGetAll
      .mockResolvedValueOnce([
        { id: 10, name: 'HW 1', html_url: '/courses/101/assignments/10', published: true },
      ])
      .mockRejectedValueOnce(new CanvasApiError(403, 'http-403'));

    const map = await getCoursesAssignments(['101', '102']);
    expect(map.get('101')).toHaveLength(1);
    expect(map.get('102')).toEqual([]);
  });
});

describe('getCourseGradingData', () => {
  test('fetches course metadata, normalizes grading scheme, and maps assignment groups with rules', async () => {
    mockCanvasFetch.mockResolvedValueOnce({
      data: {
        id: 101,
        name: 'Intro CS',
        course_code: 'CS 101',
        apply_assignment_group_weights: true,
        hide_final_grades: false,
        enrollments: [
          {
            type: 'student',
            computed_current_score: 91.5,
            computed_current_grade: 'A-',
          },
        ],
        grading_scheme: [
          { name: 'A', value: 0.93 },
          { name: 'A-', value: 0.9 },
          { name: 'B+', value: 0.87 },
        ],
      },
      next: null,
    });
    mockCanvasGetAll.mockResolvedValueOnce([
      {
        id: 500,
        name: 'Homework',
        group_weight: 40,
        rules: { drop_lowest: 1, drop_highest: 0, never_drop: [11] },
        assignments: [
          {
            id: 11,
            name: 'HW 1',
            points_possible: 50,
            grading_type: 'points',
            omit_from_final_grade: false,
            html_url: '/courses/101/assignments/11',
            submission: { workflow_state: 'graded', score: 45, graded_at: '2026-12-01T00:00:00Z' },
          },
        ],
      },
    ]);

    const data = await getCourseGradingData('101');
    expect(data).toMatchObject({
      courseId: '101',
      courseName: 'Intro CS',
      courseCode: 'CS 101',
      applyAssignmentGroupWeights: true,
      hideFinalGrades: false,
      currentScore: 91.5,
      currentGrade: 'A-',
      gradingScheme: [
        { name: 'A', value: 93 },
        { name: 'A-', value: 90 },
        { name: 'B+', value: 87 },
      ],
    });
    expect(data.groups).toHaveLength(1);
    expect(data.groups[0]).toMatchObject({
      id: '500',
      name: 'Homework',
      groupWeight: 40,
      rules: { dropLowest: 1, dropHighest: 0, neverDropIds: ['11'] },
    });
    expect(data.groups[0]?.assignments[0]?.submission?.score).toBe(45);
  });

  test('threads explicit origin and credentials through endpoints and resolves html_url against that origin', async () => {
    const SCHOOL = 'https://school.instructure.com';
    mockCanvasFetch.mockResolvedValueOnce({
      data: { id: 101, name: 'Intro CS', course_code: 'CS 101', enrollments: [] },
      next: null,
    });
    mockCanvasGetAll.mockResolvedValueOnce([
      {
        id: 500,
        name: 'Homework',
        group_weight: 40,
        assignments: [
          {
            id: 11,
            name: 'HW 1',
            points_possible: 50,
            grading_type: 'points',
            html_url: '/courses/101/assignments/11',
          },
        ],
      },
    ]);

    const data = await getCourseGradingData('101', { origin: SCHOOL, credentials: 'include' });
    expect(mockCanvasFetch).toHaveBeenCalledWith(
      expect.stringContaining('/api/v1/courses/101'),
      { origin: SCHOOL, credentials: 'include' },
    );
    expect(mockCanvasGetAll).toHaveBeenCalledWith(
      expect.stringContaining('/api/v1/courses/101/assignment_groups'),
      undefined,
      { origin: SCHOOL, credentials: 'include' },
    );
    expect(data.groups[0]?.assignments[0]?.url).toBe(`${SCHOOL}/courses/101/assignments/11`);
  });
});
