import { describe, expect, test } from 'vitest';
import { nextScheduleChange, resolveSlot } from '../../../src/lib/themes/dark-mode';

const at = (hm: string) => {
  const [h, m] = hm.split(':').map(Number);
  return new Date(2026, 0, 15, h, m);
};

const night = { start: '20:00', end: '07:00' };

describe('resolveSlot', () => {
  test.each([
    ['19:59', 'light'],
    ['20:00', 'dark'],
    ['02:00', 'dark'],
    ['06:59', 'dark'],
    ['07:00', 'light'],
  ] as const)('overnight schedule at %s → %s', (t, slot) => {
    expect(resolveSlot('schedule', night, at(t), false)).toBe(slot);
  });

  test('same-day schedule', () => {
    const day = { start: '09:00', end: '17:00' };
    expect(resolveSlot('schedule', day, at('08:59'), false)).toBe('light');
    expect(resolveSlot('schedule', day, at('09:00'), false)).toBe('dark');
    expect(resolveSlot('schedule', day, at('12:00'), false)).toBe('dark');
    expect(resolveSlot('schedule', day, at('16:59'), false)).toBe('dark');
    expect(resolveSlot('schedule', day, at('17:00'), false)).toBe('light');
  });

  test('start == end never dark', () => {
    expect(resolveSlot('schedule', { start: '08:00', end: '08:00' }, at('08:00'), true)).toBe('light');
  });

  test('device / always / never', () => {
    expect(resolveSlot('device', night, at('12:00'), true)).toBe('dark');
    expect(resolveSlot('device', night, at('12:00'), false)).toBe('light');
    expect(resolveSlot('always', night, at('12:00'), false)).toBe('dark');
    expect(resolveSlot('never', night, at('23:00'), true)).toBe('light');
  });

  test.each([
    { start: '24:00', end: '07:00' },
    { start: '20:00', end: '7:00' },
    { start: '20:60', end: '07:00' },
    { start: 'invalid', end: '07:00' },
    { start: '20:00', end: '' },
  ])('invalid schedule %o is treated as never dark', (bad) => {
    expect(resolveSlot('schedule', bad, at('22:00'), true)).toBe('light');
  });
});

describe('nextScheduleChange', () => {
  test('next change for overnight schedule', () => {
    expect(nextScheduleChange(night, at('12:00'))).toEqual(at('20:00'));
    expect(nextScheduleChange(night, at('23:00'))).toEqual(new Date(2026, 0, 16, 7, 0));
    expect(nextScheduleChange(night, at('02:00'))).toEqual(at('07:00'));
    // Exactly at a boundary returns the next boundary strictly after now
    expect(nextScheduleChange(night, at('20:00'))).toEqual(new Date(2026, 0, 16, 7, 0));
    expect(nextScheduleChange(night, at('07:00'))).toEqual(at('20:00'));
  });

  test('next change for same-day schedule', () => {
    const day = { start: '09:00', end: '17:00' };
    expect(nextScheduleChange(day, at('08:00'))).toEqual(at('09:00'));
    expect(nextScheduleChange(day, at('12:00'))).toEqual(at('17:00'));
    expect(nextScheduleChange(day, at('18:00'))).toEqual(new Date(2026, 0, 16, 9, 0));
  });

  test('returns null when start === end or schedule is invalid', () => {
    expect(nextScheduleChange({ start: '08:00', end: '08:00' }, at('08:00'))).toBeNull();
    expect(nextScheduleChange({ start: '25:00', end: '07:00' }, at('12:00'))).toBeNull();
    expect(nextScheduleChange({ start: '20:00', end: '07:99' }, at('12:00'))).toBeNull();
    expect(nextScheduleChange({ start: '9:00', end: '17:00' }, at('12:00'))).toBeNull();
  });

  test('preserves local wall-clock time across US 2026 DST fall-back (Nov 1 02:00)', () => {
    const beforeDst = new Date(2026, 9, 31, 23, 0); // Oct 31, 2026 23:00 CDT
    const next = nextScheduleChange(night, beforeDst);
    expect(next).not.toBeNull();
    expect(next!.getFullYear()).toBe(2026);
    expect(next!.getMonth()).toBe(10); // November
    expect(next!.getDate()).toBe(1);
    expect(next!.getHours()).toBe(7);
    expect(next!.getMinutes()).toBe(0);
    // Elapsed wall-clock time is 9 hours (not 8) because of the 1-hour fall-back in America/Chicago
    expect(next!.getTime() - beforeDst.getTime()).toBe(9 * 60 * 60 * 1000);
  });
});
