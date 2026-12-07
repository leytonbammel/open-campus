import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { GRADES_FONT_LINK_ID } from '../../../src/content/font-loader';
import { startGradeCalculator } from '../../../src/content/grades/start-grades';
import * as endpoints from '../../../src/lib/canvas/endpoints';
import { updateGradeCalculatorSettings } from '../../../src/lib/storage/grade-calculator-settings';

async function flushFrame(): Promise<void> {
  await new Promise<void>((r) => setTimeout(r, 0));
  await new Promise<void>((r) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => r());
    } else {
      setTimeout(r, 0);
    }
  });
  await new Promise<void>((r) => setTimeout(r, 0));
}

let stops: Array<() => void> = [];

beforeEach(() => {
  fakeBrowser.reset();
  document.body.innerHTML = '';
  stops = [];
  vi.restoreAllMocks();
});

afterEach(() => {
  for (const stop of stops) stop();
  stops = [];
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('startGradeCalculator', () => {
  test('mounts on /courses/:id/grades by default, fetches grading data, and unmounts when disabled', async () => {
    document.body.innerHTML = `
      <div id="right-side">
        <div id="student-grades-right-content">
          <div class="final_grade">Total: 88%</div>
        </div>
      </div>
    `;

    const fetchSpy = vi.spyOn(endpoints, 'getCourseGradingData').mockResolvedValue({
      courseId: '42',
      courseName: 'Algorithms',
      courseCode: 'CS 301',
      applyAssignmentGroupWeights: false,
      hideFinalGrades: false,
      currentScore: 88,
      currentGrade: 'B+',
      gradingScheme: [],
      groups: [
        {
          id: 'g1',
          name: 'All',
          groupWeight: 0,
          rules: { dropLowest: 0, dropHighest: 0, neverDropIds: [] },
          assignments: [
            {
              id: 'a1',
              plannableType: 'assignment',
              plannableId: 'a1',
              courseId: '42',
              assignmentGroupId: 'g1',
              title: 'Midterm',
              dueAt: '2026-12-01T23:59:00Z',
              url: 'https://school.instructure.com/courses/42/assignments/a1',
              pointsPossible: 100,
              gradingType: 'points',
              omitFromFinalGrade: false,
              submission: {
                submitted: true,
                graded: true,
                excused: false,
                missing: false,
                score: 88,
                grade: '88',
                submittedAt: '2026-12-01T20:00:00Z',
                gradedAt: '2026-12-02T10:00:00Z',
              },
            },
            {
              id: 'a2',
              plannableType: 'assignment',
              plannableId: 'a2',
              courseId: '42',
              assignmentGroupId: 'g1',
              title: 'Final Exam',
              dueAt: '2026-12-15T23:59:00Z',
              url: 'https://school.instructure.com/courses/42/assignments/a2',
              pointsPossible: 100,
              gradingType: 'points',
              omitFromFinalGrade: false,
              submission: null,
            },
          ],
        },
      ],
    });

    stops.push(startGradeCalculator(document, new URL('https://school.instructure.com/courses/42/grades')));
    await flushFrame();

    expect(fetchSpy).toHaveBeenCalledWith('42', undefined);
    const host = document.querySelector('oc-grade-calculator')!;
    expect(host).not.toBeNull();
    expect(host.shadowRoot!.textContent).toContain('Final Exam');
    expect(host.shadowRoot!.textContent).toContain('92%'); // (88 + 92)/200 = 90%

    await updateGradeCalculatorSettings({ enabled: false });
    await flushFrame();
    expect(document.querySelector('oc-grade-calculator')).toBeNull();
    expect(document.getElementById(GRADES_FONT_LINK_ID)).toBeNull();
  });

  test('does nothing on non-grades URLs', async () => {
    const fetchSpy = vi.spyOn(endpoints, 'getCourseGradingData');
    stops.push(startGradeCalculator(document, new URL('https://school.instructure.com/courses/42')));
    await flushFrame();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(document.querySelector('oc-grade-calculator')).toBeNull();
  });
});
