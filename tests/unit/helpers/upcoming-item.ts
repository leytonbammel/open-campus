import type { UpcomingItem } from '../../../src/lib/canvas/types';

export function makeUpcomingItem(overrides: Partial<UpcomingItem> = {}): UpcomingItem {
  return {
    id: '1',
    plannableType: 'assignment',
    courseId: '1',
    assignmentId: null,
    overrideId: null,
    markedComplete: false,
    title: 'Assignment',
    dueAt: new Date(2026, 11, 5, 12, 0).toISOString(),
    startAt: null,
    endAt: null,
    allDay: false,
    location: null,
    isGraded: true,
    completed: false,
    url: 'https://canvas.example.edu/courses/1/assignments/1',
    done: false,
    missing: false,
    ...overrides,
  };
}
