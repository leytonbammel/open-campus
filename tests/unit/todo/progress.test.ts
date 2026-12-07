import { describe, expect, test } from 'vitest';
import type { ActiveCourse, CourseAssignment } from '../../../src/lib/canvas/types';
import { buildCourseProgress, computeProgressWindow } from '../../../src/lib/todo/progress';

const ORIGIN = 'https://school.instructure.com';

function makeAssignment(overrides: Partial<CourseAssignment> = {}): CourseAssignment {
  return {
    id: '1',
    plannableType: 'assignment',
    plannableId: '1',
    courseId: '101',
    assignmentGroupId: '10',
    title: 'HW',
    dueAt: '2026-12-06T23:59:00-06:00',
    url: `${ORIGIN}/courses/101/assignments/1`,
    pointsPossible: 10,
    gradingType: 'points',
    omitFromFinalGrade: false,
    submission: null,
    ...overrides,
  };
}

describe('computeProgressWindow', () => {
  // Dec 9, 2026 is a Wednesday in America/Chicago (TZ set by tests/setup/tz.ts)
  const wed = new Date('2026-12-09T14:30:00-06:00');

  test('computes rolling day, week (±7d), month (±30d), custom, and semester windows', () => {
    const day = computeProgressWindow(wed, 'day')!;
    expect(day.from).toEqual(new Date(2026, 11, 9, 0, 0, 0, 0));
    expect(day.to).toEqual(new Date(2026, 11, 9, 23, 59, 59, 999));

    const week = computeProgressWindow(wed, 'week')!;
    expect(week.from).toEqual(new Date(2026, 11, 2, 0, 0, 0, 0));
    expect(week.to).toEqual(new Date(2026, 11, 16, 23, 59, 59, 999));

    const month = computeProgressWindow(wed, 'month')!;
    expect(month.from).toEqual(new Date(2026, 10, 9, 0, 0, 0, 0));
    expect(month.to).toEqual(new Date(2027, 0, 8, 23, 59, 59, 999));

    const custom = computeProgressWindow(wed, 'custom', { lookbackDays: 2, upcomingDays: 5 })!;
    expect(custom.from).toEqual(new Date(2026, 11, 7, 0, 0, 0, 0));
    expect(custom.to).toEqual(new Date(2026, 11, 14, 23, 59, 59, 999));

    expect(computeProgressWindow(wed, 'semester')).toBeNull();
  });
});

describe('buildCourseProgress', () => {
  const wed = new Date('2026-12-09T14:30:00-06:00');
  const courses = new Map<string, ActiveCourse>([
    ['101', { courseId: '101', name: 'Intro CS', courseCode: 'CS 101' }],
    ['102', { courseId: '102', name: 'Calculus II', courseCode: 'MATH 202' }],
  ]);

  const courseAssignments = new Map<string, CourseAssignment[]>([
    [
      '101',
      [
        makeAssignment({
          id: '1',
          dueAt: '2026-12-09T23:59:00-06:00',
          submission: {
            submitted: true,
            graded: false,
            excused: false,
            missing: false,
            score: null,
            grade: null,
            submittedAt: '2026-12-09T10:00:00-06:00',
            gradedAt: null,
          },
        }),
        makeAssignment({ id: '2', dueAt: '2026-12-11T23:59:00-06:00' }),
        makeAssignment({ id: '3', dueAt: '2026-10-15T23:59:00-06:00' }),
        makeAssignment({ id: '4', dueAt: null }),
      ],
    ],
    ['102', []],
  ]);

  test('computes per-course completion for week and semester, respects live checked overlay and filters', () => {
    const week = buildCourseProgress({
      courses,
      courseAssignments,
      plannerItems: [],
      origin: ORIGIN,
      settings: {
        progressTimeframe: 'week',
        progressHideIdleCourses: false,
        disabledProgressCourses: [],
      },
      now: wed,
    });
    expect(week).toEqual([
      { courseId: '101', courseLabel: 'CS 101', courseName: 'Intro CS', completed: 1, total: 2, percent: 50 },
      { courseId: '102', courseLabel: 'MATH 202', courseName: 'Calculus II', completed: 0, total: 0, percent: 0 },
    ]);

    const weekChecked = buildCourseProgress({
      courses,
      courseAssignments,
      plannerItems: [],
      checked: new Map([['assignment:2', true]]),
      origin: ORIGIN,
      settings: {
        progressTimeframe: 'week',
        progressHideIdleCourses: true,
        disabledProgressCourses: [],
      },
      now: wed,
    });
    expect(weekChecked).toEqual([
      { courseId: '101', courseLabel: 'CS 101', courseName: 'Intro CS', completed: 2, total: 2, percent: 100 },
    ]);

    const semester = buildCourseProgress({
      courses,
      courseAssignments,
      plannerItems: [],
      origin: ORIGIN,
      settings: {
        progressTimeframe: 'semester',
        progressHideIdleCourses: false,
        disabledProgressCourses: [`${ORIGIN}|102`],
      },
      now: wed,
    });
    expect(semester).toEqual([
      { courseId: '101', courseLabel: 'CS 101', courseName: 'Intro CS', completed: 1, total: 4, percent: 25 },
    ]);
  });
});
