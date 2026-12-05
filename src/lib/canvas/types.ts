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

export interface UpcomingItem {
  courseId: string | null;
  title: string;
  dueAt: string | null;
  url: string;
  done: boolean;
  missing: boolean;
}
