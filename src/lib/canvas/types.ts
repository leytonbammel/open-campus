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
