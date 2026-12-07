import { afterEach, describe, expect, test, vi } from 'vitest';
import { renderGradeCalculatorPanel } from '../../../src/content/grades/grade-panel';
import type { CourseGradingData } from '../../../src/lib/canvas/types';
import { DEFAULT_GRADE_CALCULATOR_SETTINGS } from '../../../src/lib/storage/grade-calculator-settings';
import { t } from '../../../src/lib/strings';

const NOW = new Date('2026-12-06T12:00:00-06:00');

function makeGradingData(overrides: Partial<CourseGradingData> = {}): CourseGradingData {
  return {
    courseId: '101',
    courseName: 'Intro CS',
    courseCode: 'CS 101',
    applyAssignmentGroupWeights: true,
    hideFinalGrades: false,
    currentScore: 95,
    currentGrade: 'A',
    gradingScheme: [
      { name: 'A', value: 93 },
      { name: 'A-', value: 90 },
      { name: 'B+', value: 87 },
    ],
    groups: [
      {
        id: 'hw',
        name: 'Homework',
        groupWeight: 40,
        rules: { dropLowest: 0, dropHighest: 0, neverDropIds: [] },
        assignments: [
          {
            id: 'hw1',
            plannableType: 'assignment',
            plannableId: 'hw1',
            courseId: '101',
            assignmentGroupId: 'hw',
            title: 'HW 1',
            dueAt: '2026-12-01T23:59:00Z',
            url: 'https://school.instructure.com/courses/101/assignments/hw1',
            pointsPossible: 100,
            gradingType: 'points',
            omitFromFinalGrade: false,
            submission: {
              submitted: true,
              graded: true,
              excused: false,
              missing: false,
              score: 95,
              grade: '95',
              submittedAt: '2026-12-01T20:00:00Z',
              gradedAt: '2026-12-02T10:00:00Z',
            },
          },
          {
            id: 'hw2',
            plannableType: 'assignment',
            plannableId: 'hw2',
            courseId: '101',
            assignmentGroupId: 'hw',
            title: 'HW 2',
            dueAt: '2026-12-08T23:59:00Z',
            url: 'https://school.instructure.com/courses/101/assignments/hw2',
            pointsPossible: 50,
            gradingType: 'points',
            omitFromFinalGrade: false,
            submission: null,
          },
        ],
      },
      {
        id: 'exams',
        name: 'Exams',
        groupWeight: 60,
        rules: { dropLowest: 0, dropHighest: 0, neverDropIds: [] },
        assignments: [
          {
            id: 'final',
            plannableType: 'assignment',
            plannableId: 'final',
            courseId: '101',
            assignmentGroupId: 'exams',
            title: 'Final Exam',
            dueAt: '2026-12-15T23:59:00Z',
            url: 'https://school.instructure.com/courses/101/assignments/final',
            pointsPossible: 100,
            gradingType: 'points',
            omitFromFinalGrade: false,
            submission: null,
          },
        ],
      },
    ],
    ...overrides,
  };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('renderGradeCalculatorPanel', () => {
  test('renders presets, weighted breakdown, required scores, and fires target/pin callbacks', () => {
    const host = document.createElement('oc-grade-calculator');
    document.body.appendChild(host);

    const onTargetChange = vi.fn();
    const onPinScore = vi.fn();
    const onClearPins = vi.fn();
    const onRefresh = vi.fn();

    renderGradeCalculatorPanel(
      host,
      {
        status: 'ready',
        data: makeGradingData(),
        targetPercent: 90,
        pinnedScores: new Map([['hw2', 45]]),
      },
      { onTargetChange, onPinScore, onClearPins, onRefresh },
      DEFAULT_GRADE_CALCULATOR_SETTINGS,
      NOW,
    );

    const shadow = host.shadowRoot!;
    expect(shadow.textContent).toContain(t.grades.heading);
    expect(shadow.textContent).toContain('Homework (40%)');
    expect(shadow.textContent).toContain('Exams (60%)');
    expect(shadow.textContent).toContain('Pinned: 45/50 (90%)');
    expect(shadow.textContent).toContain('Final Exam');

    // Preset click triggers onTargetChange
    const presetBtn = Array.from(shadow.querySelectorAll<HTMLButtonElement>('.preset-btn')).find(
      (b) => b.textContent?.includes('A 93%'),
    )!;
    presetBtn.click();
    expect(onTargetChange).toHaveBeenCalledWith(93);

    // Clear pinned button triggers onClearPins
    const clearAllBtn = Array.from(shadow.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent === t.grades.clearAllPins,
    )!;
    clearAllBtn.click();
    expect(onClearPins).toHaveBeenCalledTimes(1);

    // Pin input change triggers onPinScore
    const pinInputs = shadow.querySelectorAll<HTMLInputElement>('.pin-input');
    const finalInput = pinInputs[1]!;
    finalInput.value = '88';
    finalInput.dispatchEvent(new Event('change'));
    expect(onPinScore).toHaveBeenCalledWith('final', 88);
  });

  test('shows hidden grades notice when hideFinalGrades is true and supports error retry', () => {
    const host = document.createElement('oc-grade-calculator');
    document.body.appendChild(host);
    const onRefresh = vi.fn();

    renderGradeCalculatorPanel(
      host,
      {
        status: 'ready',
        data: makeGradingData({ hideFinalGrades: true }),
        targetPercent: 90,
        pinnedScores: new Map(),
      },
      { onTargetChange: vi.fn(), onPinScore: vi.fn(), onClearPins: vi.fn(), onRefresh },
      DEFAULT_GRADE_CALCULATOR_SETTINGS,
      NOW,
    );
    expect(host.shadowRoot!.textContent).toContain(t.grades.hiddenGradesNotice);

    renderGradeCalculatorPanel(
      host,
      { status: 'error', data: null, targetPercent: 90, pinnedScores: new Map() },
      { onTargetChange: vi.fn(), onPinScore: vi.fn(), onClearPins: vi.fn(), onRefresh },
      DEFAULT_GRADE_CALCULATOR_SETTINGS,
      NOW,
    );
    const retryBtn = Array.from(host.shadowRoot!.querySelectorAll('button')).find(
      (b) => b.textContent === t.grades.retry,
    )!;
    retryBtn.click();
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });
});
