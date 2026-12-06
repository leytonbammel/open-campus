import { describe, expect, test } from 'vitest';
import {
  buildTodoModel,
  computeTodoFetchWindow,
  countsByCourse,
  todoItemKey,
} from '../../../src/lib/todo/model';
import { makeUpcomingItem } from '../helpers/upcoming-item';

// Thu Dec 10 2026 14:30 local time (America/Chicago via tests/setup/tz.ts)
const NOW = new Date(2026, 11, 10, 14, 30, 0, 0);
const DEFAULT_SETTINGS = {
  upcomingDays: 14,
  lookbackDays: 14,
  includeCanvasMissing: true,
};

describe('computeTodoFetchWindow', () => {
  test('starts at local 00:00 lookbackDays ago and ends at local 23:59:59.999 upcomingDays ahead', () => {
    const { from, to } = computeTodoFetchWindow(NOW, { lookbackDays: 14, upcomingDays: 7 });
    expect(from).toEqual(new Date(2026, 10, 26, 0, 0, 0, 0));
    expect(to).toEqual(new Date(2026, 11, 17, 23, 59, 59, 999));
  });
});

describe('buildTodoModel', () => {
  test('filters strictly to graded assignments, quizzes and graded discussions with courseId and valid dueAt', () => {
    const due = new Date(2026, 11, 12, 23, 59).toISOString();
    const model = buildTodoModel({
      plannerItems: [
        makeUpcomingItem({ id: '1', plannableType: 'assignment', assignmentId: '1', isGraded: true, dueAt: due, title: 'A1' }),
        makeUpcomingItem({ id: '2', plannableType: 'quiz', assignmentId: '20', isGraded: true, dueAt: due, title: 'Q1' }),
        makeUpcomingItem({ id: '3', plannableType: 'discussion_topic', assignmentId: '30', isGraded: true, dueAt: due, title: 'D1' }),
        makeUpcomingItem({ id: '4', plannableType: 'discussion_topic', isGraded: false, dueAt: due, title: 'Ungraded Disc' }),
        makeUpcomingItem({ id: '5', plannableType: 'planner_note', isGraded: false, dueAt: due, title: 'Note' }),
        makeUpcomingItem({ id: '6', plannableType: 'calendar_event', isGraded: false, dueAt: due, title: 'Event' }),
        makeUpcomingItem({ id: '7', plannableType: 'announcement', isGraded: false, dueAt: due, title: 'Announcement' }),
        makeUpcomingItem({ id: '8', plannableType: 'assignment', courseId: null, isGraded: true, dueAt: due, title: 'No course' }),
        makeUpcomingItem({ id: '9', plannableType: 'assignment', dueAt: null, isGraded: true, title: 'No due' }),
        makeUpcomingItem({ id: '10', plannableType: 'assignment', dueAt: 'not-a-date', isGraded: true, title: 'Bad due' }),
      ],
      canvasMissing: [],
      settings: DEFAULT_SETTINGS,
      now: NOW,
    });

    expect(model.upcoming.map((i) => i.title)).toEqual(['A1', 'D1', 'Q1']);
    expect(model.missing).toEqual([]);
  });

  test('excludes items already completed in Canvas from both missing and upcoming', () => {
    const past = new Date(2026, 11, 8, 23, 59).toISOString();
    const future = new Date(2026, 11, 12, 23, 59).toISOString();
    const model = buildTodoModel({
      plannerItems: [
        makeUpcomingItem({ id: '1', assignmentId: '1', dueAt: past, completed: true, title: 'Done past' }),
        makeUpcomingItem({ id: '2', assignmentId: '2', dueAt: future, completed: true, title: 'Done future' }),
        makeUpcomingItem({ id: '3', assignmentId: '3', dueAt: past, completed: false, title: 'Open past' }),
      ],
      canvasMissing: [
        // Stale missing_submissions copy of item 1 must not resurrect it!
        makeUpcomingItem({ id: '1', assignmentId: '1', dueAt: past, completed: false, missing: true, title: 'Done past stale' }),
        makeUpcomingItem({ id: '4', assignmentId: '4', dueAt: past, completed: true, missing: true, title: 'Done canvas missing' }),
      ],
      settings: DEFAULT_SETTINGS,
      now: NOW,
    });

    expect(model.missing.map((i) => i.title)).toEqual(['Open past']);
    expect(model.upcoming).toEqual([]);
  });

  test('places past-due items within local start-of-day minus lookbackDays in missing, drops older unflagged, keeps flagged missing', () => {
    const insideLookback = new Date(2026, 10, 26, 0, 0, 0, 0).toISOString(); // exact boundary
    const beforeLookbackUnflagged = new Date(2026, 10, 25, 23, 59, 59, 999).toISOString();
    const beforeLookbackFlagged = new Date(2026, 9, 1, 23, 59, 0, 0).toISOString();

    const model = buildTodoModel({
      plannerItems: [
        makeUpcomingItem({ id: '1', assignmentId: '1', dueAt: insideLookback, missing: false, title: 'Boundary' }),
        makeUpcomingItem({ id: '2', assignmentId: '2', dueAt: beforeLookbackUnflagged, missing: false, title: 'Too old unflagged' }),
        makeUpcomingItem({ id: '3', assignmentId: '3', dueAt: beforeLookbackFlagged, missing: true, title: 'Old flagged' }),
      ],
      canvasMissing: [],
      settings: DEFAULT_SETTINGS,
      now: NOW,
    });

    expect(model.missing.map((i) => i.title)).toEqual(['Old flagged', 'Boundary']);
  });

  test('merges canvasMissing when includeCanvasMissing is true and ignores it when false', () => {
    const oldMissing = makeUpcomingItem({
      id: '90',
      assignmentId: '90',
      dueAt: new Date(2026, 8, 15, 23, 59).toISOString(),
      missing: true,
      title: 'September Essay',
    });

    const included = buildTodoModel({
      plannerItems: [],
      canvasMissing: [oldMissing],
      settings: { ...DEFAULT_SETTINGS, includeCanvasMissing: true },
      now: NOW,
    });
    expect(included.missing.map((i) => i.title)).toEqual(['September Essay']);

    const excluded = buildTodoModel({
      plannerItems: [],
      canvasMissing: [oldMissing],
      settings: { ...DEFAULT_SETTINGS, includeCanvasMissing: false },
      now: NOW,
    });
    expect(excluded.missing).toEqual([]);
  });

  test('deduplicates planner and canvasMissing by assignmentId (and fallback type:id) with planner item winning', () => {
    const past = new Date(2026, 11, 8, 23, 59).toISOString();
    const plannerQuiz = makeUpcomingItem({
      id: '500',
      plannableType: 'quiz',
      assignmentId: '700',
      overrideId: '42',
      dueAt: past,
      title: 'Quiz from Planner',
    });
    const missingQuiz = makeUpcomingItem({
      id: '500',
      plannableType: 'quiz',
      assignmentId: '700',
      overrideId: null,
      dueAt: past,
      missing: true,
      title: 'Quiz from Missing',
    });
    // Fallback match by plannableType:id when planner lacked assignmentId
    const plannerNoAid = makeUpcomingItem({
      id: '600',
      plannableType: 'quiz',
      assignmentId: null,
      dueAt: past,
      title: 'Fallback Planner Quiz',
    });
    const missingWithAid = makeUpcomingItem({
      id: '600',
      plannableType: 'quiz',
      assignmentId: '800',
      dueAt: past,
      missing: true,
      title: 'Fallback Missing Quiz',
    });

    const model = buildTodoModel({
      plannerItems: [plannerQuiz, plannerNoAid],
      canvasMissing: [missingQuiz, missingWithAid],
      settings: DEFAULT_SETTINGS,
      now: NOW,
    });

    expect(model.missing).toHaveLength(2);
    expect(model.missing.map((i) => i.title)).toEqual([
      'Fallback Planner Quiz',
      'Quiz from Planner',
    ]);
    expect(model.missing.find((i) => i.title === 'Quiz from Planner')?.overrideId).toBe('42');
  });

  test('places items from now through end-of-local-day(now + upcomingDays) in upcoming and excludes past-window items', () => {
    const exactNow = NOW.toISOString();
    const endOfWindow = new Date(2026, 11, 24, 23, 59, 59, 999).toISOString();
    const pastWindow = new Date(2026, 11, 25, 0, 0, 0, 0).toISOString();

    const model = buildTodoModel({
      plannerItems: [
        makeUpcomingItem({ id: '1', assignmentId: '1', dueAt: exactNow, title: 'Due now' }),
        makeUpcomingItem({ id: '2', assignmentId: '2', dueAt: endOfWindow, title: 'End of window' }),
        makeUpcomingItem({ id: '3', assignmentId: '3', dueAt: pastWindow, title: 'Past window' }),
      ],
      canvasMissing: [],
      settings: DEFAULT_SETTINGS,
      now: NOW,
    });

    expect(model.upcoming.map((i) => i.title)).toEqual(['Due now', 'End of window']);
    expect(model.missing).toEqual([]);
  });

  test('sorts missing and upcoming by dueAt ascending with case-insensitive title tie-break', () => {
    const t1 = new Date(2026, 11, 12, 23, 59).toISOString();
    const t2 = new Date(2026, 11, 11, 12, 0).toISOString();

    const model = buildTodoModel({
      plannerItems: [
        makeUpcomingItem({ id: '1', assignmentId: '1', dueAt: t1, title: 'zebra' }),
        makeUpcomingItem({ id: '2', assignmentId: '2', dueAt: t1, title: 'Alpha' }),
        makeUpcomingItem({ id: '3', assignmentId: '3', dueAt: t2, title: 'Earlier' }),
      ],
      canvasMissing: [],
      settings: DEFAULT_SETTINGS,
      now: NOW,
    });

    expect(model.upcoming.map((i) => i.title)).toEqual(['Earlier', 'Alpha', 'zebra']);
  });

  test('applies checked overlay without removing items and countsByCourse excludes checked items', () => {
    const past = new Date(2026, 11, 8, 23, 59).toISOString();
    const future = new Date(2026, 11, 12, 23, 59).toISOString();
    const m1 = makeUpcomingItem({ id: '1', assignmentId: '1', courseId: '101', dueAt: past, title: 'M1' });
    const m2 = makeUpcomingItem({ id: '2', assignmentId: '2', courseId: '101', dueAt: past, title: 'M2' });
    const u1 = makeUpcomingItem({ id: '3', assignmentId: '3', courseId: '101', dueAt: future, title: 'U1' });
    const u2 = makeUpcomingItem({ id: '4', assignmentId: '4', courseId: '102', dueAt: future, title: 'U2' });

    const checked = new Map<string, boolean>([[todoItemKey(m1), true]]);
    const model = buildTodoModel({
      plannerItems: [m1, m2, u1, u2],
      canvasMissing: [],
      settings: DEFAULT_SETTINGS,
      now: NOW,
      checked,
    });

    expect(model.missing).toHaveLength(2);
    expect(model.missing[0]!.checked).toBe(true);
    expect(model.missing[1]!.checked).toBe(false);

    const counts = countsByCourse(model);
    expect(counts.get('101')).toEqual({ upcoming: 1, missing: 1 });
    expect(counts.get('102')).toEqual({ upcoming: 1, missing: 0 });
  });
});
