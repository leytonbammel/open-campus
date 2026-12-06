import { DELETE_RECORD_RETENTION_MS } from './config';
import { eventEndMs, eventStartMs, type GoogleEventBody } from './mapper';

export interface DesiredEvent {
  id: string;
  body: GoogleEventBody;
}

export interface ExistingGoogleEvent {
  id: string;
  status?: string;
  summary?: string;
  description?: string;
  location?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  reminders?: { useDefault?: boolean; overrides?: Array<{ method?: string; minutes?: number }> };
  source?: { title?: string; url?: string };
  extendedProperties?: { private?: Record<string, string> };
}

export interface ReconcileInput {
  origin: string;
  userId: string;
  now: Date;
  /** False when any Canvas fetch was partial or empty; then nothing is deleted. */
  snapshotComplete: boolean;
  desired: readonly DesiredEvent[];
  /** The extension calendar's events in the window, listed with `showDeleted=true`. */
  existing: readonly ExistingGoogleEvent[];
  /**
   * This calendar's records of events this extension deleted: Google event id → epoch ms, the later
   * of the event's old end and the deletion.
   */
  deletedByExtension: Readonly<Record<string, number>>;
}

export type ReconcileOp =
  | { kind: 'insert'; id: string; body: GoogleEventBody }
  | { kind: 'update'; id: string; body: GoogleEventBody; uncancel: boolean }
  | { kind: 'delete'; id: string; endTimeMs: number };

export interface ReconcilePlan {
  ops: ReconcileOp[];
  /** `deletedByExtension` ids recorded more than DELETE_RECORD_RETENTION_MS ago. */
  pruneDeletedIds: string[];
}

/** True when a deletion record (see `ReconcileInput.deletedByExtension`) is past its retention. */
export function isDeleteRecordExpired(recordedMs: number, nowMs: number): boolean {
  return recordedMs + DELETE_RECORD_RETENTION_MS < nowMs;
}

type EventTime = { dateTime?: string; date?: string } | undefined;

function sameTime(a: EventTime, b: EventTime): boolean {
  const aDateTime = a?.dateTime ?? '';
  const bDateTime = b?.dateTime ?? '';
  if (aDateTime || bDateTime) {
    // Google returns dateTime in calendar-local offset form, so compare instants.
    if (!aDateTime || !bDateTime) return false;
    const aMs = Date.parse(aDateTime);
    return Number.isFinite(aMs) && aMs === Date.parse(bDateTime);
  }
  return (a?.date ?? '') === (b?.date ?? '');
}

function reminderKey(reminders: ExistingGoogleEvent['reminders']): string {
  // Google omits `overrides` when it is empty, and may reorder them.
  const overrides = (reminders?.overrides ?? [])
    .map((o) => `${o.method ?? ''}:${o.minutes ?? ''}`)
    .sort();
  return JSON.stringify([reminders?.useDefault ?? null, overrides]);
}

function privateKey(props: object | undefined): string {
  const entries = Object.entries(props ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return JSON.stringify(entries);
}

/** True when every field the extension syncs already matches, after Google's round-trip changes. */
function matchesDesired(existing: ExistingGoogleEvent, body: GoogleEventBody): boolean {
  return (
    (existing.summary ?? '') === body.summary &&
    (existing.description ?? '') === body.description &&
    (existing.location ?? '') === (body.location ?? '') &&
    sameTime(existing.start, body.start) &&
    sameTime(existing.end, body.end) &&
    reminderKey(existing.reminders) === reminderKey(body.reminders) &&
    (existing.source?.title ?? '') === (body.source?.title ?? '') &&
    (existing.source?.url ?? '') === (body.source?.url ?? '') &&
    privateKey(existing.extendedProperties?.private) === privateKey(body.extendedProperties.private)
  );
}

/**
 * Computes the Google operations that make the extension's events match the Canvas snapshot.
 *
 * - Events are matched by id only (cancelled events may come back without extended properties).
 * - A cancelled event stays cancelled unless this extension deleted it (`deletedByExtension`) and
 *   its item is back in `desired`; then it is un-cancelled with a full update.
 * - Non-cancelled events are touched only when owned by `origin` and `userId`.
 * - Deletes need a complete snapshot and a Google start at or after `now`; past events are never
 *   deleted, though a past event whose item is in `desired` is updated (an extended deadline).
 */
export function computeReconcilePlan(input: ReconcileInput): ReconcilePlan {
  const { origin, userId, snapshotComplete, desired, existing, deletedByExtension } = input;
  const nowMs = input.now.getTime();

  const existingById = new Map<string, ExistingGoogleEvent>();
  for (const event of existing) existingById.set(event.id, event);

  const isOwned = (event: ExistingGoogleEvent): boolean => {
    const props = event.extendedProperties?.private;
    return props?.ocOrigin === origin && props.ocUserId === userId;
  };
  const deletedByUs = (id: string): boolean => Object.hasOwn(deletedByExtension, id);

  const ops: ReconcileOp[] = [];
  const desiredIds = new Set<string>();

  for (const { id, body } of desired) {
    desiredIds.add(id);
    const current = existingById.get(id);
    if (!current) {
      ops.push({ kind: 'insert', id, body });
    } else if (current.status === 'cancelled') {
      if (deletedByUs(id)) ops.push({ kind: 'update', id, body, uncancel: true });
    } else if (isOwned(current) && !matchesDesired(current, body)) {
      ops.push({ kind: 'update', id, body, uncancel: false });
    }
  }

  if (snapshotComplete) {
    for (const event of existingById.values()) {
      if (desiredIds.has(event.id) || event.status === 'cancelled' || !isOwned(event)) continue;
      const startMs = eventStartMs(event.start);
      // NaN (no usable start) fails this check, so such events are never deleted.
      if (!(startMs >= nowMs)) continue;
      const endMs = eventEndMs(event.end);
      ops.push({ kind: 'delete', id: event.id, endTimeMs: Number.isFinite(endMs) ? endMs : startMs });
    }
  }

  const pruneDeletedIds = Object.entries(deletedByExtension)
    .filter(([, ms]) => isDeleteRecordExpired(ms, nowMs))
    .map(([id]) => id);

  return { ops, pruneDeletedIds };
}
