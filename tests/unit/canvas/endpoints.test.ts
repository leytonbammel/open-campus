import { beforeEach, describe, expect, test, vi } from 'vitest';
import dashboardCardsFixture from '../../fixtures/canvas/dashboard_cards.json';
import coursesTotalScoresFixture from '../../fixtures/canvas/courses_total_scores.json';
import plannerItemsFixture from '../../fixtures/canvas/planner_items.json';

vi.mock('../../../src/lib/canvas/api', () => ({
  canvasGetAll: vi.fn(),
}));

vi.mock('../../../src/lib/canvas/cache', () => ({
  cached: vi.fn((_name: string, _ttlMs: number, load: () => Promise<unknown>) => load()),
}));

import { canvasGetAll } from '../../../src/lib/canvas/api';
import { cached } from '../../../src/lib/canvas/cache';
import {
  getCourseScores,
  getDashboardCards,
  getUpcomingItems,
} from '../../../src/lib/canvas/endpoints';

const mockCanvasGetAll = vi.mocked(canvasGetAll);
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

    expect(items).toHaveLength(8);
    expect(items[0]).toEqual({
      courseId: '101',
      title: 'Problem Set 4',
      dueAt: '2026-12-05T23:59:00Z',
      url: `${location.origin}/courses/101/assignments/5001`,
      done: false,
      missing: false,
    });
    expect(items.find((i) => i.title === 'Submitted essay')?.done).toBe(true);
    expect(items.find((i) => i.title === 'Graded quiz')?.done).toBe(true);
    expect(items.find((i) => i.title === 'Missing lab')?.missing).toBe(true);
    expect(items.find((i) => i.title === 'Missing lab')?.done).toBe(false);
    expect(items.find((i) => i.title === 'Marked complete reading')?.done).toBe(true);
    expect(items.find((i) => i.title === 'Welcome announcement')?.done).toBe(true);
    expect(items.find((i) => i.title === 'Office hours')).toEqual({
      courseId: null,
      title: 'Office hours',
      dueAt: '2026-12-09T16:00:00Z',
      url: `${location.origin}/calendar?event_id=5007`,
      done: true,
      missing: false,
    });
    expect(items.find((i) => i.title === 'External phishing link')).toEqual({
      courseId: '101',
      title: 'External phishing link',
      dueAt: null,
      url: '#',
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
