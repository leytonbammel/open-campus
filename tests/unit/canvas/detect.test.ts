import { describe, expect, test } from 'vitest';
import {
  classifyPage,
  extractGradesCourseId,
  isCanvasDocument,
  isLockdownBrowser,
  isQuizTakingUrl,
} from '../../../src/lib/canvas/detect';

describe('classifyPage', () => {
  test.each([
    ['/', 'dashboard'],
    ['/?login_success=1', 'dashboard'],
    ['/courses/12', 'course-home'],
    ['/courses/12/', 'course-home'],
    ['/courses/12/modules', 'modules'],
    ['/courses/12/modules/?module_item_id=4', 'modules'],
    ['/courses/12/assignments', 'assignments'],
    ['/courses/12/assignments/', 'assignments'],
    ['/courses/12/assignments/9', 'assignment'],
    ['/courses/12/assignments/9/?submitted=1', 'assignment'],
    ['/courses/12/grades', 'grades'],
    ['/courses/12/grades/', 'grades'],
    ['/calendar', 'calendar'],
    ['/calendar/?view=month', 'calendar'],
    ['/conversations', 'inbox'],
    ['/conversations/', 'inbox'],
    ['/courses/12/discussion_topics', 'discussions'],
    ['/courses/12/discussion_topics/', 'discussions'],
    ['/courses/12/announcements', 'announcements'],
    ['/courses/12/announcements/', 'announcements'],
    ['/courses/12/files', 'files'],
    ['/courses/12/files/?preview=1', 'files'],
    ['/courses/12/assignments/syllabus', 'syllabus'],
    ['/courses/12/assignments/syllabus/', 'syllabus'],
    ['/profile', 'other'],
  ] as const)('classifyPage(%s) = %s', (path, type) => {
    expect(classifyPage(new URL('https://x.instructure.com' + path))).toBe(type);
  });
});

describe('isQuizTakingUrl', () => {
  test('quiz take pages', () => {
    expect(isQuizTakingUrl(new URL('https://x.instructure.com/courses/1/quizzes/5/take'))).toBe(
      true,
    );
    expect(
      isQuizTakingUrl(new URL('https://x.instructure.com/courses/1/quizzes/5/take?user_id=3')),
    ).toBe(true);
    expect(isQuizTakingUrl(new URL('https://x.instructure.com/courses/1/quizzes/5/take/'))).toBe(
      true,
    );
    expect(isQuizTakingUrl(new URL('https://x.instructure.com/courses/1/quizzes/5'))).toBe(false);
  });
});

describe('isLockdownBrowser', () => {
  test('lockdown', () => {
    expect(isLockdownBrowser('Mozilla/5.0 ... LockDown Browser')).toBe(true);
    expect(isLockdownBrowser('Mozilla/5.0 ... Respondus')).toBe(true);
    expect(isLockdownBrowser('Mozilla/5.0 Chrome/125.0.0.0 Safari/537.36')).toBe(false);
  });
});

describe('isCanvasDocument', () => {
  test('canvas doc', () => {
    document.body.innerHTML = '<div id="application" class="ic-app"></div>';
    expect(isCanvasDocument(document)).toBe(true);
    document.body.innerHTML = '<div id="app"></div>';
    expect(isCanvasDocument(document)).toBe(false);
  });
});

describe('extractGradesCourseId', () => {
  test('extracts course ID only on course Grades URLs', () => {
    expect(extractGradesCourseId(new URL('https://x.instructure.com/courses/42/grades'))).toBe('42');
    expect(extractGradesCourseId(new URL('https://x.instructure.com/courses/42/grades/'))).toBe('42');
    expect(extractGradesCourseId(new URL('https://x.instructure.com/courses/42/grades?foo=1'))).toBe(
      '42',
    );
    expect(extractGradesCourseId(new URL('https://x.instructure.com/courses/42/assignments'))).toBeNull();
    expect(extractGradesCourseId(new URL('https://x.instructure.com/grades'))).toBeNull();
    expect(extractGradesCourseId(new URL('https://x.instructure.com/'))).toBeNull();
  });
});
