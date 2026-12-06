import { beforeEach, describe, expect, test, vi } from 'vitest';
import dashboardCardsFixture from '../../fixtures/canvas/dashboard_cards.json';
import coursesTotalScoresFixture from '../../fixtures/canvas/courses_total_scores.json';
import missingSubmissionsFixture from '../../fixtures/canvas/missing_submissions.json';
import plannerItemsFixture from '../../fixtures/canvas/planner_items.json';

vi.mock('../../../src/lib/canvas/api', () => ({
  canvasGetAll: vi.fn(),
  canvasGetAllComplete: vi.fn(),
}));

vi.mock('../../../src/lib/canvas/cache', () => ({
  cached: vi.fn((_name: string, _ttlMs: number, load: () => Promise<unknown>) => load()),
}));

import { canvasGetAll, canvasGetAllComplete } from '../../../src/lib/canvas/api';
import { cached } from '../../../src/lib/canvas/cache';
import {
  getActiveCourses,
  getCalendarPlannerItems,
  getCourseScores,
  getDashboardCards,
  getMissingSubmissions,
  getUpcomingItems,
} from '../../../src/lib/canvas/endpoints';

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
