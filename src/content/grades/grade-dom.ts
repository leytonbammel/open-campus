export const GRADE_CALC_HOST_TAG = 'oc-grade-calculator';

export function ensureGradeCalculatorHost(doc: Document): HTMLElement | null {
  const rightContent = doc.getElementById('student-grades-right-content');
  const rightSide = doc.getElementById('right-side');
  const summaryContent = doc.getElementById('grade-summary-content');
  const gradesSummary = doc.getElementById('grades_summary');

  const existingAll = Array.from(doc.querySelectorAll<HTMLElement>(GRADE_CALC_HOST_TAG));
  let host = existingAll[0] ?? null;
  for (let i = 1; i < existingAll.length; i++) {
    existingAll[i]!.remove();
  }

  if (rightContent) {
    if (!host) host = doc.createElement(GRADE_CALC_HOST_TAG);
    const finalGrade = rightContent.querySelector(':scope > .final_grade');
    if (finalGrade) {
      if (finalGrade.nextElementSibling !== host) {
        finalGrade.insertAdjacentElement('afterend', host);
      }
    } else if (rightContent.firstElementChild !== host) {
      rightContent.prepend(host);
    }
    return host;
  }

  if (rightSide) {
    if (!host) host = doc.createElement(GRADE_CALC_HOST_TAG);
    if (rightSide.firstElementChild !== host) {
      rightSide.prepend(host);
    }
    return host;
  }

  if (summaryContent && gradesSummary && gradesSummary.parentElement === summaryContent) {
    if (!host) host = doc.createElement(GRADE_CALC_HOST_TAG);
    if (gradesSummary.previousElementSibling !== host) {
      summaryContent.insertBefore(host, gradesSummary);
    }
    return host;
  }

  removeGradeCalculatorHost(doc);
  return null;
}

export function removeGradeCalculatorHost(doc: Document): void {
  for (const el of Array.from(doc.querySelectorAll(GRADE_CALC_HOST_TAG))) {
    el.remove();
  }
}
