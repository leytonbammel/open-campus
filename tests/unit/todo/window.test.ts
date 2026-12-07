import { describe, expect, test } from 'vitest';
import { resolveSidebarWindow } from '../../../src/lib/todo/window';

// Wed Dec 9 2026 14:30 local (America/Chicago via tests/setup/tz.ts)
const NOW = new Date(2026, 11, 9, 14, 30, 0, 0);

describe('resolveSidebarWindow', () => {
  test('resolves day, week, month, semester, and custom rolling windows from today', () => {
    const day = resolveSidebarWindow(NOW, {
      progressTimeframe: 'day',
      lookbackDays: 14,
      upcomingDays: 14,
    });
    expect(day.pastDays).toBe(0);
    expect(day.nextDays).toBe(0);
    expect(day.isSemester).toBe(false);
    expect(day.from).toEqual(new Date(2026, 11, 9, 0, 0, 0, 0));
    expect(day.to).toEqual(new Date(2026, 11, 9, 23, 59, 59, 999));

    const week = resolveSidebarWindow(NOW, {
      progressTimeframe: 'week',
      lookbackDays: 14,
      upcomingDays: 14,
    });
    expect(week.pastDays).toBe(7);
    expect(week.nextDays).toBe(7);
    expect(week.from).toEqual(new Date(2026, 11, 2, 0, 0, 0, 0));
    expect(week.to).toEqual(new Date(2026, 11, 16, 23, 59, 59, 999));

    const month = resolveSidebarWindow(NOW, {
      progressTimeframe: 'month',
      lookbackDays: 14,
      upcomingDays: 14,
    });
    expect(month.pastDays).toBe(30);
    expect(month.nextDays).toBe(30);
    expect(month.from).toEqual(new Date(2026, 10, 9, 0, 0, 0, 0));
    expect(month.to).toEqual(new Date(2027, 0, 8, 23, 59, 59, 999));

    const semester = resolveSidebarWindow(NOW, {
      progressTimeframe: 'semester',
      lookbackDays: 14,
      upcomingDays: 14,
    });
    expect(semester.isSemester).toBe(true);
    expect(semester.pastDays).toBe(180);
    expect(semester.nextDays).toBe(180);

    const custom = resolveSidebarWindow(NOW, {
      progressTimeframe: 'custom',
      lookbackDays: 3,
      upcomingDays: 10,
    });
    expect(custom.isSemester).toBe(false);
    expect(custom.pastDays).toBe(3);
    expect(custom.nextDays).toBe(10);
    expect(custom.from).toEqual(new Date(2026, 11, 6, 0, 0, 0, 0));
    expect(custom.to).toEqual(new Date(2026, 11, 19, 23, 59, 59, 999));
  });
});
