import { describe, expect, test } from 'vitest';
import { DELETE_RECORD_RETENTION_MS } from '../../../src/lib/calendar/config';
import {
  computeReconcilePlan,
  type DesiredEvent,
  type ExistingGoogleEvent,
  type ReconcileInput,
} from '../../../src/lib/calendar/reconcile';
import type { GoogleEventBody } from '../../../src/lib/calendar/mapper';
import { t } from '../../../src/lib/strings';

const ORIGIN = 'https://canvas.example.edu';
const USER_ID = '42';
// 12:00 in America/Chicago (tests run with TZ=America/Chicago).
const NOW = new Date('2026-12-05T18:00:00.000Z');
const ITEM_URL = 'https://canvas.example.edu/courses/101/assignments/1001';

function makeBody(itemId: string, patch: Partial<GoogleEventBody> = {}): GoogleEventBody {
  return {
    summary: 'CS 101: Essay draft',
    description: `${t.calendar.openInCanvas}${ITEM_URL}`,
    start: { dateTime: '2026-12-06T21:00:00.000Z' },
    end: { dateTime: '2026-12-06T21:30:00.000Z' },
    reminders: {
      useDefault: false,
      overrides: [
        { method: 'popup', minutes: 1440 },
        { method: 'popup', minutes: 60 },
      ],
    },
    source: { title: t.calendar.sourceTitle, url: ITEM_URL },
    extendedProperties: {
      private: { ocOrigin: ORIGIN, ocUserId: USER_ID, ocItemType: 'assignment', ocItemId: itemId },
    },
    ...patch,
  };
}

/** The shape Google returns on GET for an event created from `makeBody(itemId)` (spike S4). */
function googleCopyOf(id: string, itemId: string, patch: Partial<ExistingGoogleEvent> = {}): ExistingGoogleEvent {
  return {
    id,
    status: 'confirmed',
    summary: 'CS 101: Essay draft',
    description: `${t.calendar.openInCanvas}${ITEM_URL}`,
    // Calendar-local offset form of 21:00Z / 21:30Z.
    start: { dateTime: '2026-12-06T15:00:00-06:00' },
    end: { dateTime: '2026-12-06T15:30:00-06:00' },
    // Reverse order, and keys in a different order.
    reminders: {
      overrides: [
        { minutes: 60, method: 'popup' },
        { minutes: 1440, method: 'popup' },
      ],
      useDefault: false,
    },
    extendedProperties: {
      private: { ocItemId: itemId, ocItemType: 'assignment', ocUserId: USER_ID, ocOrigin: ORIGIN },
    },
    source: { url: ITEM_URL, title: t.calendar.sourceTitle },
    ...patch,
  };
}

function input(patch: Partial<ReconcileInput>): ReconcileInput {
  return {
    origin: ORIGIN,
    userId: USER_ID,
    now: NOW,
    snapshotComplete: true,
    desired: [],
    existing: [],
    deletedByExtension: {},
    ...patch,
  };
}

describe('computeReconcilePlan', () => {
  test('emits insert for desired events missing from existing list', () => {
    const a = makeBody('1001');
    const b = makeBody('1002', { summary: 'CS 101: Lab 3' });
    const plan = computeReconcilePlan(
      input({
        desired: [
          { id: 'ocaaaaa', body: a },
          { id: 'ocbbbbb', body: b },
        ],
        existing: [googleCopyOf('ocaaaaa', '1001')],
      }),
    );

    expect(plan.ops).toEqual([{ kind: 'insert', id: 'ocbbbbb', body: b }]);
    expect(plan.pruneDeletedIds).toEqual([]);
  });

  test('emits no-op when synced fields match (normalizing timezone offsets, reminder order, omitted/empty description or location, and any Google PUT-then-GET round-trip differences)', () => {
    // Timed event with offset-form times, reordered reminders and reordered object keys.
    const timed: DesiredEvent = { id: 'octimed', body: makeBody('1001') };

    // Done event: sent `overrides: []`, Google returns `{useDefault:false}` with no overrides.
    // Sent no location; Google omits it. Sent empty description; Google omits it.
    const doneBody = makeBody('1002', {
      summary: `${t.calendar.donePrefix}CS 101: Quiz 2`,
      description: '',
      reminders: { useDefault: false, overrides: [] },
    });
    delete doneBody.source;
    const done: DesiredEvent = { id: 'ocdone', body: doneBody };
    const doneExisting: ExistingGoogleEvent = {
      id: 'ocdone',
      status: 'confirmed',
      summary: `${t.calendar.donePrefix}CS 101: Quiz 2`,
      start: { dateTime: '2026-12-06T15:00:00-06:00' },
      end: { dateTime: '2026-12-06T15:30:00-06:00' },
      reminders: { useDefault: false },
      extendedProperties: {
        private: { ocItemType: 'assignment', ocItemId: '1002', ocOrigin: ORIGIN, ocUserId: USER_ID },
      },
    };

    // All-day event with a location; Google returns an empty description string.
    const allDayBody = makeBody('1003', {
      summary: 'Reading day',
      description: '',
      location: 'Library',
      start: { date: '2026-12-08' },
      end: { date: '2026-12-09' },
      reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 900 }] },
    });
    delete allDayBody.source;
    const allDay: DesiredEvent = { id: 'ocallday', body: allDayBody };
    const allDayExisting: ExistingGoogleEvent = {
      id: 'ocallday',
      status: 'confirmed',
      summary: 'Reading day',
      description: '',
      location: 'Library',
      start: { date: '2026-12-08' },
      end: { date: '2026-12-09' },
      reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 900 }] },
      extendedProperties: {
        private: { ocOrigin: ORIGIN, ocUserId: USER_ID, ocItemType: 'assignment', ocItemId: '1003' },
      },
    };

    // Desired has an empty location string; Google omits location.
    const emptyLocBody = makeBody('1004', { location: '' });
    const emptyLoc: DesiredEvent = { id: 'ocemptyloc', body: emptyLocBody };

    const plan = computeReconcilePlan(
      input({
        desired: [timed, done, allDay, emptyLoc],
        existing: [
          googleCopyOf('octimed', '1001'),
          doneExisting,
          allDayExisting,
          googleCopyOf('ocemptyloc', '1004'),
        ],
      }),
    );

    expect(plan.ops).toEqual([]);
    expect(plan.pruneDeletedIds).toEqual([]);
  });

  test('emits update (uncancel: false) when due date, title, description, location, reminders, done state, or user Google edit differs', () => {
    const cases: Array<{ name: string; desired: GoogleEventBody; existing: ExistingGoogleEvent }> = [
      {
        name: 'due date moved',
        desired: makeBody('1', {
          start: { dateTime: '2026-12-07T21:00:00.000Z' },
          end: { dateTime: '2026-12-07T21:30:00.000Z' },
        }),
        existing: googleCopyOf('oc1', '1'),
      },
      {
        name: 'title changed in Canvas',
        desired: makeBody('2', { summary: 'CS 101: Essay final' }),
        existing: googleCopyOf('oc2', '2'),
      },
      {
        name: 'description changed',
        desired: makeBody('3', { description: `${t.calendar.openInCanvas}${ITEM_URL}?v=2` }),
        existing: googleCopyOf('oc3', '3'),
      },
      {
        name: 'location added',
        desired: makeBody('4', { location: 'Room 204' }),
        existing: googleCopyOf('oc4', '4'),
      },
      {
        name: 'reminder setting changed',
        desired: makeBody('5', {
          reminders: {
            useDefault: false,
            overrides: [
              { method: 'popup', minutes: 1440 },
              { method: 'popup', minutes: 30 },
            ],
          },
        }),
        existing: googleCopyOf('oc5', '5'),
      },
      {
        name: 'item became done',
        desired: makeBody('6', {
          summary: `${t.calendar.donePrefix}CS 101: Essay draft`,
          reminders: { useDefault: false, overrides: [] },
        }),
        existing: googleCopyOf('oc6', '6'),
      },
      {
        name: 'item became not-done again',
        desired: makeBody('7'),
        existing: googleCopyOf('oc7', '7', {
          summary: `${t.calendar.donePrefix}CS 101: Essay draft`,
          reminders: { useDefault: false },
        }),
      },
      {
        name: 'user renamed the event in Google',
        desired: makeBody('8'),
        existing: googleCopyOf('oc8', '8', { summary: 'my renamed essay' }),
      },
      {
        name: 'user switched the event to default reminders in Google',
        desired: makeBody('9'),
        existing: googleCopyOf('oc9', '9', { reminders: { useDefault: true } }),
      },
      {
        name: 'user removed the source link in Google',
        desired: makeBody('10'),
        existing: googleCopyOf('oc10', '10', { source: undefined }),
      },
      {
        name: 'user turned a timed event into an all-day event in Google',
        desired: makeBody('11'),
        existing: googleCopyOf('oc11', '11', { start: { date: '2026-12-06' }, end: { date: '2026-12-07' } }),
      },
    ];

    for (const c of cases) {
      const id = c.existing.id;
      const plan = computeReconcilePlan(
        input({ desired: [{ id, body: c.desired }], existing: [c.existing] }),
      );
      expect(plan.ops, c.name).toEqual([{ kind: 'update', id, body: c.desired, uncancel: false }]);
    }
  });

  test('emits delete with endTimeMs for future owned event absent from a complete non-empty snapshot (deleted, moved past window, or course disabled)', () => {
    const kept = makeBody('1001');
    const plan = computeReconcilePlan(
      input({
        desired: [{ id: 'ockept', body: kept }],
        existing: [
          googleCopyOf('ockept', '1001'),
          // Item deleted in Canvas.
          googleCopyOf('ocgone', '2001'),
          // Item's due date moved past the window: its event is still at its old future time.
          googleCopyOf('ocmoved', '2002', {
            start: { dateTime: '2026-12-20T09:00:00-06:00' },
            end: { dateTime: '2026-12-20T09:30:00-06:00' },
          }),
          // All-day event from a course the user switched off.
          googleCopyOf('ocdisabled', '2003', { start: { date: '2026-12-10' }, end: { date: '2026-12-12' } }),
        ],
      }),
    );

    expect(plan.ops).toEqual([
      { kind: 'delete', id: 'ocgone', endTimeMs: Date.parse('2026-12-06T21:30:00.000Z') },
      { kind: 'delete', id: 'ocmoved', endTimeMs: Date.parse('2026-12-20T15:30:00.000Z') },
      // Local midnight 2026-12-12 in America/Chicago.
      { kind: 'delete', id: 'ocdisabled', endTimeMs: new Date(2026, 11, 12).getTime() },
    ]);
  });

  test('incomplete snapshot emits zero deletes while still emitting inserts and updates', () => {
    const fresh = makeBody('1001');
    const modified = makeBody('1002', { summary: 'CS 101: Renamed' });
    const plan = computeReconcilePlan(
      input({
        snapshotComplete: false,
        desired: [
          { id: 'ocfresh', body: fresh },
          { id: 'ocmodified', body: modified },
        ],
        existing: [googleCopyOf('ocmodified', '1002'), googleCopyOf('ocmissing', '1003')],
      }),
    );

    expect(plan.ops.filter((op) => op.kind === 'delete')).toHaveLength(0);
    expect(plan.ops.filter((op) => op.kind === 'insert')).toHaveLength(1);
    expect(plan.ops.filter((op) => op.kind === 'update')).toHaveLength(1);
    expect(plan.ops).toEqual([
      { kind: 'insert', id: 'ocfresh', body: fresh },
      { kind: 'update', id: 'ocmodified', body: modified, uncancel: false },
    ]);
  });

  test('empty desired list still deletes owned future events when snapshotComplete is true', () => {
    const plan = computeReconcilePlan(
      input({
        desired: [],
        existing: [googleCopyOf('ocone', '1001'), googleCopyOf('octwo', '1002')],
      }),
    );

    expect(plan.ops).toEqual([
      { kind: 'delete', id: 'ocone', endTimeMs: Date.parse('2026-12-06T21:30:00.000Z') },
      { kind: 'delete', id: 'octwo', endTimeMs: Date.parse('2026-12-06T21:30:00.000Z') },
    ]);
  });

  test('keeps user-deleted cancelled event deleted (no-op) when id is absent from deletedByExtension, even with sparse cancelled fields', () => {
    const full = makeBody('1001');
    const sparse = makeBody('1002');
    const plan = computeReconcilePlan(
      input({
        desired: [
          { id: 'ocfull', body: full },
          { id: 'ocsparse', body: sparse },
        ],
        existing: [
          // Spike: cancelled events come back with full fields.
          googleCopyOf('ocfull', '1001', { status: 'cancelled' }),
          // Spec: cancelled events may also come back with only id and status.
          { id: 'ocsparse', status: 'cancelled' },
        ],
        deletedByExtension: { ocother: Date.parse('2026-12-20T00:00:00.000Z') },
      }),
    );

    expect(plan.ops).toEqual([]);
  });

  test('un-cancels extension-deleted cancelled event via update (uncancel: true) when id is in deletedByExtension', () => {
    const full = makeBody('1001');
    const sparse = makeBody('1002');
    const plan = computeReconcilePlan(
      input({
        desired: [
          { id: 'ocfull', body: full },
          { id: 'ocsparse', body: sparse },
        ],
        existing: [
          googleCopyOf('ocfull', '1001', { status: 'cancelled' }),
          { id: 'ocsparse', status: 'cancelled' },
          // Extension-deleted and still absent from Canvas: stays cancelled.
          googleCopyOf('ocstillgone', '1003', { status: 'cancelled' }),
        ],
        deletedByExtension: {
          ocfull: Date.parse('2026-12-06T21:30:00.000Z'),
          ocsparse: Date.parse('2026-12-06T21:30:00.000Z'),
          ocstillgone: Date.parse('2026-12-06T21:30:00.000Z'),
        },
      }),
    );

    expect(plan.ops).toEqual([
      { kind: 'update', id: 'ocfull', body: full, uncancel: true },
      { kind: 'update', id: 'ocsparse', body: sparse, uncancel: true },
    ]);
  });

  test('never touches events from other Canvas origins, other Canvas users, or events without extension properties', () => {
    const otherOrigin = googleCopyOf('ocotherorigin', '1001', {
      extendedProperties: {
        private: {
          ocOrigin: 'https://other.instructure.com',
          ocUserId: USER_ID,
          ocItemType: 'assignment',
          ocItemId: '1001',
        },
      },
    });
    const otherUser = googleCopyOf('ocotheruser', '1002', {
      extendedProperties: {
        private: { ocOrigin: ORIGIN, ocUserId: '99', ocItemType: 'assignment', ocItemId: '1002' },
      },
    });
    const noProps = googleCopyOf('ocnoprops', '1003', { extendedProperties: undefined });
    const noPrivate = googleCopyOf('ocnoprivate', '1004', { extendedProperties: {} });
    // A non-owned event that happens to share a desired id is not rewritten either.
    const sharedId = googleCopyOf('ocshared', '1005', { extendedProperties: undefined, summary: 'Dentist' });

    const plan = computeReconcilePlan(
      input({
        desired: [{ id: 'ocshared', body: makeBody('1005') }],
        existing: [otherOrigin, otherUser, noProps, noPrivate, sharedId],
      }),
    );

    expect(plan.ops).toEqual([]);
  });

  test('never deletes existing events whose Google start is < now, but DOES update a past event forward when its item reappears in desired (extended deadline)', () => {
    const extended = makeBody('1002', {
      start: { dateTime: '2026-12-09T05:59:00.000Z' },
      end: { dateTime: '2026-12-09T06:29:00.000Z' },
    });
    const plan = computeReconcilePlan(
      input({
        desired: [{ id: 'ocextended', body: extended }],
        existing: [
          // Started an hour ago, ends in the future: still past by its start.
          googleCopyOf('ocpast', '1001', {
            start: { dateTime: '2026-12-05T11:00:00-06:00' },
            end: { dateTime: '2026-12-05T13:00:00-06:00' },
          }),
          // All-day event today starts at local midnight, before now.
          googleCopyOf('ocpastallday', '1003', { start: { date: '2026-12-05' }, end: { date: '2026-12-06' } }),
          // Owned event with no start at all is never deleted.
          googleCopyOf('ocnostart', '1004', { start: undefined, end: undefined }),
          // Past due event whose deadline Canvas extended.
          googleCopyOf('ocextended', '1002', {
            start: { dateTime: '2026-12-04T23:59:00-06:00' },
            end: { dateTime: '2026-12-05T00:29:00-06:00' },
            reminders: { useDefault: false },
          }),
        ],
      }),
    );

    expect(plan.ops).toEqual([{ kind: 'update', id: 'ocextended', body: extended, uncancel: false }]);
  });

  test('returns deletedByExtension ids recorded more than the retention period ago in pruneDeletedIds', () => {
    const plan = computeReconcilePlan(
      input({
        deletedByExtension: {
          ocold: NOW.getTime() - DELETE_RECORD_RETENTION_MS - 86_400_000,
          ocjustexpired: NOW.getTime() - DELETE_RECORD_RETENTION_MS - 1,
          ocretentionnow: NOW.getTime() - DELETE_RECORD_RETENTION_MS,
          // A past event's record is kept: its item may come back when its due date moves.
          ocpast: Date.parse('2026-12-01T00:00:00.000Z'),
          ocfuture: Date.parse('2026-12-20T00:00:00.000Z'),
        },
      }),
    );

    expect(DELETE_RECORD_RETENTION_MS).toBe(180 * 24 * 60 * 60 * 1000);
    expect([...plan.pruneDeletedIds].sort()).toEqual(['ocjustexpired', 'ocold']);
    expect(plan.ops).toEqual([]);
  });
});
