import { describe, expect, test } from 'vitest';
import type { CourseAssignment } from '../../../src/lib/canvas/types';
import { buildCompletedModel, formatCompletedScore } from '../../../src/lib/todo/completed';
import { makeUpcomingItem } from '../helpers/upcoming-item';

function makeAssignment(overrides: Partial<CourseAssignment> = {}): CourseAssignment {
  const id = overrides.id ?? '1';
  return {
    id,
    plannableType: 'assignment',
    plannableId: overrides.plannableId ?? id,
    courseId: '101',
    assignmentGroupId: '10',
    title: 'HW 1',
    dueAt: '2026-12-05T23:59:00Z',
    url: `https://school.instructure.com/courses/101/assignments/${id}`,
    pointsPossible: 20,
    gradingType: 'points',
    omitFromFinalGrade: false,
    submission: null,
    ...overrides,
  };
}

describe('buildCompletedModel', () => {
  const now = new Date('2026-12-06T12:00:00-06:00');

  test('separates graded and ungraded items and sorts recency descending by default', () => {
    const courseAssignments = new Map<string, CourseAssignment[]>([
      [
        '101',
        [
          makeAssignment({
            id: 'g-old',
            title: 'Graded Older',
            submission: {
              submitted: true,
              graded: true,
              excused: false,
              missing: false,
              score: 18,
              grade: '18',
              submittedAt: '2026-12-01T10:00:00Z',
              gradedAt: '2026-12-02T10:00:00Z',
            },
          }),
          makeAssignment({
            id: 'g-new',
            title: 'Graded Newer',
            submission: {
              submitted: true,
              graded: true,
              excused: false,
              missing: false,
              score: 20,
              grade: '20',
              submittedAt: '2026-12-04T10:00:00Z',
              gradedAt: '2026-12-05T15:00:00Z',
            },
          }),
          makeAssignment({
            id: 'u-sub',
            title: 'Submitted Awaiting Grade',
            submission: {
              submitted: true,
              graded: false,
              excused: false,
              missing: false,
              score: null,
              grade: null,
              submittedAt: '2026-12-06T09:00:00Z',
              gradedAt: null,
            },
          }),
          makeAssignment({
            id: 'u-checked',
            title: 'Checked Off Live',
            submission: {
              submitted: false,
              graded: false,
              excused: false,
              missing: false,
              score: null,
              grade: null,
              submittedAt: null,
              gradedAt: null,
            },
          }),
          makeAssignment({
            id: 'too-old',
            title: 'Old Graded',
            submission: {
              submitted: true,
              graded: true,
              excused: false,
              missing: false,
              score: 15,
              grade: '15',
              submittedAt: '2026-10-01T10:00:00Z',
              gradedAt: '2026-10-02T10:00:00Z',
            },
          }),
        ],
      ],
    ]);

    const checked = new Map<string, boolean>([['assignment:u-checked', true]]);

    const model = buildCompletedModel({
      courseAssignments,
      plannerItems: [],
      checked,
      settings: { completedDays: 14, completedSortDirection: 'desc' },
      now,
    });

    expect(model.graded.map((i) => i.title)).toEqual(['Graded Newer', 'Graded Older']);
    expect(model.ungraded.map((i) => i.title)).toEqual([
      'Checked Off Live',
      'Submitted Awaiting Grade',
    ]);
    expect(model.combined.map((i) => i.title)).toEqual([
      'Checked Off Live',
      'Submitted Awaiting Grade',
      'Graded Newer',
      'Graded Older',
    ]);
  });

  test('supports ascending sort order and merges completed planner-only items', () => {
    const plannerItems = [
      makeUpcomingItem({
        id: '900',
        assignmentId: '900',
        title: 'Planner Checked Quiz',
        dueAt: '2026-12-04T12:00:00Z',
        markedComplete: true,
        completed: true,
      }),
    ];

    const courseAssignments = new Map<string, CourseAssignment[]>([
      [
        '101',
        [
          makeAssignment({
            id: 'g1',
            title: 'G1',
            submission: {
              submitted: true,
              graded: true,
              excused: false,
              missing: false,
              score: 10,
              grade: null,
              submittedAt: '2026-12-02T10:00:00Z',
              gradedAt: '2026-12-03T10:00:00Z',
            },
          }),
          makeAssignment({
            id: 'g2',
            title: 'G2',
            submission: {
              submitted: true,
              graded: true,
              excused: false,
              missing: false,
              score: 15,
              grade: null,
              submittedAt: '2026-12-04T10:00:00Z',
              gradedAt: '2026-12-05T10:00:00Z',
            },
          }),
        ],
      ],
    ]);

    const model = buildCompletedModel({
      courseAssignments,
      plannerItems,
      settings: { completedDays: 14, completedSortDirection: 'asc' },
      now,
    });

    expect(model.graded.map((i) => i.title)).toEqual(['G1', 'G2']);
    expect(model.ungraded.map((i) => i.title)).toEqual(['Planner Checked Quiz']);

    // Semester timeframe includes older completed items across the whole semester
    const semesterModel = buildCompletedModel({
      courseAssignments: new Map([
        [
          '101',
          [
            makeAssignment({
              id: 'oct',
              title: 'October Exam',
              submission: {
                submitted: true,
                graded: true,
                excused: false,
                missing: false,
                score: 90,
                grade: 'A-',
                submittedAt: '2026-10-01T10:00:00Z',
                gradedAt: '2026-10-02T10:00:00Z',
              },
            }),
          ],
        ],
      ]),
      plannerItems: [],
      settings: { progressTimeframe: 'semester', completedSortDirection: 'desc' },
      now,
    });
    expect(semesterModel.graded.map((i) => i.title)).toEqual(['October Exam']);
  });
});

describe('formatCompletedScore', () => {
  test('formats excused, numeric with percentage, points-only, and letter grades', () => {
    expect(formatCompletedScore({ score: 19, pointsPossible: 20, grade: '19', excused: false })).toBe(
      '19/20 · 95%',
    );
    expect(
      formatCompletedScore({ score: 18.5, pointsPossible: 20, grade: null, excused: false }),
    ).toBe('18.5/20 · 92.5%');
    expect(formatCompletedScore({ score: 5, pointsPossible: 0, grade: null, excused: false })).toBe(
      '5 pts',
    );
    expect(formatCompletedScore({ score: null, pointsPossible: 20, grade: 'A', excused: false })).toBe(
      'A',
    );
    expect(formatCompletedScore({ score: null, pointsPossible: 20, grade: null, excused: true })).toBe(
      'Excused',
    );
  });
});
