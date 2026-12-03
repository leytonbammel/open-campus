export type DarkMode = 'always' | 'never' | 'device' | 'schedule';

export interface Schedule {
  start: string; // 'HH:MM', 24h, local time
  end: string; // 'HH:MM', 24h, local time
}

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

interface ParsedTime {
  hour: number;
  minute: number;
  totalMinutes: number;
}

export function isValidTime(value: unknown): value is string {
  return typeof value === 'string' && TIME_RE.test(value);
}

function parseTime(value: string): ParsedTime | null {
  const match = TIME_RE.exec(value);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return { hour, minute, totalMinutes: hour * 60 + minute };
}

function nextOccurrence(now: Date, hour: number, minute: number): Date {
  const y = now.getFullYear();
  const m = now.getMonth();
  const d = now.getDate();
  const today = new Date(y, m, d, hour, minute);
  if (today.getTime() > now.getTime()) return today;
  return new Date(y, m, d + 1, hour, minute);
}

export function resolveSlot(
  mode: DarkMode,
  schedule: Schedule,
  now: Date,
  prefersDark: boolean,
): 'light' | 'dark' {
  switch (mode) {
    case 'always':
      return 'dark';
    case 'never':
      return 'light';
    case 'device':
      return prefersDark ? 'dark' : 'light';
    case 'schedule': {
      const start = parseTime(schedule.start);
      const end = parseTime(schedule.end);
      if (!start || !end || start.totalMinutes === end.totalMinutes) return 'light';

      const nowMinutes = now.getHours() * 60 + now.getMinutes();
      const isDark =
        start.totalMinutes < end.totalMinutes
          ? nowMinutes >= start.totalMinutes && nowMinutes < end.totalMinutes
          : nowMinutes >= start.totalMinutes || nowMinutes < end.totalMinutes;
      return isDark ? 'dark' : 'light';
    }
  }
}

export function nextScheduleChange(schedule: Schedule, now: Date): Date | null {
  const start = parseTime(schedule.start);
  const end = parseTime(schedule.end);
  if (!start || !end || start.totalMinutes === end.totalMinutes) return null;

  const nextStart = nextOccurrence(now, start.hour, start.minute);
  const nextEnd = nextOccurrence(now, end.hour, end.minute);
  return nextStart.getTime() <= nextEnd.getTime() ? nextStart : nextEnd;
}
