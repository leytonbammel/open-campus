export type PageType =
  | 'dashboard'
  | 'course-home'
  | 'modules'
  | 'assignments'
  | 'assignment'
  | 'grades'
  | 'calendar'
  | 'inbox'
  | 'discussions'
  | 'announcements'
  | 'files'
  | 'syllabus'
  | 'other';

const LOCKDOWN_UA_RE = /LockDown|Respondus/i;
const QUIZ_TAKE_PATH_RE = /^\/courses\/[^/]+\/quizzes\/[^/]+\/take(?:\/|$)/;
const GRADES_COURSE_PATH_RE = /^\/courses\/([^/]+)\/grades\/?$/;

// Ordered so `/assignments/syllabus` matches before generic `/assignments/:id`.
const PAGE_PATTERNS: ReadonlyArray<readonly [RegExp, PageType]> = [
  [/^\/$/, 'dashboard'],
  [/^\/calendar\/?$/, 'calendar'],
  [/^\/conversations\/?$/, 'inbox'],
  [/^\/courses\/[^/]+\/?$/, 'course-home'],
  [/^\/courses\/[^/]+\/modules\/?$/, 'modules'],
  [/^\/courses\/[^/]+\/assignments\/?$/, 'assignments'],
  [/^\/courses\/[^/]+\/assignments\/syllabus\/?$/, 'syllabus'],
  [/^\/courses\/[^/]+\/assignments\/[^/]+\/?$/, 'assignment'],
  [/^\/courses\/[^/]+\/grades\/?$/, 'grades'],
  [/^\/courses\/[^/]+\/discussion_topics\/?$/, 'discussions'],
  [/^\/courses\/[^/]+\/announcements\/?$/, 'announcements'],
  [/^\/courses\/[^/]+\/files\/?$/, 'files'],
];

/** Returns true when the document contains the Canvas LMS application root. */
export function isCanvasDocument(doc: Document): boolean {
  return doc.querySelector('#application.ic-app') !== null;
}

/** Returns true for active quiz-taking URLs that must never be modified. */
export function isQuizTakingUrl(url: URL): boolean {
  return QUIZ_TAKE_PATH_RE.test(url.pathname);
}

/** Returns true when running inside LockDown Browser or Respondus. */
export function isLockdownBrowser(userAgent: string): boolean {
  return LOCKDOWN_UA_RE.test(userAgent);
}

/** Classifies a Canvas URL into a coarse page type for page-specific styling. */
export function classifyPage(url: URL): PageType {
  for (const [pattern, pageType] of PAGE_PATTERNS) {
    if (pattern.test(url.pathname)) {
      return pageType;
    }
  }
  return 'other';
}

/** Extracts the course ID from a course Grades URL (`/courses/:courseId/grades`), or null. */
export function extractGradesCourseId(url: URL): string | null {
  const match = GRADES_COURSE_PATH_RE.exec(url.pathname);
  if (!match?.[1]) return null;
  try {
    const decoded = decodeURIComponent(match[1]).trim();
    return decoded.length > 0 ? decoded : null;
  } catch {
    return null;
  }
}
