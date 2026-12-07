import { describe, expect, test } from 'vitest';
import type { CourseAssignment, CourseAssignmentGroup } from '../../../src/lib/canvas/types';
import { calculateGradeTargets } from '../../../src/lib/grades/calculator';

function makeAssignment(overrides: Partial<CourseAssignment> = {}): CourseAssignment {
  return {
    id: 'a1',
    plannableType: 'assignment',
    plannableId: 'a1',
    courseId: '101',
    assignmentGroupId: 'g1',
    title: 'Assignment',
    dueAt: '2026-12-10T23:59:00Z',
    url: 'https://school.instructure.com/courses/101/assignments/a1',
    pointsPossible: 100,
    gradingType: 'points',
    omitFromFinalGrade: false,
    submission: null,
    ...overrides,
  };
}

function gradedSub(score: number) {
  return {
    submitted: true,
    graded: true,
    excused: false,
    missing: false,
    score,
    grade: String(score),
    submittedAt: '2026-12-01T12:00:00Z',
    gradedAt: '2026-12-02T12:00:00Z',
  };
}

describe('calculateGradeTargets', () => {
  test('solves unweighted course uniform average and per-assignment points', () => {
    const groups: CourseAssignmentGroup[] = [
      {
        id: 'g1',
        name: 'Assignments',
        groupWeight: 0,
        rules: { dropLowest: 0, dropHighest: 0, neverDropIds: [] },
        assignments: [
          makeAssignment({ id: '1', title: 'HW 1', pointsPossible: 100, submission: gradedSub(80) }),
          makeAssignment({ id: '2', title: 'HW 2', pointsPossible: 50 }),
          makeAssignment({ id: '3', title: 'Final', pointsPossible: 50 }),
        ],
      },
    ];

    // Total possible = 200; target 90% => 180 total => need 100 on remaining 100 => 100%
    const res = calculateGradeTargets({
      groups,
      applyGroupWeights: false,
      targetPercent: 90,
    });
    expect(res.status).toBe('achievable');
    expect(res.currentPercent).toBeCloseTo(80, 4);
    expect(res.requiredPercent).toBeCloseTo(100, 2);
    expect(res.ungradedItems[0]?.neededPoints).toBeCloseTo(50, 2);
    expect(res.ungradedItems[1]?.neededPoints).toBeCloseTo(50, 2);
  });

  test('solves weighted course with empty-group weight activation and pinned overrides', () => {
    const groups: CourseAssignmentGroup[] = [
      {
        id: 'hw',
        name: 'Homework',
        groupWeight: 40,
        rules: { dropLowest: 0, dropHighest: 0, neverDropIds: [] },
        assignments: [
          makeAssignment({ id: 'hw1', assignmentGroupId: 'hw', title: 'HW 1', pointsPossible: 100, submission: gradedSub(95) }),
          makeAssignment({ id: 'hw2', assignmentGroupId: 'hw', title: 'HW 2', pointsPossible: 100, dueAt: '2026-12-08T00:00:00Z' }),
        ],
      },
      {
        id: 'exams',
        name: 'Exams',
        groupWeight: 60,
        rules: { dropLowest: 0, dropHighest: 0, neverDropIds: [] },
        assignments: [
          // Currently empty (no graded exams), so currentPercent = 95% (Homework normalized)
          makeAssignment({ id: 'final', assignmentGroupId: 'exams', title: 'Final Exam', pointsPossible: 100, dueAt: '2026-12-15T00:00:00Z' }),
        ],
      },
    ];

    // Pin HW 2 = 85 -> Homework becomes (95+85)/200 = 90% (weight 40 -> 36 pts)
    // To reach 90% overall, Final Exam (weight 60) needs 90% => 90/100!
    const res = calculateGradeTargets({
      groups,
      applyGroupWeights: true,
      targetPercent: 90,
      pinnedScores: new Map([['hw2', 85]]),
    });

    expect(res.currentPercent).toBeCloseTo(95, 4);
    expect(res.status).toBe('achievable');
    expect(res.requiredPercent).toBeCloseTo(90, 2);
    expect(res.ungradedItems).toHaveLength(2);
    expect(res.ungradedItems[0]).toMatchObject({ id: 'hw2', pinnedScore: 85, neededPoints: null });
    expect(res.ungradedItems[1]?.id).toBe('final');
    expect(res.ungradedItems[1]?.neededPoints).toBeCloseTo(90, 2);
  });

  test('respects dropLowest and neverDropIds rules when solving', () => {
    const groups: CourseAssignmentGroup[] = [
      {
        id: 'q',
        name: 'Quizzes',
        groupWeight: 100,
        rules: { dropLowest: 1, dropHighest: 0, neverDropIds: ['q1'] },
        assignments: [
          // q1 is 60/100 but neverDrop; q2 is 50/100 (droppable!); q3 is 100/100; q4 ungraded 100 pts.
          // Dropping q2 leaves q1(60) + q3(100) + q4(x) over 300. For 80% (240/300), q4 needs 80!
          makeAssignment({ id: 'q1', pointsPossible: 100, submission: gradedSub(60) }),
          makeAssignment({ id: 'q2', pointsPossible: 100, submission: gradedSub(50) }),
          makeAssignment({ id: 'q3', pointsPossible: 100, submission: gradedSub(100) }),
          makeAssignment({ id: 'q4', pointsPossible: 100 }),
        ],
      },
    ];

    const res = calculateGradeTargets({
      groups,
      applyGroupWeights: true,
      targetPercent: 80,
    });
    expect(res.status).toBe('achievable');
    expect(res.requiredPercent).toBeCloseTo(80, 2);
  });

  test('detects already-secured, needs-extra-credit, unreachable (0% weight), and excused/omitted exclusions', () => {
    const secured = calculateGradeTargets({
      groups: [
        {
          id: 'g1',
          name: 'Work',
          groupWeight: 100,
          rules: { dropLowest: 0, dropHighest: 0, neverDropIds: [] },
          assignments: [
            makeAssignment({ id: '1', pointsPossible: 90, submission: gradedSub(90) }),
            makeAssignment({ id: '2', pointsPossible: 10 }),
            makeAssignment({
              id: 'omitted',
              pointsPossible: 500,
              omitFromFinalGrade: true,
              submission: gradedSub(0),
            }),
            makeAssignment({
              id: 'excused',
              pointsPossible: 500,
              submission: { ...gradedSub(0), excused: true },
            }),
          ],
        },
      ],
      applyGroupWeights: false,
      targetPercent: 85,
    });
    expect(secured.status).toBe('already-secured');
    expect(secured.requiredPercent).toBe(0);

    const extraCredit = calculateGradeTargets({
      groups: [
        {
          id: 'g1',
          name: 'Work',
          groupWeight: 100,
          rules: { dropLowest: 0, dropHighest: 0, neverDropIds: [] },
          assignments: [
            makeAssignment({ id: '1', pointsPossible: 100, submission: gradedSub(60) }),
            makeAssignment({ id: '2', pointsPossible: 100 }),
          ],
        },
      ],
      applyGroupWeights: false,
      targetPercent: 90,
    });
    expect(extraCredit.status).toBe('needs-extra-credit');
    expect(extraCredit.requiredPercent).toBeCloseTo(120, 2);

    const unreachable = calculateGradeTargets({
      groups: [
        {
          id: 'graded',
          name: 'Exams',
          groupWeight: 100,
          rules: { dropLowest: 0, dropHighest: 0, neverDropIds: [] },
          assignments: [makeAssignment({ id: '1', pointsPossible: 100, submission: gradedSub(75) })],
        },
        {
          id: 'zero',
          name: 'Practice',
          groupWeight: 0,
          rules: { dropLowest: 0, dropHighest: 0, neverDropIds: [] },
          assignments: [makeAssignment({ id: '2', pointsPossible: 100 })],
        },
      ],
      applyGroupWeights: true,
      targetPercent: 90,
    });
    expect(unreachable.status).toBe('unreachable');
  });
});
