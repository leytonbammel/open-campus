import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import * as cache from '../../../src/lib/canvas/cache';
import * as endpoints from '../../../src/lib/canvas/endpoints';
import * as write from '../../../src/lib/canvas/write';
import { updateTodoSettings } from '../../../src/lib/storage/todo-settings';
import { t } from '../../../src/lib/strings';
import {
  createTodoStore,
  getTodoStore,
  resetTodoStoreForTest,
} from '../../../src/content/todo/todo-store';
import { makeUpcomingItem } from '../helpers/upcoming-item';

const NOW = new Date(2026, 11, 10, 14, 0, 0, 0);

beforeEach(() => {
  fakeBrowser.reset();
  resetTodoStoreForTest();
  vi.spyOn(endpoints, 'getCourseAnnouncements').mockResolvedValue({ items: [], complete: true });
  vi.spyOn(endpoints, 'getCoursesAssignments').mockResolvedValue(new Map());
});

afterEach(() => {
  resetTodoStoreForTest();
  vi.restoreAllMocks();
});

describe('todo-store', () => {
  test('ensureLoaded fetches active courses, planner items, and missing submissions once across concurrent callers', async () => {
    const past = new Date(2026, 11, 8, 23, 59).toISOString();
    const future = new Date(2026, 11, 12, 23, 59).toISOString();

    const coursesSpy = vi.spyOn(endpoints, 'getActiveCourses').mockResolvedValue({
      items: [{ courseId: '101', name: 'Biology', courseCode: 'BIO 101' }],
      complete: true,
    });
    const plannerSpy = vi.spyOn(endpoints, 'getCalendarPlannerItems').mockResolvedValue({
      items: [
        makeUpcomingItem({ id: '1', assignmentId: '1', courseId: '101', dueAt: future, title: 'HW 1' }),
      ],
      complete: true,
    });
    const missingSpy = vi.spyOn(endpoints, 'getMissingSubmissions').mockResolvedValue({
      items: [
        makeUpcomingItem({ id: '2', assignmentId: '2', courseId: '101', dueAt: past, missing: true, title: 'Old Lab' }),
      ],
      complete: true,
    });

    const store = createTodoStore(() => NOW);
    await Promise.all([store.ensureLoaded(), store.ensureLoaded()]);

    expect(coursesSpy).toHaveBeenCalledTimes(1);
    expect(plannerSpy).toHaveBeenCalledTimes(1);
    expect(missingSpy).toHaveBeenCalledTimes(1);
    expect(missingSpy).toHaveBeenCalledWith(['101'], undefined);

    const state = store.getState();
    expect(state.status).toBe('ready');
    expect(state.courses.get('101')?.courseCode).toBe('BIO 101');
    expect(state.model.missing.map((i) => i.title)).toEqual(['Old Lab']);
    expect(state.model.upcoming.map((i) => i.title)).toEqual(['HW 1']);

    await store.ensureLoaded();
    expect(plannerSpy).toHaveBeenCalledTimes(1);
    store.dispose();
  });

  test('skips missing submissions fetch when includeCanvasMissing is false', async () => {
    await updateTodoSettings({ includeCanvasMissing: false });

    vi.spyOn(endpoints, 'getActiveCourses').mockResolvedValue({
      items: [{ courseId: '101', name: 'Biology', courseCode: 'BIO 101' }],
      complete: true,
    });
    vi.spyOn(endpoints, 'getCalendarPlannerItems').mockResolvedValue({ items: [], complete: true });
    const missingSpy = vi.spyOn(endpoints, 'getMissingSubmissions').mockResolvedValue({
      items: [],
      complete: true,
    });

    const store = createTodoStore(() => NOW);
    await store.ensureLoaded();

    expect(missingSpy).not.toHaveBeenCalled();
    expect(store.getState().status).toBe('ready');
    store.dispose();
  });

  test('rebuilds model on todoSettings changes and re-fetches when windows widen or includeCanvasMissing turns on', async () => {
    await updateTodoSettings({
      progressTimeframe: 'custom',
      upcomingDays: 7,
      lookbackDays: 7,
      includeCanvasMissing: false,
    });
    const in10Days = new Date(2026, 11, 20, 12, 0).toISOString();
    const in3Days = new Date(2026, 11, 13, 12, 0).toISOString();

    vi.spyOn(endpoints, 'getActiveCourses').mockResolvedValue({
      items: [{ courseId: '101', name: 'Biology', courseCode: 'BIO 101' }],
      complete: true,
    });
    const plannerSpy = vi.spyOn(endpoints, 'getCalendarPlannerItems').mockResolvedValue({
      items: [
        makeUpcomingItem({ id: '1', assignmentId: '1', courseId: '101', dueAt: in3Days, title: 'Soon' }),
        makeUpcomingItem({ id: '2', assignmentId: '2', courseId: '101', dueAt: in10Days, title: 'Later' }),
      ],
      complete: true,
    });
    const missingSpy = vi.spyOn(endpoints, 'getMissingSubmissions').mockResolvedValue({
      items: [],
      complete: true,
    });

    const store = createTodoStore(() => NOW);
    await store.ensureLoaded();
    expect(store.getState().model.upcoming.map((i) => i.title)).toEqual(['Soon']);
    expect(plannerSpy).toHaveBeenCalledTimes(1);

    // Narrowing upcomingDays rebuilds without refetching
    await updateTodoSettings({ upcomingDays: 2 });
    await new Promise((r) => setTimeout(r, 0));
    expect(plannerSpy).toHaveBeenCalledTimes(1);
    expect(store.getState().model.upcoming).toEqual([]);

    // Widening upcomingDays beyond fetched window triggers refetch
    await updateTodoSettings({ upcomingDays: 14 });
    await new Promise((r) => setTimeout(r, 20));
    expect(plannerSpy).toHaveBeenCalledTimes(2);
    expect(store.getState().model.upcoming.map((i) => i.title)).toEqual(['Soon', 'Later']);

    // Turning includeCanvasMissing on triggers refetch including missing_submissions
    await updateTodoSettings({ includeCanvasMissing: true });
    await new Promise((r) => setTimeout(r, 20));
    expect(missingSpy).toHaveBeenCalledTimes(1);
    store.dispose();
  });

  test('toggle marks item checked optimistically, saves overrideId for subsequent PUT uncheck, and invalidates cache', async () => {
    const future = new Date(2026, 11, 12, 23, 59).toISOString();
    vi.spyOn(endpoints, 'getActiveCourses').mockResolvedValue({
      items: [{ courseId: '101', name: 'Biology', courseCode: 'BIO 101' }],
      complete: true,
    });
    vi.spyOn(endpoints, 'getCalendarPlannerItems').mockResolvedValue({
      items: [
        makeUpcomingItem({
          id: '501',
          plannableType: 'assignment',
          assignmentId: '501',
          overrideId: null,
          courseId: '101',
          dueAt: future,
          title: 'HW 1',
        }),
      ],
      complete: true,
    });
    vi.spyOn(endpoints, 'getMissingSubmissions').mockResolvedValue({ items: [], complete: true });

    let resolveWrite!: (v: { overrideId: string }) => void;
    const writeSpy = vi.spyOn(write, 'setPlannerComplete').mockImplementationOnce(
      () => new Promise((resolve) => { resolveWrite = resolve; }),
    );
    const invalidateSpy = vi.spyOn(cache, 'invalidateCached').mockResolvedValue();

    const store = createTodoStore(() => NOW);
    await store.ensureLoaded();
    const key = store.getState().model.upcoming[0]!.key;

    const pending = store.toggle(key, true);
    // Optimistically checked before write resolves
    expect(store.getState().model.upcoming[0]!.checked).toBe(true);
    expect(writeSpy).toHaveBeenCalledWith(
      { plannableType: 'assignment', id: '501', overrideId: null },
      true,
    );

    resolveWrite({ overrideId: '999' });
    expect(await pending).toBe(true);
    expect(store.getState().model.upcoming[0]!.overrideId).toBe('999');
    expect(invalidateSpy).toHaveBeenCalledWith(['planner:', 'missing:', 'course_assignments:']);

    // Unchecking now passes the saved overrideId so PUT is used
    writeSpy.mockResolvedValueOnce({ overrideId: '999' });
    expect(await store.toggle(key, false)).toBe(true);
    expect(writeSpy).toHaveBeenLastCalledWith(
      { plannableType: 'assignment', id: '501', overrideId: '999' },
      false,
    );
    expect(store.getState().model.upcoming[0]!.checked).toBe(false);
    store.dispose();
  });

  test('toggle reverts optimistic state and sets writeError when setPlannerComplete rejects', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const future = new Date(2026, 11, 12, 23, 59).toISOString();
    vi.spyOn(endpoints, 'getActiveCourses').mockResolvedValue({
      items: [{ courseId: '101', name: 'Biology', courseCode: 'BIO 101' }],
      complete: true,
    });
    vi.spyOn(endpoints, 'getCalendarPlannerItems').mockResolvedValue({
      items: [
        makeUpcomingItem({ id: '501', assignmentId: '501', courseId: '101', dueAt: future, title: 'HW 1' }),
      ],
      complete: true,
    });
    vi.spyOn(endpoints, 'getMissingSubmissions').mockResolvedValue({ items: [], complete: true });
    vi.spyOn(write, 'setPlannerComplete').mockRejectedValueOnce(new Error('network down'));
    const invalidateSpy = vi.spyOn(cache, 'invalidateCached').mockResolvedValue();

    const store = createTodoStore(() => NOW);
    await store.ensureLoaded();
    const key = store.getState().model.upcoming[0]!.key;

    expect(await store.toggle(key, true)).toBe(false);
    expect(store.getState().model.upcoming[0]!.checked).toBe(false);
    expect(store.getState().writeError).toBe(t.todo.writeError);
    expect(invalidateSpy).not.toHaveBeenCalled();
    store.dispose();
  });

  test('refresh({ bypassCache: true }) bypasses API cache, clears writeError and checked overlay', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const future = new Date(2026, 11, 12, 23, 59).toISOString();
    const coursesSpy = vi.spyOn(endpoints, 'getActiveCourses').mockResolvedValue({
      items: [{ courseId: '101', name: 'Biology', courseCode: 'BIO 101' }],
      complete: true,
    });
    const plannerSpy = vi.spyOn(endpoints, 'getCalendarPlannerItems').mockResolvedValue({
      items: [
        makeUpcomingItem({ id: '501', assignmentId: '501', courseId: '101', dueAt: future, title: 'HW 1' }),
      ],
      complete: true,
    });
    const missingSpy = vi.spyOn(endpoints, 'getMissingSubmissions').mockResolvedValue({
      items: [],
      complete: true,
    });
    vi.spyOn(write, 'setPlannerComplete').mockRejectedValueOnce(new Error('fail'));

    const store = createTodoStore(() => NOW);
    await store.ensureLoaded();
    await store.toggle(store.getState().model.upcoming[0]!.key, true);
    expect(store.getState().writeError).toBe(t.todo.writeError);

    await store.refresh({ bypassCache: true });

    expect(coursesSpy).toHaveBeenLastCalledWith({ bypassCache: true });
    expect(plannerSpy).toHaveBeenLastCalledWith(expect.any(Date), expect.any(Date), {
      bypassCache: true,
    });
    expect(missingSpy).toHaveBeenLastCalledWith(['101'], { bypassCache: true });
    expect(store.getState().writeError).toBeNull();
    store.dispose();
  });

  test('sets status to error when initial load fails and getTodoStore returns a singleton', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(endpoints, 'getActiveCourses').mockRejectedValueOnce(new Error('boom'));
    vi.spyOn(endpoints, 'getCalendarPlannerItems').mockResolvedValue({ items: [], complete: true });

    const s1 = getTodoStore();
    const s2 = getTodoStore();
    expect(s1).toBe(s2);

    await s1.ensureLoaded();
    expect(s1.getState().status).toBe('error');
  });

  test('loads announcements, completed items, and course progress bars and updates live on toggle/timeframe change', async () => {
    vi.spyOn(endpoints, 'getActiveCourses').mockResolvedValue({
      items: [{ courseId: '101', name: 'Biology', courseCode: 'BIO 101' }],
      complete: true,
    });
    const dueToday = new Date(2026, 11, 10, 23, 59).toISOString();
    vi.spyOn(endpoints, 'getCalendarPlannerItems').mockResolvedValue({
      items: [
        makeUpcomingItem({ id: '1', assignmentId: '1', courseId: '101', dueAt: dueToday, title: 'Lab 1' }),
      ],
      complete: true,
    });
    vi.spyOn(endpoints, 'getMissingSubmissions').mockResolvedValue({ items: [], complete: true });
    vi.spyOn(endpoints, 'getCourseAnnouncements').mockResolvedValue({
      items: [
        {
          id: 'a1',
          courseId: '101',
          title: 'Exam Review',
          postedAt: new Date(2026, 11, 9, 10, 0).toISOString(),
          url: 'https://school.instructure.com/courses/101/discussion_topics/a1',
          snippet: 'Review session Friday',
          unread: true,
          authorName: 'Prof',
        },
      ],
      complete: true,
    });
    vi.spyOn(endpoints, 'getCoursesAssignments').mockResolvedValue(
      new Map([
        [
          '101',
          [
            {
              id: '1',
              plannableType: 'assignment',
              plannableId: '1',
              courseId: '101',
              assignmentGroupId: '10',
              title: 'Lab 1',
              dueAt: dueToday,
              url: 'https://school.instructure.com/courses/101/assignments/1',
              pointsPossible: 20,
              gradingType: 'points',
              omitFromFinalGrade: false,
              submission: null,
            },
            {
              id: '2',
              plannableType: 'assignment',
              plannableId: '2',
              courseId: '101',
              assignmentGroupId: '10',
              title: 'Quiz 1',
              dueAt: new Date(2026, 11, 8, 12, 0).toISOString(),
              url: 'https://school.instructure.com/courses/101/assignments/2',
              pointsPossible: 10,
              gradingType: 'points',
              omitFromFinalGrade: false,
              submission: {
                submitted: true,
                graded: true,
                excused: false,
                missing: false,
                score: 9,
                grade: '9',
                submittedAt: new Date(2026, 11, 8, 10, 0).toISOString(),
                gradedAt: new Date(2026, 11, 9, 9, 0).toISOString(),
              },
            },
          ],
        ],
      ]),
    );
    vi.spyOn(write, 'setPlannerComplete').mockResolvedValue({ overrideId: '77' });
    vi.spyOn(cache, 'invalidateCached').mockResolvedValue();

    const store = createTodoStore(() => NOW);
    await store.ensureLoaded();
    await new Promise((r) => setTimeout(r, 0));

    const state = store.getState();
    expect(state.announcementsStatus).toBe('ready');
    expect(state.announcements.map((a) => a.title)).toEqual(['Exam Review']);
    expect(state.assignmentsStatus).toBe('ready');
    expect(state.completed.graded.map((c) => c.title)).toEqual(['Quiz 1']);
    expect(state.progress).toEqual([
      { courseId: '101', courseLabel: 'BIO 101', courseName: 'Biology', completed: 1, total: 2, percent: 50 },
    ]);

    // Checking off Lab 1 immediately bumps progress to 2/2 (100%) and adds it to Completed -> Ungraded
    await store.toggle('assignment:1', true);
    expect(store.getState().progress[0]?.percent).toBe(100);
    expect(store.getState().completed.ungraded.map((c) => c.title)).toEqual(['Lab 1']);

    // Switching timeframe to 'day' filters progress, to-do, announcements, and completed to today
    await updateTodoSettings({ progressTimeframe: 'day' });
    await new Promise((r) => setTimeout(r, 0));
    expect(store.getState().progress[0]).toMatchObject({ completed: 1, total: 1, percent: 100 });
    expect(store.getState().announcements).toEqual([]);
    expect(store.getState().completed.graded).toEqual([]);
    expect(store.getState().completed.ungraded.map((c) => c.title)).toEqual(['Lab 1']);
    store.dispose();
  });
});
