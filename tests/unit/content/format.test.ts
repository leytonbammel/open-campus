import { describe, expect, test } from 'vitest';
import {
  formatCardCounts,
  formatDue,
  formatMissingDue,
  formatScore,
  pickCardTodoItems,
  pickItems,
} from '../../../src/content/cards/format';
import type { CourseScore, UpcomingItem } from '../../../src/lib/canvas/types';
import { DEFAULT_CARD_SETTINGS, type CardSettings } from '../../../src/lib/storage/settings';
import type { TodoItem, TodoModel } from '../../../src/lib/todo/model';
import { makeUpcomingItem } from '../helpers/upcoming-item';

const now = new Date(2026, 11, 3, 10, 0); // Thu Dec 3 2026 10:00 (America/Chicago)

describe('formatDue', () => {
  test.each([
    [new Date(2026, 11, 3, 10, 45), 'due in 45 min', false],
    [new Date(2026, 11, 3, 23, 59), 'due today 11:59 PM', false],
    [new Date(2026, 11, 4, 9, 0), 'due tomorrow 9:00 AM', false],
    [new Date(2026, 11, 8, 23, 59), 'due Tue 11:59 PM', false],
    [new Date(2026, 11, 14, 12, 0), 'due Dec 14', false],
    [new Date(2026, 11, 2, 23, 59), 'overdue · Dec 2', true],
  ])('formatDue %s', (d, text, overdue) => {
    expect(formatDue(d.toISOString(), now)).toEqual({ text, overdue });
  });

  test('uses weekday form for 6 days out and month+day for 7+ days out', () => {
    const sixDays = new Date(2026, 11, 9, 23, 59); // Wed Dec 9
    const sevenDays = new Date(2026, 11, 10, 23, 59); // Thu Dec 10
    expect(formatDue(sixDays.toISOString(), now)).toEqual({
      text: 'due Wed 11:59 PM',
      overdue: false,
    });
    expect(formatDue(sevenDays.toISOString(), now)).toEqual({
      text: 'due Dec 10',
      overdue: false,
    });
  });

  test('clamps sub-minute future due times to 1 min', () => {
    const thirtySeconds = new Date(now.getTime() + 30_000);
    expect(formatDue(thirtySeconds.toISOString(), now)).toEqual({
      text: 'due in 1 min',
      overdue: false,
    });
  });
});

describe('formatScore', () => {
  test.each<[CourseScore | undefined, string | null]>([
    [{ courseId: '1', score: 93.5, grade: 'A' }, '93.5%'],
    [{ courseId: '1', score: 90, grade: null }, '90%'],
    [{ courseId: '1', score: null, grade: 'P' }, 'P'],
    [{ courseId: '1', score: null, grade: null }, null],
    [undefined, null],
  ])('formatScore %o', (s, out) => {
    expect(formatScore(s)).toBe(out);
  });

  test('handles zero score and ignores NaN score', () => {
    expect(formatScore({ courseId: '1', score: 0, grade: 'F' })).toBe('0%');
    expect(formatScore({ courseId: '1', score: Number.NaN, grade: null })).toBeNull();
    expect(formatScore({ courseId: '1', score: Number.NaN, grade: 'B+' })).toBe('B+');
  });
});

describe('pickItems', () => {
  const item = (overrides: Partial<UpcomingItem>): UpcomingItem => makeUpcomingItem(overrides);

  test('filters by course, done, dueAt, pastDue, sorts ascending, and caps at assignmentCount', () => {
    const cs: CardSettings = {
      ...DEFAULT_CARD_SETTINGS,
      assignmentCount: 2,
      showPastDue: false,
    };

    const items: UpcomingItem[] = [
      item({ title: 'Other course', courseId: '2', dueAt: new Date(2026, 11, 3, 12, 0).toISOString() }),
      item({ title: 'Done item', done: true, dueAt: new Date(2026, 11, 3, 12, 0).toISOString() }),
      item({ title: 'No due date', dueAt: null }),
      item({ title: 'Past due', dueAt: new Date(2026, 11, 2, 23, 59).toISOString() }),
      item({ title: 'Third future', dueAt: new Date(2026, 11, 7, 12, 0).toISOString() }),
      item({ title: 'First future', dueAt: new Date(2026, 11, 4, 12, 0).toISOString() }),
      item({ title: 'Second future', dueAt: new Date(2026, 11, 5, 12, 0).toISOString() }),
    ];

    const picked = pickItems(items, '1', cs, now);
    expect(picked.map((i) => i.title)).toEqual(['First future', 'Second future']);
  });

  test('includes past-due items when showPastDue is true', () => {
    const cs: CardSettings = {
      ...DEFAULT_CARD_SETTINGS,
      assignmentCount: 3,
      showPastDue: true,
    };

    const items: UpcomingItem[] = [
      item({ title: 'Future', dueAt: new Date(2026, 11, 5, 12, 0).toISOString() }),
      item({ title: 'Past due', dueAt: new Date(2026, 11, 2, 23, 59).toISOString() }),
      item({ title: 'Done past due', done: true, dueAt: new Date(2026, 11, 1, 12, 0).toISOString() }),
    ];

    const picked = pickItems(items, '1', cs, now);
    expect(picked.map((i) => i.title)).toEqual(['Past due', 'Future']);
  });
});

describe('formatMissingDue, formatCardCounts & pickCardTodoItems', () => {
  test('formatMissingDue formats date or falls back to "missing"', () => {
    expect(formatMissingDue(new Date(2026, 11, 2, 23, 59).toISOString())).toBe('missing · Dec 2');
    expect(formatMissingDue('invalid')).toBe('missing');
  });

  test('formatCardCounts omits zero parts and returns Nothing due when both are zero', () => {
    expect(formatCardCounts({ upcoming: 3, missing: 1 })).toEqual({
      upcomingText: '3 upcoming',
      missingText: '1 missing',
      emptyText: null,
    });
    expect(formatCardCounts({ upcoming: 2, missing: 0 })).toEqual({
      upcomingText: '2 upcoming',
      missingText: null,
      emptyText: null,
    });
    expect(formatCardCounts({ upcoming: 0, missing: 4 })).toEqual({
      upcomingText: null,
      missingText: '4 missing',
      emptyText: null,
    });
    expect(formatCardCounts({ upcoming: 0, missing: 0 })).toEqual({
      upcomingText: null,
      missingText: null,
      emptyText: 'Nothing due',
    });
  });

  test('pickCardTodoItems places missing first when showPastDue is true, skips checked items, and caps at assignmentCount', () => {
    const todo = (overrides: Partial<TodoItem>): TodoItem => ({
      key: 'assignment:1',
      plannableType: 'assignment',
      id: '1',
      assignmentId: '1',
      courseId: '1',
      title: 'Item',
      dueAt: new Date(2026, 11, 4, 12, 0).toISOString(),
      url: 'https://canvas.example.edu/courses/1/assignments/1',
      overrideId: null,
      section: 'upcoming',
      checked: false,
      ...overrides,
    });

    const model: TodoModel = {
      missing: [
        todo({ key: 'assignment:m1', id: 'm1', title: 'Missing 1', section: 'missing' }),
        todo({ key: 'assignment:m2', id: 'm2', title: 'Missing Checked', section: 'missing', checked: true }),
        todo({ key: 'assignment:m3', id: 'm3', courseId: '2', title: 'Other Course Missing', section: 'missing' }),
      ],
      upcoming: [
        todo({ key: 'assignment:u1', id: 'u1', title: 'Upcoming 1', section: 'upcoming' }),
        todo({ key: 'assignment:u2', id: 'u2', title: 'Upcoming 2', section: 'upcoming' }),
      ],
    };

    expect(
      pickCardTodoItems(model, '1', { showPastDue: true, assignmentCount: 2 }).map((i) => i.title),
    ).toEqual(['Missing 1', 'Upcoming 1']);

    expect(
      pickCardTodoItems(model, '1', { showPastDue: false, assignmentCount: 2 }).map((i) => i.title),
    ).toEqual(['Upcoming 1', 'Upcoming 2']);
  });
});
