import type { ProgressTimeframe } from '../storage/todo-settings';

export const WEEK_DAYS = 7;
export const MONTH_DAYS = 30;
export const SEMESTER_FETCH_DAYS = 180;

export interface ResolvedSidebarWindow {
  timeframe: ProgressTimeframe;
  pastDays: number;
  nextDays: number;
  from: Date;
  to: Date;
  isSemester: boolean;
}

export interface SidebarWindowSettings {
  progressTimeframe?: ProgressTimeframe;
  lookbackDays: number;
  upcomingDays: number;
}

/**
 * Resolves the unified sidebar time window into rolling local `[from, to]` bounds:
 * - `day`: today (`00:00:00.000` .. `23:59:59.999`)
 * - `week`: past 7 days & next 7 days
 * - `month`: past 30 days & next 30 days
 * - `semester`: whole semester (`isSemester: true`, 180-day API fetch span)
 * - `custom` (or omitted `progressTimeframe`): `lookbackDays` back & `upcomingDays` ahead
 */
export function resolveSidebarWindow(
  now: Date,
  settings: SidebarWindowSettings,
): ResolvedSidebarWindow {
  const timeframe: ProgressTimeframe = settings.progressTimeframe ?? 'custom';
  let pastDays: number;
  let nextDays: number;
  let isSemester = false;

  switch (timeframe) {
    case 'day':
      pastDays = 0;
      nextDays = 0;
      break;
    case 'week':
      pastDays = WEEK_DAYS;
      nextDays = WEEK_DAYS;
      break;
    case 'month':
      pastDays = MONTH_DAYS;
      nextDays = MONTH_DAYS;
      break;
    case 'semester':
      pastDays = SEMESTER_FETCH_DAYS;
      nextDays = SEMESTER_FETCH_DAYS;
      isSemester = true;
      break;
    case 'custom':
      pastDays = Math.max(0, Math.round(settings.lookbackDays));
      nextDays = Math.max(0, Math.round(settings.upcomingDays));
      break;
  }

  const from = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - pastDays,
    0,
    0,
    0,
    0,
  );
  const to = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + nextDays,
    23,
    59,
    59,
    999,
  );

  return {
    timeframe,
    pastDays,
    nextDays,
    from,
    to,
    isSemester,
  };
}
