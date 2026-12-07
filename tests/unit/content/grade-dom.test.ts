import { afterEach, describe, expect, test } from 'vitest';
import {
  GRADE_CALC_HOST_TAG,
  ensureGradeCalculatorHost,
  removeGradeCalculatorHost,
} from '../../../src/content/grades/grade-dom';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('grade-dom', () => {
  test('mounts immediately after .final_grade inside #student-grades-right-content and deduplicates', () => {
    document.body.innerHTML = `
      <div id="right-side">
        <div id="student-grades-right-content">
          <div class="final_grade">Total: 90%</div>
          <div id="assignments-not-weighted"></div>
        </div>
      </div>
    `;

    const host = ensureGradeCalculatorHost(document);
    expect(host).not.toBeNull();
    expect(host?.tagName.toLowerCase()).toBe(GRADE_CALC_HOST_TAG);
    const rightContent = document.getElementById('student-grades-right-content')!;
    expect(rightContent.children[1]).toBe(host);

    // Calling again is idempotent
    expect(ensureGradeCalculatorHost(document)).toBe(host);
    expect(document.querySelectorAll(GRADE_CALC_HOST_TAG)).toHaveLength(1);

    removeGradeCalculatorHost(document);
    expect(document.querySelectorAll(GRADE_CALC_HOST_TAG)).toHaveLength(0);
  });

  test('falls back to #right-side and then before #grades_summary', () => {
    document.body.innerHTML = '<div id="grade-summary-content"><table id="grades_summary"></table></div>';
    const host = ensureGradeCalculatorHost(document);
    expect(host).not.toBeNull();
    expect(document.getElementById('grade-summary-content')!.firstElementChild).toBe(host);
  });

  test('returns null when no grades container is present', () => {
    document.body.innerHTML = '<div id="content">Other page</div>';
    expect(ensureGradeCalculatorHost(document)).toBeNull();
  });
});
