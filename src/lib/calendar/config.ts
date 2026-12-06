export const GOOGLE_CLIENT_ID: string =
  import.meta.env.VITE_GOOGLE_CLIENT_ID || '';

// calendar.app.created alone cannot read the account's email (the spike's /oauth2/v3/userinfo
// probe returned 401), so the non-sensitive `email` scope is requested too.
export const GOOGLE_SCOPES: readonly string[] = [
  'https://www.googleapis.com/auth/calendar.app.created',
  'email',
];

export const CALENDAR_SUMMARY = 'Canvas';
export const CALENDAR_DESCRIPTION_MARKER = 'Created by open-canvas';
export const DEFAULT_REMINDERS_MINUTES: readonly number[] = [
  10080, 1440, 360, 60,
];
export const MAX_REMINDERS = 5;
export const MAX_REMINDER_MINUTES = 40320;
export const ALL_DAY_REMINDER_MINUTES = 900;
export const DEFAULT_WINDOW_WEEKS = 4;
export const MIN_WINDOW_WEEKS = 1;
export const MAX_WINDOW_WEEKS = 8;
export const SYNC_THROTTLE_MS = 30 * 60 * 1000;
export const STALE_SYNC_MS = 5 * 60 * 1000;
/**
 * How long a record of an event this extension deleted is kept, counted from the later of the
 * event's old end and the deletion. The record is what lets the event come back (un-cancel) when
 * its item returns, e.g. after a due date moved past the window and back into it.
 */
export const DELETE_RECORD_RETENTION_MS = 180 * 24 * 60 * 60 * 1000;

export function isGoogleConfigured(): boolean {
  return GOOGLE_CLIENT_ID.trim().length > 0;
}
