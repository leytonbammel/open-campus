export interface DashboardCard {
  courseId: string;
  shortName: string;
  courseCode: string;
  href: string;
  image: string | null;
}

export interface CourseScore {
  courseId: string;
  score: number | null;
  grade: string | null;
}

export type PlannableType =
  | 'assignment'
  | 'quiz'
  | 'discussion_topic'
  | 'calendar_event'
  | 'announcement'
  | 'planner_note'
  | 'other';

export interface UpcomingItem {
  id: string;
  plannableType: PlannableType;
  courseId: string | null;
  assignmentId: string | null;
  overrideId: string | null;
  markedComplete: boolean;
  title: string;
  dueAt: string | null;
  startAt: string | null;
  endAt: string | null;
  allDay: boolean;
  location: string | null;
  isGraded: boolean;
  /** Raw submission/override completion for assignment, quiz & graded discussion only; always false for calendar_event. */
  completed: boolean;
  url: string;
  /** Unchanged Project 1 semantics (true for calendar_event & announcement so dashboard cards hide them). */
  done: boolean;
  missing: boolean;
}

export interface ActiveCourse {
  courseId: string;
  name: string;
  courseCode: string;
}

export interface CourseAnnouncement {
  id: string;
  courseId: string;
  title: string;
  postedAt: string;
  url: string;
  snippet: string;
  unread: boolean;
  authorName: string | null;
}

export type GradingType =
  | 'points'
  | 'percent'
  | 'letter_grade'
  | 'gpa_scale'
  | 'pass_fail'
  | 'not_graded';

export interface CourseAssignmentSubmission {
  submitted: boolean;
  graded: boolean;
  excused: boolean;
  missing: boolean;
  score: number | null;
  grade: string | null;
  submittedAt: string | null;
  gradedAt: string | null;
}

export interface CourseAssignment {
  id: string;
  plannableType: 'assignment' | 'quiz' | 'discussion_topic';
  plannableId: string;
  courseId: string;
  assignmentGroupId: string | null;
  title: string;
  dueAt: string | null;
  url: string;
  pointsPossible: number | null;
  gradingType: GradingType;
  omitFromFinalGrade: boolean;
  submission: CourseAssignmentSubmission | null;
}

export interface AssignmentGroupRules {
  dropLowest: number;
  dropHighest: number;
  neverDropIds: string[];
}

export interface CourseAssignmentGroup {
  id: string;
  name: string;
  groupWeight: number;
  rules: AssignmentGroupRules;
  assignments: CourseAssignment[];
}

export interface GradingSchemeEntry {
  name: string;
  /** Minimum percentage (0..100) required for this grade label. */
  value: number;
}

export interface CourseGradingData {
  courseId: string;
  courseName: string;
  courseCode: string;
  applyAssignmentGroupWeights: boolean;
  hideFinalGrades: boolean;
  currentScore: number | null;
  currentGrade: string | null;
  gradingScheme: GradingSchemeEntry[];
  groups: CourseAssignmentGroup[];
}
