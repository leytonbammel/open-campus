import { describe, expect, test } from 'vitest';
import {
  addWeeksIso,
  computeSyncWindow,
  eventEndMs,
  eventStartMs,
  isSyncableItem,
  mapItemToEventBody,
} from '../../../src/lib/calendar/mapper';
import { ALL_DAY_REMINDER_MINUTES, DEFAULT_REMINDERS_MINUTES } from '../../../src/lib/calendar/config';
import type { ActiveCourse } from '../../../src/lib/canvas/types';
import { courseKey } from '../../../src/lib/storage/calendar-store';
import { makeUpcomingItem } from '../helpers/upcoming-item';

const ORIGIN = 'https://canvas.example.edu';
const USER_ID = '42';

describe('computeSyncWindow', () => {
  test('starts at local 00:00:00.000 today and spans N weeks', () => {
    const now = new Date(2026, 11, 5, 15, 42, 18, 999);
    const { start, end } = computeSyncWindow(now, 4);

    expect(start).toEqual(new Date(2026, 11, 5, 0, 0, 0, 0));
    expect(end).toEqual(new Date(2027, 0, 2, 0, 0, 0, 0));
  });

  test('keeps end at local 00:00:00.000 across DST transitions', () => {
    // 2026-03-08 is US DST spring-forward in America/Chicago
    const now = new Date(2026, 2, 1, 14, 30, 0, 0);
    const { start, end } = computeSyncWindow(now, 2);

    expect(start).toEqual(new Date(2026, 2, 1, 0, 0, 0, 0));
    expect(end).toEqual(new Date(2026, 2, 15, 0, 0, 0, 0));
  });
});

describe('addWeeksIso', () => {
  test('adds whole weeks to an ISO timestamp string', () => {
    expect(addWeeksIso('2026-12-05T06:00:00.000Z', 9)).toBe('2027-02-06T06:00:00.000Z');
    expect(addWeeksIso('2026-12-05T00:00:00-06:00', 1)).toBe('2026-12-12T06:00:00.000Z');
    expect(addWeeksIso('2026-12-05T06:00:00.000Z', 0)).toBe('2026-12-05T06:00:00.000Z');
  });
});

describe('isSyncableItem', () => {
  const activeCourseIds = new Set(['101', '102']);
  const disabledCourses: Record<string, true> = {
    [courseKey(ORIGIN, '103')]: true,
    [courseKey('https://other.instructure.com', '101')]: true,
  };

  test('skips existing fixture ungraded discussion (id 5005) and keeps graded discussion, assignments, quizzes, active course & personal calendar events; skips announcements, planner_note, undated, inactive/disabled courses', () => {
    const ungradedDiscussion = makeUpcomingItem({
      id: '5005',
      plannableType: 'discussion_topic',
      courseId: '102',
      title: 'Marked complete reading',
      dueAt: '2026-12-08T12:00:00Z',
      isGraded: false,
      completed: false,
      done: true,
    });
    const gradedDiscussion = makeUpcomingItem({
      id: '5010',
      plannableType: 'discussion_topic',
      courseId: '102',
      title: 'Graded discussion',
      dueAt: '2026-12-10T23:59:00Z',
      isGraded: true,
      completed: true,
      done: true,
    });
    const assignment = makeUpcomingItem({
      id: '5001',
      plannableType: 'assignment',
      courseId: '101',
      dueAt: '2026-12-05T23:59:00Z',
    });
    const quiz = makeUpcomingItem({
      id: '5003',
      plannableType: 'quiz',
      courseId: '101',
      dueAt: '2026-12-07T18:00:00Z',
    });
    const courseEvent = makeUpcomingItem({
      id: '6001',
      plannableType: 'calendar_event',
      courseId: '101',
      dueAt: '2026-12-09T16:00:00Z',
      startAt: '2026-12-09T16:00:00Z',
      endAt: '2026-12-09T17:00:00Z',
      isGraded: false,
      completed: false,
      done: true,
    });
    const personalEvent = makeUpcomingItem({
      id: '5007',
      plannableType: 'calendar_event',
      courseId: null,
      dueAt: '2026-12-09T16:00:00Z',
      startAt: '2026-12-09T16:00:00Z',
      endAt: '2026-12-09T17:00:00Z',
      isGraded: false,
      completed: false,
      done: true,
    });
    const announcement = makeUpcomingItem({
      id: '5006',
      plannableType: 'announcement',
      courseId: '101',
      dueAt: '2026-12-03T15:00:00Z',
      isGraded: false,
      done: true,
    });
    const plannerNote = makeUpcomingItem({
      id: '5011',
      plannableType: 'planner_note',
      courseId: null,
      dueAt: '2026-12-11T15:00:00Z',
      isGraded: false,
    });
    const undatedAssignment = makeUpcomingItem({
      id: '5008',
      plannableType: 'assignment',
      courseId: '101',
      dueAt: null,
    });
    const inactiveCourseAssignment = makeUpcomingItem({
      id: '7001',
      plannableType: 'assignment',
      courseId: '999',
      dueAt: '2026-12-06T23:59:00Z',
    });
    const disabledCourseAssignment = makeUpcomingItem({
      id: '7002',
      plannableType: 'assignment',
      courseId: '103',
      dueAt: '2026-12-06T23:59:00Z',
    });
    const allActive = new Set(['101', '102', '103']);

    expect(isSyncableItem(ungradedDiscussion, activeCourseIds, disabledCourses, ORIGIN)).toBe(false);
    expect(isSyncableItem(gradedDiscussion, activeCourseIds, disabledCourses, ORIGIN)).toBe(true);
    expect(isSyncableItem(assignment, activeCourseIds, disabledCourses, ORIGIN)).toBe(true);
    expect(isSyncableItem(quiz, activeCourseIds, disabledCourses, ORIGIN)).toBe(true);
    expect(isSyncableItem(courseEvent, activeCourseIds, disabledCourses, ORIGIN)).toBe(true);
    expect(isSyncableItem(personalEvent, activeCourseIds, disabledCourses, ORIGIN)).toBe(true);

    expect(isSyncableItem(announcement, activeCourseIds, disabledCourses, ORIGIN)).toBe(false);
    expect(isSyncableItem(plannerNote, activeCourseIds, disabledCourses, ORIGIN)).toBe(false);
    expect(isSyncableItem(undatedAssignment, activeCourseIds, disabledCourses, ORIGIN)).toBe(false);
    expect(isSyncableItem(inactiveCourseAssignment, activeCourseIds, disabledCourses, ORIGIN)).toBe(false);
    expect(isSyncableItem(disabledCourseAssignment, allActive, disabledCourses, ORIGIN)).toBe(false);
  });
});

describe('mapItemToEventBody', () => {
  const courseWithCode: ActiveCourse = {
    courseId: '101',
    courseCode: 'CS 101',
    name: 'Introduction to Computer Science',
  };
  const courseNameOnly: ActiveCourse = {
    courseId: '102',
    courseCode: '',
    name: 'Linear Algebra',
  };

  test('maps timed assignment starting at dueAt (+30 min end) with courseCode (falling back to name), Canvas link, source, private props and [10080, 1440, 360, 60] popup reminders', () => {
    const item = makeUpcomingItem({
      id: '5001',
      plannableType: 'assignment',
      courseId: '101',
      title: 'Problem Set 4',
      dueAt: '2026-12-05T23:59:00Z',
      url: 'https://canvas.example.edu/courses/101/assignments/5001',
      completed: false,
      done: false,
    });

    const body = mapItemToEventBody({
      item,
      course: courseWithCode,
      origin: ORIGIN,
      userId: USER_ID,
      remindersMinutes: DEFAULT_REMINDERS_MINUTES,
    });

    expect(body).toEqual({
      summary: 'CS 101: Problem Set 4',
      description: 'Open in Canvas: https://canvas.example.edu/courses/101/assignments/5001',
      start: { dateTime: '2026-12-05T23:59:00.000Z' },
      end: { dateTime: '2026-12-06T00:29:00.000Z' },
      reminders: {
        useDefault: false,
        overrides: [
          { method: 'popup', minutes: 10080 },
          { method: 'popup', minutes: 1440 },
          { method: 'popup', minutes: 360 },
          { method: 'popup', minutes: 60 },
        ],
      },
      source: {
        title: 'Canvas',
        url: 'https://canvas.example.edu/courses/101/assignments/5001',
      },
      extendedProperties: {
        private: {
          ocOrigin: ORIGIN,
          ocUserId: USER_ID,
          ocItemType: 'assignment',
          ocItemId: '5001',
        },
      },
    });

    // Falls back to course.name when courseCode is empty, and omits source when url === '#'
    const fallbackBody = mapItemToEventBody({
      item: makeUpcomingItem({
        id: '5002',
        courseId: '102',
        title: 'Proof Homework',
        dueAt: '2026-12-06T18:00:00Z',
        url: '#',
      }),
      course: courseNameOnly,
      origin: ORIGIN,
      userId: USER_ID,
      remindersMinutes: DEFAULT_REMINDERS_MINUTES,
    });
    expect(fallbackBody.summary).toBe('Linear Algebra: Proof Homework');
    expect(fallbackBody.description).toBe('');
    expect('source' in fallbackBody).toBe(false);
  });

  test('calendar_event keeps its reminders and has no "✓ " prefix even though UpcomingItem.done is true; personal event has no course prefix', () => {
    const item = makeUpcomingItem({
      id: '5007',
      plannableType: 'calendar_event',
      courseId: null,
      title: 'Office hours',
      dueAt: '2026-12-09T16:00:00Z',
      startAt: '2026-12-09T16:00:00Z',
      endAt: '2026-12-09T17:00:00Z',
      allDay: false,
      location: 'Science Hall 204',
      isGraded: false,
      completed: false,
      done: true,
      url: 'https://canvas.example.edu/calendar?event_id=5007',
    });

    const body = mapItemToEventBody({
      item,
      course: null,
      origin: ORIGIN,
      userId: USER_ID,
      remindersMinutes: DEFAULT_REMINDERS_MINUTES,
    });

    expect(body.summary).toBe('Office hours');
    expect(body.summary.startsWith('✓ ')).toBe(false);
    expect(body.location).toBe('Science Hall 204');
    expect(body.start).toEqual({ dateTime: '2026-12-09T16:00:00.000Z' });
    expect(body.end).toEqual({ dateTime: '2026-12-09T17:00:00.000Z' });
    expect(body.reminders).toEqual({
      useDefault: false,
      overrides: [10080, 1440, 360, 60].map((minutes) => ({ method: 'popup', minutes })),
    });
  });

  test('maps all-day calendar_event to YYYY-MM-DD start, exclusive next-day end, and single 900-min (9:00 day-before) reminder', () => {
    const singleDay = makeUpcomingItem({
      id: '6100',
      plannableType: 'calendar_event',
      courseId: '101',
      title: 'Reading Day',
      dueAt: '2026-12-10T00:00:00Z',
      startAt: '2026-12-10',
      endAt: '2026-12-10',
      allDay: true,
      isGraded: false,
      completed: false,
      done: true,
      url: 'https://canvas.example.edu/calendar?event_id=6100',
    });

    const body = mapItemToEventBody({
      item: singleDay,
      course: courseWithCode,
      origin: ORIGIN,
      userId: USER_ID,
      remindersMinutes: DEFAULT_REMINDERS_MINUTES,
    });

    expect(body.summary).toBe('CS 101: Reading Day');
    expect(body.start).toEqual({ date: '2026-12-10' });
    expect(body.end).toEqual({ date: '2026-12-11' });
    expect(body.reminders).toEqual({
      useDefault: false,
      overrides: [{ method: 'popup', minutes: ALL_DAY_REMINDER_MINUTES }],
    });

    // Multi-day all-day event uses day after endAt as exclusive end (local midnight in America/Chicago)
    const multiDay = makeUpcomingItem({
      id: '6101',
      plannableType: 'calendar_event',
      courseId: null,
      title: 'Finals Week',
      dueAt: '2026-12-10T06:00:00Z',
      startAt: '2026-12-10T06:00:00Z',
      endAt: '2026-12-12T06:00:00Z',
      allDay: true,
      isGraded: false,
      completed: false,
      done: true,
    });
    const multiBody = mapItemToEventBody({
      item: multiDay,
      course: null,
      origin: ORIGIN,
      userId: USER_ID,
      remindersMinutes: DEFAULT_REMINDERS_MINUTES,
    });
    expect(multiBody.start).toEqual({ date: '2026-12-10' });
    expect(multiBody.end).toEqual({ date: '2026-12-13' });
  });

  test('resolves all-day T-form timestamps using local calendar day both east and west of UTC while preserving bare YYYY-MM-DD', () => {
    const prevTz = process.env.TZ;
    try {
      // West of UTC (UTC-6): Dec 10 local midnight is 2026-12-10T06:00:00Z
      process.env.TZ = 'America/Chicago';
      const westBody = mapItemToEventBody({
        item: makeUpcomingItem({
          id: '6201',
          plannableType: 'calendar_event',
          courseId: null,
          title: 'West All-Day',
          dueAt: '2026-12-10T06:00:00Z',
          startAt: '2026-12-10T06:00:00Z',
          endAt: null,
          allDay: true,
        }),
        course: null,
        origin: ORIGIN,
        userId: USER_ID,
        remindersMinutes: DEFAULT_REMINDERS_MINUTES,
      });
      expect(westBody.start).toEqual({ date: '2026-12-10' });
      expect(westBody.end).toEqual({ date: '2026-12-11' });

      const westBare = mapItemToEventBody({
        item: makeUpcomingItem({
          id: '6202',
          plannableType: 'calendar_event',
          courseId: null,
          title: 'West Bare Date',
          dueAt: '2026-12-10',
          startAt: '2026-12-10',
          endAt: null,
          allDay: true,
        }),
        course: null,
        origin: ORIGIN,
        userId: USER_ID,
        remindersMinutes: DEFAULT_REMINDERS_MINUTES,
      });
      expect(westBare.start).toEqual({ date: '2026-12-10' });
      expect(westBare.end).toEqual({ date: '2026-12-11' });

      // East of UTC (UTC+9): Dec 10 local midnight is 2026-12-09T15:00:00Z
      process.env.TZ = 'Asia/Tokyo';
      const eastBody = mapItemToEventBody({
        item: makeUpcomingItem({
          id: '6203',
          plannableType: 'calendar_event',
          courseId: null,
          title: 'East All-Day',
          dueAt: '2026-12-09T15:00:00Z',
          startAt: '2026-12-09T15:00:00Z',
          endAt: '2026-12-11T15:00:00Z',
          allDay: true,
        }),
        course: null,
        origin: ORIGIN,
        userId: USER_ID,
        remindersMinutes: DEFAULT_REMINDERS_MINUTES,
      });
      expect(eastBody.start).toEqual({ date: '2026-12-10' });
      expect(eastBody.end).toEqual({ date: '2026-12-13' });

      const eastBare = mapItemToEventBody({
        item: makeUpcomingItem({
          id: '6204',
          plannableType: 'calendar_event',
          courseId: null,
          title: 'East Bare Date',
          dueAt: '2026-12-10',
          startAt: '2026-12-10',
          endAt: null,
          allDay: true,
        }),
        course: null,
        origin: ORIGIN,
        userId: USER_ID,
        remindersMinutes: DEFAULT_REMINDERS_MINUTES,
      });
      expect(eastBare.start).toEqual({ date: '2026-12-10' });
      expect(eastBare.end).toEqual({ date: '2026-12-11' });
    } finally {
      if (prevTz === undefined) delete process.env.TZ;
      else process.env.TZ = prevTz;
    }
  });

  test('maps completed coursework (completed: true) with "✓ " prefix and empty reminders, and restores both when completed: false', () => {
    const completedItem = makeUpcomingItem({
      id: '5002',
      plannableType: 'assignment',
      courseId: '101',
      title: 'Submitted essay',
      dueAt: '2026-12-06T23:59:00Z',
      completed: true,
      done: true,
    });

    const completedBody = mapItemToEventBody({
      item: completedItem,
      course: courseWithCode,
      origin: ORIGIN,
      userId: USER_ID,
      remindersMinutes: DEFAULT_REMINDERS_MINUTES,
    });

    expect(completedBody.summary).toBe('✓ CS 101: Submitted essay');
    expect(completedBody.reminders).toEqual({ useDefault: false, overrides: [] });

    // Even if done is true, completed: false restores prefix-less title and reminders
    const reopenedBody = mapItemToEventBody({
      item: { ...completedItem, completed: false, done: true },
      course: courseWithCode,
      origin: ORIGIN,
      userId: USER_ID,
      remindersMinutes: DEFAULT_REMINDERS_MINUTES,
    });

    expect(reopenedBody.summary).toBe('CS 101: Submitted essay');
    expect(reopenedBody.reminders).toEqual({
      useDefault: false,
      overrides: DEFAULT_REMINDERS_MINUTES.map((minutes) => ({ method: 'popup', minutes })),
    });
  });
});

describe('eventStartMs and eventEndMs', () => {
  test('parses UTC and calendar-local offset dateTime to the same instant', () => {
    const utcMs = Date.parse('2026-12-06T21:00:00.000Z');
    expect(eventStartMs({ dateTime: '2026-12-06T15:00:00-06:00' })).toBe(utcMs);
    expect(eventStartMs({ dateTime: '2026-12-06T21:00:00.000Z' })).toBe(utcMs);
    expect(eventEndMs({ dateTime: '2026-12-06T15:30:00-06:00' })).toBe(utcMs + 30 * 60 * 1000);
  });

  test('parses date-only values to local midnight', () => {
    expect(eventStartMs({ date: '2026-12-10' })).toBe(new Date(2026, 11, 10, 0, 0, 0, 0).getTime());
    expect(eventEndMs({ date: '2026-12-11' })).toBe(new Date(2026, 11, 11, 0, 0, 0, 0).getTime());
  });

  test('returns NaN when both dateTime and date are missing or invalid', () => {
    expect(eventStartMs(undefined)).toBeNaN();
    expect(eventEndMs(undefined)).toBeNaN();
    expect(eventStartMs({})).toBeNaN();
    expect(eventEndMs({})).toBeNaN();
    expect(eventStartMs({ dateTime: 'not-a-date' })).toBeNaN();
    expect(eventEndMs({ date: '2026-02-31' })).toBeNaN();
  });
});
