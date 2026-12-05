# open-canvas — Project 2: Google Calendar Sync Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Automatically sync a student's Canvas assignments, quizzes, graded discussions, and Canvas calendar events (course and personal) into a dedicated "Canvas" Google Calendar with customizable reminders, done markers, and OAuth verification readiness.

**Architecture:** Pure modules handle deterministic base32hex event-id derivation, Canvas item → Google Event body mapping, and reconcile diffing from `(snapshot, existingEvents, deletedByExtension)` with zero I/O. The Canvas content script extends Project 1's same-origin data layer to gather complete snapshots after page load or on demand, and the background service worker owns isolated Google OAuth, the Google Calendar REST client, Web Locks serialization, and the reconcile orchestrator. The side panel gets a **Calendar** section and the toolbar popup gets a sync status line and **Sync now** button.

**Tech Stack:** Node 22, pnpm, WXT 0.21, TypeScript, React 19, Tailwind 4, Chrome Manifest V3 (`chrome.identity.launchWebAuthFlow`, `chrome.storage.session`/`local`/`sync`, Web Locks), Vitest 5 + happy-dom + `wxt/testing/fake-browser`, @testing-library/react.

**Spec:** `docs/superpowers/specs/2026-12-05-calendar-sync-design.md` (builds on `docs/superpowers/specs/2026-12-03-foundation-design.md`)

## Global Constraints

- Manifest V3, Chrome only. Production permissions are exactly: `activeTab`, `identity`, `scripting`, `sidePanel`, `storage`. Production `host_permissions` stays `["https://*.instructure.com/*"]` and `optional_host_permissions` stays `["https://*/*"]` (no `tabs`, no `<all_urls>`, no `oauth2` block; add Google host permissions only if the Task 2 spike proves service-worker CORS requires them).
- Development builds (`--mode development`) add a fixed manifest `key` (stable extension ID and `https://<id>.chromiumapp.org/` redirect URI) and include the dev-only `google-spike` page. Neither `key` nor `google-spike` may exist in production builds (`pnpm build`).
- Allowed network destinations gain `https://www.googleapis.com/`, `https://accounts.google.com/`, and `https://oauth2.googleapis.com/` — from the background service worker only, and only after the user connects Google. Still no servers, analytics, or accounts of our own.
- Narrowest scope: `https://www.googleapis.com/auth/calendar.app.created` (changed only if the Task 2 spike proves a fallback or email scope is required, with rationale recorded).
- Pinned spec values: default reminders `1 week` (`10080` min), `24 hours` (`1440` min), `6 hours` (`360` min), `1 hour` (`60` min); Google limits of at most `5` reminders and at most `4 weeks` (`40320` min) before; sync window default `4` weeks, range `1–8` weeks (from start of local today); all-day event reminder `9:00` the day before (`900` min before `00:00` of `start.date`); done title prefix `"✓ "` with reminders removed; deterministic base32hex event IDs (`0-9a-v`, length `5–1024`); calendar name `"Canvas"` and description marker `"Created by open-canvas"`; auto-sync throttle `30` minutes (`30 * 60 * 1000` ms).
- Storage boundaries: access token in `chrome.storage.session` only (never on disk); calendar settings (`remindersMinutes`, `windowWeeks`, `disabledCourses` keyed by `${origin}|${courseId}`) and `calendarId` in `chrome.storage.sync` (< 8,000 bytes per item); connection state, email, sync timestamps, active course lists, and `deletedByExtension` in `chrome.storage.local`.
- Anti-goals enforced in code: never touch non-"Canvas" calendars or events from other Canvas origins/users; never delete events from a failed, partial, or truncated Canvas response; never open an interactive Google login window except on an explicit user click; never run sync on quiz-taking pages or LockDown Browser, and never block Canvas theming or dashboard load.
- All user-visible strings live in `src/lib/strings.ts`. No `lint` script exists in `package.json`; verify tasks with `pnpm test <file>`, `pnpm test`, and `pnpm typecheck`.
- Commit after every task with a conventional-commit subject line only — never any `Co-Authored-By` or AI-credit lines.

## Review Focus

1. **Paginated Canvas fetch truncated at `maxPages` (partial response disguised as HTTP 200):** `canvasGetAll(..., { throwOnTruncated: true })` throws `CanvasApiError(0, 'truncated')` instead of returning a partial array, so the content script never sends an incomplete snapshot and no Google events are deleted. Owned by **Task 3** and **Task 7**.
2. **Canvas `calendar_event` items and ungraded discussions in `/api/v1/planner/items`:** Project 1 sets `done: true` on `calendar_event` items so dashboard cards hide them; calendar sync must NOT prefix calendar events with `"✓ "` or strip their reminders, and must exclude ungraded `discussion_topic`, `announcement`, and `planner_note` items. Owned by **Task 3** and **Task 5**.
3. **Two Canvas tabs syncing at once and non-reentrant Web Locks:** sync uses a dedicated lock (`oc-calendar-sync`) separate from `oc-storage` so storage writes inside sync never deadlock, and a second overlapping auto-sync sees the updated `lastSyncBySource` timestamp and skips cleanly. Owned by **Task 4** and **Task 10**.
4. **Mid-sync HTTP 401 (expired/revoked token) or HTTP 404 (user deleted "Canvas" calendar in Google):** on 401, the worker clears the session token, tries one silent renewal (never interactive), and sets `"Reconnect Google"` on failure; on calendar 404, it recreates the calendar and surfaces `"Your Canvas calendar was removed; recreated it"` without disconnecting. Owned by **Task 10**.
5. **All-day Canvas events and invalid/over-limit reminder settings:** all-day events emit `{ date: 'YYYY-MM-DD' }` with an exclusive next-day `end.date` and one `900`-minute (9:00 day-before) popup reminder; reminder arrays with >5 entries, >40320 min, negative values, or duplicates are sanitized in storage and blocked in the UI. Owned by **Task 4**, **Task 5**, and **Task 11**.

---

## File Structure

```
PRIVACY.md                               # Standalone privacy policy (GitHub Pages / Web Store ready)
README.md                                # Add Calendar sync, Privacy/Permissions updates, manual checks
docs/
  google-cloud-setup.md                  # Author setup guide: Cloud project, OAuth client, dev/store URIs
  google-verification.md                 # Scope justification copy + demo video script/checklist
wxt.config.ts                            # Add `identity`, dev-only `key`, strip `google-spike` in prod
src/
  lib/
    messages.ts                          # Calendar + dev-spike OcMessage variants & reply types
    strings.ts                           # Calendar side panel, popup, and updated About privacy copy
    canvas/{api.ts,types.ts,endpoints.ts}# `throwOnTruncated`, extended `UpcomingItem`, `getActiveCourses`
    storage/
      lock.ts                            # Generalized `withNamedLock` + `withStorageLock`
      calendar-store.ts                  # `calendarSettings`, `calendarId` (sync) & `calendarState` (local)
    calendar/
      config.ts                          # Build-time `GOOGLE_CLIENT_ID`, scope, pinned constants
      event-id.ts                        # Pure SHA-256 -> lowercase base32hex deterministic event IDs
      mapper.ts                          # Pure item filter, sync window, Canvas item -> GoogleEventBody
      reconcile.ts                       # Pure diff engine -> insert/update/delete ops + prune list
      google-auth.ts                     # Isolated OAuth implicit flow (`launchWebAuthFlow`, session token)
      google-api.ts                      # Google Calendar v3 REST client, 409/429 backoff, concurrency cap
      sync-orchestrator.ts               # Background connect/disconnect/sync coordinator under Web Lock
    dev/google-spike.ts                  # Dev-only real-Google API & scope probe runner
  content/calendar-sync.ts               # Snapshot gatherer, post-load auto-sync, on-demand listener
  entrypoints/
    background.ts                        # Calendar message routing + dev-only spike handler
    canvas.content/index.ts              # Start `startCalendarSync` after load (outside quizzes)
    google-spike/{index.html,main.ts}    # Dev-only unlisted spike UI (excluded from production build)
    sidepanel/{App.tsx,sections/Calendar.tsx}
    popup/App.tsx                        # Compact sync status line + Sync now / Reconnect button
tests/unit/                              # Mirrors src/ (plus updated manifest, canvas, background, UI tests)
```

---

### Task 1: Manifest, build-time Google config & Cloud setup guide
Route: gemini — no trigger

**Files:**
- Create: `src/lib/calendar/config.ts`, `docs/google-cloud-setup.md`
- Modify: `wxt.config.ts`, `tests/unit/manifest.test.ts`

**Interfaces:**
- Produces (`src/lib/calendar/config.ts`):
  ```ts
  export const GOOGLE_CLIENT_ID: string; // import.meta.env.VITE_GOOGLE_CLIENT_ID || '' (or pasted constant)
  export const GOOGLE_CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.app.created';
  export const CALENDAR_SUMMARY = 'Canvas';
  export const CALENDAR_DESCRIPTION_MARKER = 'Created by open-canvas';
  export const DEFAULT_REMINDERS_MINUTES: readonly number[] = [10080, 1440, 360, 60];
  export const MAX_REMINDERS = 5;
  export const MAX_REMINDER_MINUTES = 40320;
  export const ALL_DAY_REMINDER_MINUTES = 900;
  export const DEFAULT_WINDOW_WEEKS = 4;
  export const MIN_WINDOW_WEEKS = 1;
  export const MAX_WINDOW_WEEKS = 8;
  export const SYNC_THROTTLE_MS = 30 * 60 * 1000;
  export function isGoogleConfigured(): boolean;
  ```
- Produces (`wxt.config.ts`): `buildManifest({ mode })` adds `'identity'` to `permissions`, adds fixed Base64 DER RSA public `key` only when `mode === 'development'`, and registers `hooks['entrypoints:found']` to drop `info.name === 'google-spike'` outside `'development'`.

- [ ] **Step 1: Update `tests/unit/manifest.test.ts` with failing assertions**
  ```ts
  expect(prod.permissions?.sort()).toEqual(['activeTab', 'identity', 'scripting', 'sidePanel', 'storage']);
  expect(prod.key).toBeUndefined();
  expect((prod as Record<string, unknown>).oauth2).toBeUndefined();
  expect(dev.key).toMatch(/^[A-Za-z0-9+/=]{100,}$/);
  expect(dev.permissions).toContain('identity');
  ```
- [ ] **Step 2: Run** `pnpm test tests/unit/manifest.test.ts`. Expected: FAIL (`identity` missing; `dev.key` undefined).
- [ ] **Step 3: Implement `src/lib/calendar/config.ts` and update `wxt.config.ts`**
  Generate a one-time 2048-bit RSA public key (SubjectPublicKeyInfo DER, Base64, no PEM headers; discard private key) as `DEV_MANIFEST_KEY` in `wxt.config.ts`, attach `key: DEV_MANIFEST_KEY` only in `mode === 'development'`, and compute its 32-char Chrome extension ID (`a`–`p` hex of first 16 bytes of SHA-256 of DER) for the setup guide. Add `hooks: { 'entrypoints:found': (wxt, infos) => { ... } }` stripping `'google-spike'` when `wxt.config.mode !== 'development'`.
- [ ] **Step 4: Write `docs/google-cloud-setup.md`**
  Step-by-step for the author: create Google Cloud project, enable Google Calendar API, configure External OAuth consent screen with `https://www.googleapis.com/auth/calendar.app.created` (note to record whether Google classifies it as sensitive) and up to 100 test users, create a **Web application** OAuth client with dev redirect URI `https://<dev-extension-id>.chromiumapp.org/` (plus note for Web Store redirect URI before release), paste client ID into `src/lib/calendar/config.ts` (or `.env.local` as `VITE_GOOGLE_CLIENT_ID`), and open `chrome-extension://<dev-extension-id>/google-spike.html` in the dev build.
- [ ] **Step 5: Verify** `pnpm test tests/unit/manifest.test.ts && pnpm typecheck && pnpm build && pnpm build:dev`. Expected: PASS; `.output/chrome-mv3/manifest.json` has `"identity"` and NO `"key"`, `"oauth2"`, or `"<all_urls>"`; `.output/chrome-mv3-dev/manifest.json` has `"key"`.
- [ ] **Step 6: Commit** `git add wxt.config.ts src/lib/calendar/config.ts docs/google-cloud-setup.md tests/unit/manifest.test.ts && git commit -m "feat: add identity permission, dev manifest key and Google Cloud setup guide"`

---

### Task 2: Dev-only real-Google spike page
Route: gemini — no trigger

**Files:**
- Create: `src/lib/dev/google-spike.ts`, `src/entrypoints/google-spike/index.html`, `src/entrypoints/google-spike/main.ts`, `tests/unit/dev/google-spike.test.ts`
- Modify: `src/lib/messages.ts`, `src/entrypoints/background.ts`

**Interfaces:**
- Consumes: `GOOGLE_CLIENT_ID`, `GOOGLE_CALENDAR_SCOPE`, `CALENDAR_DESCRIPTION_MARKER` from `src/lib/calendar/config.ts`.
- Produces (`src/lib/messages.ts`): adds `| { type: 'oc/run-google-spike' }` (dev only; reply: `SpikeReport`).
- Produces (`src/lib/dev/google-spike.ts`):
  ```ts
  export interface SpikeStepResult { step: string; ok: boolean; status?: number; detail: unknown; }
  export interface SpikeReport {
    scope: string; redirectUri: string; startedAt: string; finishedAt: string;
    ok: boolean; steps: SpikeStepResult[];
  }
  export interface SpikeDeps {
    launchWebAuthFlow: typeof browser.identity.launchWebAuthFlow;
    getRedirectURL: typeof browser.identity.getRedirectURL;
    fetch: typeof globalThis.fetch;
    clientId: string;
    scope?: string;
  }
  export function runGoogleSpike(deps?: Partial<SpikeDeps>): Promise<SpikeReport>;
  ```

- [ ] **Step 1: Write failing tests in `tests/unit/dev/google-spike.test.ts`**
  ```ts
  test('fails early when clientId is empty without calling launchWebAuthFlow', async () => {
    const report = await runGoogleSpike({ clientId: '', launchWebAuthFlow });
    expect(report.ok).toBe(false);
    expect(launchWebAuthFlow).not.toHaveBeenCalled();
  });
  test('runs all 11 probes in order and cleans up created calendar', async () => {
    // Expect steps: interactive-auth, create-calendar, get-calendar, list-calendars,
    // insert-event (base32hex id, checks creator?.email), duplicate-insert-409 (status 409 => ok:true),
    // delete-and-list-show-deleted (records status & extendedProperties), uncancel-by-update (PUT confirmed),
    // email-probes (/oauth2/v2/userinfo & /calendars/primary), delete-calendar, silent-renewal (prompt=none)
    expect(report.ok).toBe(true);
    expect(report.steps.map((s) => s.step)).toEqual([
      'interactive-auth', 'create-calendar', 'get-calendar', 'list-calendars',
      'insert-event', 'duplicate-insert-409', 'delete-and-list-show-deleted',
      'uncancel-by-update', 'email-probes', 'delete-calendar', 'silent-renewal',
    ]);
  });
  test('still attempts DELETE /calendars/{id} in finally when a mid-spike probe fails', async () => { /* ... */ });
  ```
- [ ] **Step 2: Run** `pnpm test tests/unit/dev/google-spike.test.ts`. Expected: FAIL (`google-spike.ts` missing).
- [ ] **Step 3: Implement `src/lib/dev/google-spike.ts`, `src/entrypoints/google-spike/{index.html,main.ts}`, and dev-only background handler**
  Inside `background.ts`'s `if (import.meta.env.MODE === 'development')` block, handle `oc/run-google-spike` (when `!sender.tab`) by dynamically importing `../lib/dev/google-spike` and replying with `await runGoogleSpike()` — running from the service worker simultaneously tests CORS without extra host permissions. Never include raw `access_token` in `SpikeReport`. The unlisted page renders **Run Google Calendar spike** and **Copy JSON report** buttons.
- [ ] **Step 4: Verify** `pnpm test tests/unit/dev/google-spike.test.ts && pnpm typecheck && pnpm build && pnpm build:dev`. Expected: PASS; `.output/chrome-mv3-dev/google-spike.html` exists; `.output/chrome-mv3/google-spike.html` does NOT exist.
- [ ] **Step 5: Commit** `git add src/lib/messages.ts src/lib/dev/google-spike.ts src/entrypoints/google-spike/ src/entrypoints/background.ts tests/unit/dev/google-spike.test.ts && git commit -m "feat: add dev-only Google Calendar API spike page"`

---

> **Spike Handoff Gate (after Task 2):**
> - **Author action:** Follow `docs/google-cloud-setup.md`, paste `GOOGLE_CLIENT_ID`, run `pnpm build:dev`, load `.output/chrome-mv3-dev`, open `chrome-extension://<dev-id>/google-spike.html`, click **Run Google Calendar spike**, and paste the JSON report back.
> - **Can proceed immediately against mocks (no spike dependency):** **Tasks 3, 4, 5, 6, and 7** (Canvas data layer, storage/locking, pure event-id & mapper, pure reconcile diff, content-script snapshot gatherer).
> - **Blocked until spike results return:** **Tasks 8, 9, and 10** (Google OAuth, Google Calendar REST client, background sync orchestrator — depend on confirmed scope, email lookup path, `showDeleted`/un-cancel behavior, and service-worker CORS) and **Task 13** (publishing docs naming the confirmed scope). **Tasks 11 and 12** (UI) follow Task 10.

---

### Task 3: Extend Canvas data layer for calendar sync
Route: gemini — no trigger

**Files:**
- Modify: `src/lib/canvas/api.ts`, `src/lib/canvas/types.ts`, `src/lib/canvas/endpoints.ts`, `tests/fixtures/canvas/planner_items.json`, `tests/unit/canvas/api.test.ts`, `tests/unit/canvas/endpoints.test.ts`

**Interfaces:**
- Produces (`src/lib/canvas/api.ts`):
  ```ts
  export async function canvasGetAll<T>(
    path: string,
    maxPages?: number,
    options?: { throwOnTruncated?: boolean },
  ): Promise<T[]>;
  ```
- Produces (`src/lib/canvas/types.ts`):
  ```ts
  export type PlannableType =
    | 'assignment' | 'quiz' | 'discussion_topic' | 'calendar_event'
    | 'announcement' | 'planner_note' | 'other';
  export interface UpcomingItem {
    id: string;
    plannableType: PlannableType;
    courseId: string | null;
    title: string;
    dueAt: string | null;
    startAt: string | null;
    endAt: string | null;
    allDay: boolean;
    location: string | null;
    isGraded: boolean;
    url: string;
    done: boolean;
    missing: boolean;
  }
  export interface ActiveCourse { courseId: string; name: string; courseCode: string; }
  ```
- Produces (`src/lib/canvas/endpoints.ts`):
  ```ts
  export interface UpcomingItemsOptions { to?: Date; bypassCache?: boolean; strict?: boolean; }
  export function getUpcomingItems(from: Date, options?: UpcomingItemsOptions): Promise<UpcomingItem[]>;
  export function getActiveCourses(options?: { bypassCache?: boolean; strict?: boolean }): Promise<ActiveCourse[]>;
  ```

- [ ] **Step 1: Add failing tests in `tests/unit/canvas/api.test.ts` and `tests/unit/canvas/endpoints.test.ts`**
  In `api.test.ts`:
  ```ts
  test('throws CanvasApiError("truncated") when throwOnTruncated is true and next remains after maxPages', async () => {
    // 3 linked pages, maxPages = 2, { throwOnTruncated: true }
    await expect(api.canvasGetAll('/api/v1/a', 2, { throwOnTruncated: true }))
      .rejects.toMatchObject({ name: 'CanvasApiError', status: 0, message: 'truncated' });
  });
  ```
  In `endpoints.test.ts` (extending `planner_items.json` with calendar event `start_at`/`end_at`/`all_day`/`location_name`, a graded `discussion_topic` with `plannable.assignment_id`, an ungraded `discussion_topic`, and a `planner_note`):
  - Update existing `UpcomingItem` `toEqual` assertions with the new fields while keeping `done: true` on `announcement` and `calendar_event` for Project 1 `cards/format.ts` compatibility.
  - Assert graded discussion has `isGraded: true`, ungraded discussion (`submissions: false`, no `assignment_id`) has `isGraded: false`, and calendar event preserves `startAt`, `endAt`, `allDay`, `location`.
  - Assert `getUpcomingItems(from, { to, bypassCache: true, strict: true })` sends `end_date=${to.toISOString()}`, skips `cached()`, passes `{ throwOnTruncated: true }`, and preserves the default path/cache key (`planner:YYYY-MM-DD`) when `options` is omitted.
  - Assert `getActiveCourses()` calls `/api/v1/courses?enrollment_state=active&per_page=100`, caches `'active_courses'` for 10 min (skipping cache when `bypassCache: true`), and drops malformed rows.
- [ ] **Step 2: Run** `pnpm test tests/unit/canvas/api.test.ts tests/unit/canvas/endpoints.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement changes in `src/lib/canvas/api.ts`, `types.ts`, and `endpoints.ts`**
  In `mapUpcomingItem`: map `plannable_type` to `PlannableType` (fallback `'other'`); extract `startAt` (`plannable.start_at`), `endAt` (`plannable.end_at`), `allDay` (`plannable.all_day === true`), `location` (`plannable.location_name` trimmed, fallback `plannable.location_address`, else `null`); set `isGraded` to `true` for `assignment`/`quiz`, for `discussion_topic` when `raw.plannable.assignment_id != null || isRecord(raw.submissions)`, else `false`. Keep the existing `done` formula unchanged.
- [ ] **Step 4: Verify** `pnpm test tests/unit/canvas/ tests/unit/content/format.test.ts && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/canvas/ tests/fixtures/canvas/planner_items.json tests/unit/canvas/ && git commit -m "feat: extend Canvas data layer for calendar sync snapshots"`

---

### Task 4: Calendar settings, sync bookkeeping store & named Web Locks
Route: claude — concurrency/locking

**Files:**
- Modify: `src/lib/storage/lock.ts`, `tests/unit/storage/lock.test.ts`
- Create: `src/lib/storage/calendar-store.ts`, `tests/unit/storage/calendar-store.test.ts`

**Interfaces:**
- Consumes: `SettingsTooLargeError` (`src/lib/storage/settings.ts`); `ActiveCourse` (`src/lib/canvas/types.ts`); reminder/window constants (`src/lib/calendar/config.ts`).
- Produces (`src/lib/storage/lock.ts`):
  ```ts
  export function withNamedLock<T>(name: string, fn: () => Promise<T>): Promise<T>;
  export function withStorageLock<T>(fn: () => Promise<T>): Promise<T>; // delegates to withNamedLock('oc-storage', fn)
  ```
- Produces (`src/lib/storage/calendar-store.ts`):
  ```ts
  export const CALENDAR_SYNC_LOCK = 'oc-calendar-sync';
  export function courseKey(origin: string, courseId: string): string; // `${origin}|${courseId}`
  export function sourceKey(origin: string, userId: string): string;   // `${origin}|${userId}`

  export interface CalendarSettings {
    remindersMinutes: number[];
    windowWeeks: number;
    disabledCourses: Record<string, true>;
  }
  export const DEFAULT_CALENDAR_SETTINGS: CalendarSettings; // reminders [10080, 1440, 360, 60], windowWeeks 4, disabledCourses {}

  export type CalendarSyncStatus =
    | 'disconnected' | 'idle' | 'syncing' | 'reconnect' | 'workspace-blocked' | 'error';
  export type CalendarNotice = 'calendar-recreated' | null;
  export interface SourceSyncRecord { at: number; eventCount: number; }
  export interface CalendarState {
    connected: boolean;
    accountEmail: string | null;
    status: CalendarSyncStatus;
    notice: CalendarNotice;
    lastError: string | null;
    lastSyncAt: number | null;
    lastEventCount: number;
    lastSyncBySource: Record<string, SourceSyncRecord>;
    coursesByOrigin: Record<string, ActiveCourse[]>;
    deletedByExtension: Record<string, number>;
  }
  export const DEFAULT_CALENDAR_STATE: CalendarState;

  export function getCalendarSettings(): Promise<CalendarSettings>;
  export function updateCalendarSettings(patch: Partial<CalendarSettings>): Promise<CalendarSettings>;
  export function getSyncedCalendarId(): Promise<string | null>;
  export function setSyncedCalendarId(calendarId: string | null): Promise<void>;
  export function getCalendarState(): Promise<CalendarState>;
  export function updateCalendarState(
    updater: Partial<CalendarState> | ((prev: CalendarState) => CalendarState),
  ): Promise<CalendarState>;
  export function watchCalendar(cb: (settings: CalendarSettings, state: CalendarState) => void): () => void;
  ```

- [ ] **Step 1: Write failing tests in `tests/unit/storage/lock.test.ts` and `tests/unit/storage/calendar-store.test.ts`**
  ```ts
  // lock.test.ts:
  test('withNamedLock serializes same-name callers without blocking distinct lock names', async () => {
    // Holding 'oc-calendar-sync' must allow inner withStorageLock('oc-storage') to complete without deadlocking.
  });
  // calendar-store.test.ts:
  test('returns pinned defaults', async () => {
    expect(await getCalendarSettings()).toEqual({
      remindersMinutes: [10080, 1440, 360, 60], windowWeeks: 4, disabledCourses: {},
    });
    expect(await getCalendarState()).toMatchObject({ connected: false, status: 'disconnected' });
  });
  test('sanitizes remindersMinutes (max 5, 0..40320, deduped, sorted desc; empty [] allowed)', async () => {
    const next = await updateCalendarSettings({ remindersMinutes: [-5, 60, 60, 40321, 40320, 1440, 360, 10080, 30] });
    expect(next.remindersMinutes).toEqual([40320, 10080, 1440, 360, 60]);
    expect((await updateCalendarSettings({ remindersMinutes: [] })).remindersMinutes).toEqual([]);
  });
  test('clamps windowWeeks to 1..8, validates origin|courseId keys, guards 8000-byte sync limit', async () => {
    expect((await updateCalendarSettings({ windowWeeks: 0 })).windowWeeks).toBe(1);
    expect((await updateCalendarSettings({ windowWeeks: 12 })).windowWeeks).toBe(8);
    // Oversized disabledCourses rejects with SettingsTooLargeError; malformed keys dropped.
  });
  test('stores calendarId under its own sync key, serializes concurrent state updates, and fires watchCalendar', async () => { /* ... */ });
  ```
- [ ] **Step 2: Run** `pnpm test tests/unit/storage/lock.test.ts tests/unit/storage/calendar-store.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `withNamedLock` in `src/lib/storage/lock.ts` and `src/lib/storage/calendar-store.ts`**
  Use a `Map<string, Promise<unknown>>` fallback in `lock.ts` when `navigator.locks` is absent so distinct lock names never block each other. In `calendar-store.ts`, store `calendarSettings` and `calendarId` under separate `browser.storage.sync` keys (8,000-byte `TextEncoder` check) and `calendarState` under `browser.storage.local`, serializing all writes through `withStorageLock`.
- [ ] **Step 4: Verify** `pnpm test tests/unit/storage/ && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/storage/lock.ts src/lib/storage/calendar-store.ts tests/unit/storage/lock.test.ts tests/unit/storage/calendar-store.test.ts && git commit -m "feat: add named Web Locks and calendar settings/state storage"`

---

### Task 5: Pure event ID derivation and Canvas item → Google Event mapper
Route: gemini — no trigger

**Files:**
- Create: `src/lib/calendar/event-id.ts`, `src/lib/calendar/mapper.ts`
- Test: `tests/unit/calendar/event-id.test.ts`, `tests/unit/calendar/mapper.test.ts`

**Interfaces:**
- Consumes: `UpcomingItem`, `ActiveCourse` (`src/lib/canvas/types.ts`); `courseKey` (`src/lib/storage/calendar-store.ts`); `ALL_DAY_REMINDER_MINUTES` (`src/lib/calendar/config.ts`).
- Produces (`src/lib/calendar/event-id.ts`):
  ```ts
  export function toBase32Hex(bytes: Uint8Array): string;
  export function deriveEventId(
    origin: string, userId: string, itemType: string, itemId: string,
  ): Promise<string>; // 'oc' + lowercase base32hex(SHA-256) => 54 chars matching /^[0-9a-v]{5,1024}$/
  ```
- Produces (`src/lib/calendar/mapper.ts`):
  ```ts
  export type GoogleEventTime = { dateTime: string } | { date: string };
  export interface GoogleReminderOverride { method: 'popup'; minutes: number; }
  export interface GoogleExtendedPrivate {
    ocOrigin: string; ocUserId: string; ocItemType: string; ocItemId: string;
  }
  export interface GoogleEventBody {
    summary: string;
    description: string;
    location?: string;
    start: GoogleEventTime;
    end: GoogleEventTime;
    reminders: { useDefault: false; overrides: GoogleReminderOverride[] };
    source?: { title: string; url: string };
    extendedProperties: { private: GoogleExtendedPrivate };
  }
  export interface MapItemInput {
    item: UpcomingItem;
    course: ActiveCourse | null;
    origin: string;
    userId: string;
    remindersMinutes: readonly number[];
  }
  export function computeSyncWindow(now: Date, windowWeeks: number): { start: Date; end: Date };
  export function isSyncableItem(
    item: UpcomingItem,
    activeCourseIds: ReadonlySet<string>,
    disabledCourses: Readonly<Record<string, true>>,
    origin: string,
  ): boolean;
  export function mapItemToEventBody(input: MapItemInput): GoogleEventBody;
  export function eventStartMs(start: GoogleEventTime): number;
  export function eventEndMs(end: GoogleEventTime): number;
  ```

- [ ] **Step 1: Write failing tests in `tests/unit/calendar/event-id.test.ts` and `tests/unit/calendar/mapper.test.ts`**
  ```ts
  // event-id.test.ts:
  test('derives deterministic lowercase base32hex id within Google rules and separates components', async () => {
    const id1 = await deriveEventId('https://a.instructure.com', '42', 'assignment', '5001');
    expect(id1).toMatch(/^[0-9a-v]{5,1024}$/);
    expect(await deriveEventId('https://a.instructure.com', '42', 'assignment', '5001')).toBe(id1);
    expect(await deriveEventId('https://a.instructure.com', '42', 'assignment', '5002')).not.toBe(id1);
    expect(await deriveEventId('https://a.instructure.com', '4', '2assignment', '5001')).not.toBe(id1);
  });
  // mapper.test.ts:
  test('computeSyncWindow starts at local 00:00:00.000 today and spans N weeks', () => { /* ... */ });
  test('isSyncableItem keeps assignments, quizzes, graded discussions, active course & personal calendar events; drops ungraded discussions, announcements, planner_note, undated, inactive/disabled courses', () => { /* ... */ });
  test('maps timed assignment starting at dueAt (+30 min end) with course prefix, Canvas link, source, private props and [10080, 1440, 360, 60] popup reminders', () => { /* ... */ });
  test('maps calendar_event with real start/end, location, no prefix for personal events, and ignores Project 1 done=true', () => {
    expect(body.summary).toBe('Office hours'); // no "✓ " prefix
    expect(body.reminders.overrides).toHaveLength(4);
  });
  test('maps all-day calendar_event to YYYY-MM-DD start, exclusive next-day end, and single 900-min (9:00 day-before) reminder', () => {
    expect(body.start).toEqual({ date: '2026-12-10' });
    expect(body.end).toEqual({ date: '2026-12-11' });
    expect(body.reminders).toEqual({ useDefault: false, overrides: [{ method: 'popup', minutes: 900 }] });
  });
  test('maps done coursework with "✓ " prefix and empty reminders, and restores both when not done', () => { /* ... */ });
  ```
- [ ] **Step 2: Run** `pnpm test tests/unit/calendar/event-id.test.ts tests/unit/calendar/mapper.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `src/lib/calendar/event-id.ts` and `src/lib/calendar/mapper.ts`**
  `event-id.ts` hashes `${origin}\0${userId}\0${itemType}\0${itemId}` with `crypto.subtle.digest('SHA-256', ...)` and encodes with RFC 4648 base32hex alphabet `'0123456789abcdefghijklmnopqrstuv'` (no padding). In `mapper.ts`, only apply `item.done` to coursework (`assignment`, `quiz`, `discussion_topic`), never `calendar_event`; due-time items use a 30-minute duration starting at `dueAt`; course prefix uses `course.courseCode || course.name`; omit `source` when `item.url === '#'`; for all-day events, parse date-only prefix or local calendar day and set exclusive `end.date` to the next day (or day after `endAt` if multi-day).
- [ ] **Step 4: Verify** `pnpm test tests/unit/calendar/event-id.test.ts tests/unit/calendar/mapper.test.ts && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/calendar/event-id.ts src/lib/calendar/mapper.ts tests/unit/calendar/event-id.test.ts tests/unit/calendar/mapper.test.ts && git commit -m "feat: add pure event-id derivation and Canvas-to-Google event mapper"`

---

### Task 6: Pure reconcile diff engine
Route: claude — deleting user data (reconcile deletes)

**Files:**
- Create: `src/lib/calendar/reconcile.ts`
- Test: `tests/unit/calendar/reconcile.test.ts`

**Interfaces:**
- Consumes: `GoogleEventBody`, `eventStartMs`, `eventEndMs` (`src/lib/calendar/mapper.ts`).
- Produces (`src/lib/calendar/reconcile.ts`):
  ```ts
  export interface DesiredEvent { id: string; body: GoogleEventBody; }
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
    snapshotComplete: boolean;
    desired: readonly DesiredEvent[];
    existing: readonly ExistingGoogleEvent[];
    deletedByExtension: Readonly<Record<string, number>>;
  }
  export type ReconcileOp =
    | { kind: 'insert'; id: string; body: GoogleEventBody }
    | { kind: 'update'; id: string; body: GoogleEventBody; uncancel: boolean }
    | { kind: 'delete'; id: string; endTimeMs: number };
  export interface ReconcilePlan { ops: ReconcileOp[]; pruneDeletedIds: string[]; }
  export function computeReconcilePlan(input: ReconcileInput): ReconcilePlan;
  ```

- [ ] **Step 1: Write failing tests in `tests/unit/calendar/reconcile.test.ts`**
  Named tests with concrete assertions:
  - `'emits insert for desired events missing from existing list'`
  - `'emits no-op when synced fields match (including equivalent timezone offsets and reordered reminders)'`
  - `'emits update (uncancel: false) when due date, title, description, location, reminders, done state, or user Google edit differs'`
  - `'emits delete with endTimeMs for future owned event absent from a complete snapshot (deleted, moved past window, or course disabled)'`
  - `'never emits delete when snapshotComplete is false'` -> `ops.filter(o => o.kind === 'delete')` is `[]`
  - `'keeps user-deleted cancelled event deleted (no-op) when id is absent from deletedByExtension, even with sparse cancelled fields'`
  - `'un-cancels extension-deleted cancelled event via update (uncancel: true) when id is in deletedByExtension'`
  - `'never touches events from other Canvas origins, other Canvas users, or events without extension properties'`
  - `'never updates or deletes existing events whose Google start is already < now'`
  - `'returns past deletedByExtension ids in pruneDeletedIds while keeping future ids'`
- [ ] **Step 2: Run** `pnpm test tests/unit/calendar/reconcile.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `computeReconcilePlan` in `src/lib/calendar/reconcile.ts`**
  Index `existing` by `event.id` first so sparse cancelled events match by ID regardless of missing `extendedProperties`. Check ownership on non-cancelled events via `extendedProperties?.private?.ocOrigin === origin && ocUserId === userId`. Compare `start`/`end` dateTimes by epoch ms (dates by exact string) and reminder overrides sorted by `minutes`. Guard every update and delete with `startMs >= nowMs`, and guard every delete with `snapshotComplete === true`.
- [ ] **Step 4: Verify** `pnpm test tests/unit/calendar/reconcile.test.ts && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/calendar/reconcile.ts tests/unit/calendar/reconcile.test.ts && git commit -m "feat: add pure calendar reconcile diff engine"`

---

### Task 7: Content script snapshot builder & sync trigger
Route: gemini — no trigger

**Files:**
- Modify: `src/lib/messages.ts`, `src/entrypoints/canvas.content/index.ts`
- Create: `src/content/calendar-sync.ts`, `tests/unit/content/calendar-sync.test.ts`

**Interfaces:**
- Consumes: `getSelfId` (`src/lib/canvas/self.ts`); `getActiveCourses`, `getUpcomingItems` (`src/lib/canvas/endpoints.ts`); `isCanvasDocument` (`src/lib/canvas/detect.ts`); `computeSyncWindow` (`src/lib/calendar/mapper.ts`); `SYNC_THROTTLE_MS` (`src/lib/calendar/config.ts`); `getCalendarSettings`, `getCalendarState`, `sourceKey` (`src/lib/storage/calendar-store.ts`).
- Produces (`src/lib/messages.ts`):
  ```ts
  export interface CanvasSnapshot {
    origin: string; userId: string; fetchedAt: number;
    windowStartIso: string; windowEndIso: string;
    courses: ActiveCourse[]; items: UpcomingItem[];
  }
  export type SnapshotReply =
    | { ok: true; snapshot: CanvasSnapshot }
    | { ok: false; reason: 'not-canvas' | 'fetch-failed' };
  export type CalendarErrorReason =
    | 'disconnected' | 'reconnect' | 'workspace-blocked'
    | 'no-canvas-tab' | 'not-configured' | 'cancelled' | 'error';
  export type CalendarActionResult =
    | { ok: true; eventCount?: number; email?: string | null }
    | { ok: false; reason: CalendarErrorReason };

  // Additions to OcMessage:
  // | { type: 'oc/calendar-snapshot'; snapshot: CanvasSnapshot; trigger: 'auto' }
  // | { type: 'oc/calendar-request-snapshot'; bypassCache: boolean } // reply: SnapshotReply
  // | { type: 'oc/calendar-connect' }                                // reply: CalendarActionResult
  // | { type: 'oc/calendar-disconnect'; deleteCalendar: boolean }    // reply: CalendarActionResult
  // | { type: 'oc/calendar-sync-now' }                               // reply: CalendarActionResult
  // | { type: 'oc/calendar-settings-changed' }                       // reply: CalendarActionResult
  // | { type: 'oc/calendar-has-canvas-tab' }                         // reply: { hasCanvasTab: boolean }
  ```
- Produces (`src/content/calendar-sync.ts`):
  ```ts
  export function gatherCanvasSnapshot(options: {
    windowWeeks: number; bypassCache: boolean; now?: Date;
  }): Promise<CanvasSnapshot>;
  export function startCalendarSync(doc?: Document, win?: Window): () => void;
  ```

- [ ] **Step 1: Write failing tests in `tests/unit/content/calendar-sync.test.ts`**
  - `'gatherCanvasSnapshot fetches selfId, activeCourses and planner items with strict=true and returns complete snapshot'`
  - `'never sends oc/calendar-snapshot when any Canvas fetch fails or throws truncated'` -> mock `getUpcomingItems` rejecting with `CanvasApiError(0, 'truncated')`; assert `sendMessage` not called.
  - `'auto-syncs after page load when connected and last sync for origin|userId is older than 30 min'` -> asserts `oc/calendar-snapshot` with `trigger: 'auto'`.
  - `'skips auto-sync when disconnected or last sync for origin|userId is within 30 min'`
  - `'replies to oc/calendar-request-snapshot with { ok: true, snapshot } using bypassCache on Canvas docs, and { ok: false, reason: "not-canvas" | "fetch-failed" } otherwise'`
- [ ] **Step 2: Run** `pnpm test tests/unit/content/calendar-sync.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `src/lib/messages.ts` additions, `src/content/calendar-sync.ts`, and wire into `src/entrypoints/canvas.content/index.ts`**
  In `canvas.content/index.ts`, schedule `startCalendarSync(document, window)` after the `load` event (or deferred `setTimeout(..., 0)` if `readyState === 'complete'`) only when `isCanvasDocument(document)` is true (already gated against quizzes/LockDown). Never block theming or dashboard startup.
- [ ] **Step 4: Verify** `pnpm test tests/unit/content/calendar-sync.test.ts && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/messages.ts src/content/calendar-sync.ts src/entrypoints/canvas.content/index.ts tests/unit/content/calendar-sync.test.ts && git commit -m "feat: add content-script Canvas snapshot builder and post-load sync trigger"`

---

### Task 8: Google OAuth & session token module *(depends on Task 2 spike results)*
Route: claude — access/token handling

**Files:**
- Create: `src/lib/calendar/google-auth.ts`
- Test: `tests/unit/calendar/google-auth.test.ts`

**Interfaces:**
- Consumes: `GOOGLE_CLIENT_ID`, `GOOGLE_CALENDAR_SCOPE`, `isGoogleConfigured` (`src/lib/calendar/config.ts` — update `GOOGLE_CALENDAR_SCOPE` first if the Task 2 spike required a fallback or `email` scope).
- Produces (`src/lib/calendar/google-auth.ts` — isolated in one module so implicit flow can be swapped later):
  ```ts
  export type GoogleAuthErrorCode =
    | 'not-configured' | 'cancelled' | 'workspace-blocked' | 'reconnect-required' | 'failed';
  export class GoogleAuthError extends Error {
    constructor(public readonly code: GoogleAuthErrorCode, message: string);
  }
  export interface SessionToken { accessToken: string; expiresAt: number; }
  export function connectGoogle(now?: () => number): Promise<SessionToken>;
  export function getValidAccessToken(loginHint?: string | null, now?: () => number): Promise<string>;
  export function clearSessionToken(): Promise<void>;
  export function revokeGoogleToken(token?: string | null): Promise<void>;
  ```

- [ ] **Step 1: Write failing tests in `tests/unit/calendar/google-auth.test.ts`**
  - `'connectGoogle runs interactive launchWebAuthFlow with prompt=select_account, validates state, and stores token ONLY in storage.session'` -> asserts `storage.local` and `storage.sync` contain no token.
  - `'connectGoogle rejects mismatched OAuth state with GoogleAuthError("failed")'`
  - `'connectGoogle classifies Workspace admin blocks (admin_policy_enforced / org_internal / admin access_denied) as workspace-blocked and user close as cancelled'`
  - `'getValidAccessToken returns cached session token while >60s before expiry without calling launchWebAuthFlow'`
  - `'getValidAccessToken silently renews (interactive: false, prompt=none, login_hint) when missing or within 60s of expiry'`
  - `'getValidAccessToken clears session token and throws reconnect-required without ever opening interactive login when silent renewal fails'`
  - `'revokeGoogleToken POSTs to https://oauth2.googleapis.com/revoke and clears storage.session even if fetch rejects'`
- [ ] **Step 2: Run** `pnpm test tests/unit/calendar/google-auth.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `src/lib/calendar/google-auth.ts`**
  Keep OAuth URL building, `crypto.getRandomValues` `state` check, fragment parsing, Workspace-block classification, `browser.storage.session` (`googleAuthToken` key), silent renewal, and revocation isolated in this module. Never log or embed access tokens in error messages.
- [ ] **Step 4: Verify** `pnpm test tests/unit/calendar/google-auth.test.ts && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/calendar/google-auth.ts tests/unit/calendar/google-auth.test.ts && git commit -m "feat: add isolated Google OAuth and session-token module"`

---

### Task 9: Google Calendar REST API client *(depends on Task 2 spike results)*
Route: gemini — no trigger

**Files:**
- Create: `src/lib/calendar/google-api.ts`
- Test: `tests/unit/calendar/google-api.test.ts`

**Interfaces:**
- Consumes: `GoogleEventBody` (`src/lib/calendar/mapper.ts`); `ExistingGoogleEvent` (`src/lib/calendar/reconcile.ts`).
- Produces (`src/lib/calendar/google-api.ts`):
  ```ts
  export class GoogleApiError extends Error {
    constructor(public readonly status: number, public readonly reason: string, message: string);
  }
  export interface GoogleCalendar { id: string; summary: string; description?: string; timeZone?: string; }
  export interface GoogleApiOptions { sleep?: (ms: number) => Promise<void>; random?: () => number; }
  export function getCalendar(token: string, calendarId: string, opts?: GoogleApiOptions): Promise<GoogleCalendar | null>;
  export function findCalendarByMarker(token: string, marker: string, opts?: GoogleApiOptions): Promise<GoogleCalendar | null>;
  export function createCalendar(token: string, summary: string, description: string, timeZone: string, opts?: GoogleApiOptions): Promise<GoogleCalendar>;
  export function deleteCalendar(token: string, calendarId: string, opts?: GoogleApiOptions): Promise<void>;
  export function listEventsInWindow(token: string, calendarId: string, timeMinIso: string, timeMaxIso: string, opts?: GoogleApiOptions): Promise<ExistingGoogleEvent[]>;
  export function insertEvent(token: string, calendarId: string, id: string, body: GoogleEventBody, opts?: GoogleApiOptions): Promise<'created' | 'conflict'>;
  export function updateEvent(token: string, calendarId: string, id: string, body: GoogleEventBody, opts?: GoogleApiOptions): Promise<void>;
  export function deleteEvent(token: string, calendarId: string, id: string, opts?: GoogleApiOptions): Promise<void>;
  export function fetchAccountEmail(token: string, opts?: GoogleApiOptions): Promise<string | null>;
  export function runWithConcurrency<T>(tasks: readonly (() => Promise<T>)[], limit?: number): Promise<T[]>;
  ```

- [ ] **Step 1: Write failing tests in `tests/unit/calendar/google-api.test.ts`**
  - `'insertEvent returns "created" on 200 and "conflict" on 409 without throwing'`
  - `'updateEvent sends PUT with status: "confirmed" (supports un-cancelling)'`
  - `'deleteEvent and deleteCalendar treat 404 and 410 as success'`
  - `'getCalendar returns null on 404 and throws GoogleApiError on 401'`
  - `'findCalendarByMarker paginates calendarList.list via nextPageToken and matches description marker'`
  - `'listEventsInWindow passes showDeleted=true, singleEvents=false, timeMin, timeMax and follows nextPageToken'`
  - `'retries with exponential backoff on 429 and 403 rateLimitExceeded/userRateLimitExceeded (max 4 attempts, respects Retry-After); does not retry 401 or non-rate-limit 403'`
  - `'runWithConcurrency caps concurrent tasks at limit (default 4) and preserves order'`
  - `'fetchAccountEmail reads email from the spike-confirmed endpoint and returns null if unavailable'`
- [ ] **Step 2: Run** `pnpm test tests/unit/calendar/google-api.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `src/lib/calendar/google-api.ts`**
  Base URL `https://www.googleapis.com/calendar/v3`, `Authorization: Bearer ${token}`. Exponential backoff: `Math.max(retryAfterMs, 500 * 2 ** attempt + jitter(0..250))`. Only add Google host permissions to `wxt.config.ts` if the Task 2 spike proved service-worker CORS requires them.
- [ ] **Step 4: Verify** `pnpm test tests/unit/calendar/google-api.test.ts && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/calendar/google-api.ts tests/unit/calendar/google-api.test.ts && git commit -m "feat: add Google Calendar REST API client with 409 and 429 handling"`

---

### Task 10: Background sync orchestrator & message wiring *(depends on Task 2 spike results)*
Route: claude — deleting user data (calendar delete on disconnect) and concurrency/locking

**Files:**
- Create: `src/lib/calendar/sync-orchestrator.ts`, `tests/unit/calendar/sync-orchestrator.test.ts`
- Modify: `src/entrypoints/background.ts`, `tests/unit/background.test.ts`

**Interfaces:**
- Consumes: `withNamedLock` (`src/lib/storage/lock.ts`); `calendar-store.ts`; `event-id.ts`; `mapper.ts`; `reconcile.ts`; `google-auth.ts`; `google-api.ts`; `listCustomSites` (`src/lib/sites.ts`); `OcMessage`, `CanvasSnapshot`, `SnapshotReply`, `CalendarActionResult` (`src/lib/messages.ts`); `CALENDAR_SUMMARY`, `CALENDAR_DESCRIPTION_MARKER`, `SYNC_THROTTLE_MS` (`src/lib/calendar/config.ts`).
- Produces (`src/lib/calendar/sync-orchestrator.ts`):
  ```ts
  export function connectCalendar(): Promise<CalendarActionResult>;
  export function disconnectCalendar(deleteCalendarFlag: boolean): Promise<CalendarActionResult>;
  export function syncSnapshot(
    snapshot: CanvasSnapshot,
    trigger: 'auto' | 'manual' | 'settings',
    now?: () => Date,
  ): Promise<CalendarActionResult>;
  export function hasOpenCanvasTab(): Promise<boolean>;
  export function requestSyncFromOpenCanvasTabs(
    bypassCache: boolean,
    trigger: 'manual' | 'settings',
  ): Promise<CalendarActionResult>;
  ```

- [ ] **Step 1: Write failing tests in `tests/unit/calendar/sync-orchestrator.test.ts` and `tests/unit/background.test.ts`**
  In `sync-orchestrator.test.ts`:
  - `'connectCalendar checks stored sync calendarId first, then calendarList marker, and creates "Canvas" only if neither exists'`
  - `'connectCalendar persists status="workspace-blocked" when connectGoogle throws workspace-blocked'`
  - `'disconnectCalendar(false) revokes token, clears local state and sync calendarId, and NEVER calls deleteCalendar'`
  - `'disconnectCalendar(true) calls deleteCalendar BEFORE revoking token, then clears account and calendarId'`
  - `'syncSnapshot recreates the Canvas calendar on 404, saves new calendarId, sets notice="calendar-recreated", and finishes sync'`
  - `'syncSnapshot falls back to updateEvent when insertEvent returns "conflict" (409)'`
  - `'syncSnapshot records extension deletes in deletedByExtension, removes un-cancelled ids, and prunes past ids'`
  - `'syncSnapshot retries once via silent renewal on HTTP 401 and sets status="reconnect" without interactive prompt if renewal fails'`
  - `'overlapping auto-syncs from two tabs serialize under oc-calendar-sync lock and the second skips due to 30-min throttle'`
  - `'requestSyncFromOpenCanvasTabs queries manifest hosts + granted custom sites, gathers snapshots via oc/calendar-request-snapshot, and returns no-canvas-tab if none respond'`
  In `background.test.ts`:
  - `'rejects oc/calendar-connect, oc/calendar-disconnect, oc/calendar-sync-now and oc/calendar-settings-changed from content scripts (sender.tab set)'`
  - `'rejects oc/calendar-snapshot when sender.tab URL origin does not match snapshot.origin'`
  - `'routes valid calendar messages to sync-orchestrator and returns replies'`
- [ ] **Step 2: Run** `pnpm test tests/unit/calendar/sync-orchestrator.test.ts tests/unit/background.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `src/lib/calendar/sync-orchestrator.ts` and wire handlers in `src/entrypoints/background.ts`**
  Run `connectCalendar`, `disconnectCalendar`, and `syncSnapshot` under `withNamedLock(CALENDAR_SYNC_LOCK, ...)`. In `syncSnapshot`, apply ops via `runWithConcurrency(..., 4)`, recording every completed delete into `deletedByExtension` even if a later op fails. Update `coursesByOrigin[snapshot.origin]` from `snapshot.courses`. Query open Canvas tabs via `browser.tabs.query({ url: [...manifestHosts, ...(await listCustomSites())] })` (no `tabs` permission) and deduplicate by origin.
- [ ] **Step 4: Verify** `pnpm test tests/unit/calendar/ tests/unit/background.test.ts && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/calendar/sync-orchestrator.ts src/entrypoints/background.ts tests/unit/calendar/sync-orchestrator.test.ts tests/unit/background.test.ts && git commit -m "feat: add background calendar sync orchestrator and message routing"`

---

### Task 11: Side panel Calendar section
Route: gemini — no trigger

**Files:**
- Create: `src/entrypoints/sidepanel/sections/Calendar.tsx`, `tests/unit/sidepanel/Calendar.test.tsx`
- Modify: `src/entrypoints/sidepanel/App.tsx`, `src/lib/strings.ts`, `tests/unit/sidepanel/App.test.tsx`

**Interfaces:**
- Consumes: `getCalendarSettings`, `updateCalendarSettings`, `getCalendarState`, `watchCalendar`, `courseKey` (`src/lib/storage/calendar-store.ts`); `readKnownCourses` (`src/lib/storage/known-courses.ts`); `OcMessage`, `CalendarActionResult` (`src/lib/messages.ts`); `MAX_REMINDERS`, `MAX_REMINDER_MINUTES`, `MIN_WINDOW_WEEKS`, `MAX_WINDOW_WEEKS` (`src/lib/calendar/config.ts`).
- Produces: default export `CalendarSection` (`src/entrypoints/sidepanel/sections/Calendar.tsx`); adds `'calendar'` tab to `TABS` in `src/entrypoints/sidepanel/App.tsx`; adds `t.calendar` and `t.sidepanel.tabs.calendar` in `src/lib/strings.ts`.

- [ ] **Step 1: Write failing tests in `tests/unit/sidepanel/Calendar.test.tsx` and update `tests/unit/sidepanel/App.test.tsx`**
  - In `App.test.tsx`: assert 6 tabs including `t.sidepanel.tabs.calendar` (`'Calendar'`) and switching to it renders the Calendar heading.
  - In `Calendar.test.tsx`:
    - `'renders disconnected explanation (mentions Canvas calendar only) and "Connect Google Calendar" button sending oc/calendar-connect'`
    - `'renders connected email, last synced time + event count, default reminder chips (1 week, 24 hours, 6 hours, 1 hour), 4 weeks window, and course checkboxes'`
    - `'Disconnect opens inline keep-vs-delete choice and sends deleteCalendar: false or true only on explicit choice'`
    - `'enforces Google reminder limits (max 5, max 4 weeks / 40320 min, no duplicates) and triggers oc/calendar-settings-changed'`
    - `'changing Sync ahead (1–8 weeks) or toggling a course saves origin|courseId in disabledCourses and triggers oc/calendar-settings-changed'`
    - `'shows "Open Canvas to sync" when no Canvas tab is open, "Reconnect Google" on status=reconnect, Workspace error copy on status=workspace-blocked, and "Your Canvas calendar was removed; recreated it" on notice=calendar-recreated'`
- [ ] **Step 2: Run** `pnpm test tests/unit/sidepanel/Calendar.test.tsx tests/unit/sidepanel/App.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Add `t.calendar` strings and implement `Calendar.tsx` and `App.tsx`**
  Use the spec's exact strings (`"Connect Google Calendar"`, `"Connected as"`, `"Disconnect"`, `"Sync now"`, `"Reconnect Google"`, `"Your school blocks this app — connect a personal Google account"`, `"Open Canvas to sync"`, `"Your Canvas calendar was removed; recreated it"`). Populate courses from `state.coursesByOrigin` (falling back to `readKnownCourses()` before first sync).
- [ ] **Step 4: Verify** `pnpm test tests/unit/sidepanel/ && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/strings.ts src/entrypoints/sidepanel/App.tsx src/entrypoints/sidepanel/sections/Calendar.tsx tests/unit/sidepanel/App.test.tsx tests/unit/sidepanel/Calendar.test.tsx && git commit -m "feat: add Calendar settings section to side panel"`

---

### Task 12: Popup sync status line & "Sync now" button
Route: gemini — no trigger

**Files:**
- Modify: `src/entrypoints/popup/App.tsx`, `src/lib/strings.ts`, `tests/unit/popup/App.test.tsx`

**Interfaces:**
- Consumes: `getCalendarState`, `watchCalendar` (`src/lib/storage/calendar-store.ts`); `OcMessage`, `CalendarActionResult` (`src/lib/messages.ts`); `t.popup` (`src/lib/strings.ts`).
- Produces: compact Calendar status bar above the footer in `src/entrypoints/popup/App.tsx` (adds no extra `switch`, `combobox`, or initial `alert`).

- [ ] **Step 1: Add failing tests in `tests/unit/popup/App.test.tsx`**
  - `'shows "Synced HH:MM" and "Sync now" button when connected with an open Canvas tab; clicking sends oc/calendar-sync-now'`
  - `'shows "Open Canvas to sync" when connected and no Canvas tab is open'`
  - `'shows "Reconnect Google" button when status is reconnect; clicking sends oc/calendar-connect'`
  - `'shows Workspace blocked message when status is workspace-blocked'`
  - `'hides Sync now and shows no alert when Google Calendar is disconnected'`
- [ ] **Step 2: Run** `pnpm test tests/unit/popup/App.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Update `src/lib/strings.ts` and `src/entrypoints/popup/App.tsx`**
  Load `getCalendarState()`, subscribe via `watchCalendar`, and query `{ type: 'oc/calendar-has-canvas-tab' }` when connected. Render one status line above the footer when connected or in `reconnect`/`workspace-blocked` state with the matching action button (`"Sync now"` / `"Syncing…"` / `"Open Canvas to sync"` / `"Reconnect Google"`).
- [ ] **Step 4: Verify** `pnpm test tests/unit/popup/App.test.tsx && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/strings.ts src/entrypoints/popup/App.tsx tests/unit/popup/App.test.tsx && git commit -m "feat: add calendar sync status and Sync now button to popup"`

---

### Task 13: Publishing prerequisites, Privacy policy, About copy & README *(depends on Task 2 spike results for final scope)*
Route: gemini — no trigger

**Files:**
- Create: `PRIVACY.md`, `docs/google-verification.md`
- Modify: `README.md`, `src/lib/strings.ts`, `tests/unit/sidepanel/App.test.tsx`

**Interfaces:**
- Consumes: confirmed final Google OAuth scope from Task 2 spike & `src/lib/calendar/config.ts`.
- Produces: `PRIVACY.md`, `docs/google-verification.md`, updated `README.md`, updated `t.about.privacy` in `src/lib/strings.ts`.

- [ ] **Step 1: Update `tests/unit/sidepanel/App.test.tsx` for the updated `t.about.privacy` string**
  Update line 76 to assert `screen.getByText(t.about.privacy)` and check that `t.about.privacy` states data is sent to Google Calendar only if connected and never to any server of ours.
- [ ] **Step 2: Run** `pnpm test tests/unit/sidepanel/App.test.tsx`. Expected: FAIL (`t.about.privacy` still has Project 1's wording).
- [ ] **Step 3: Write `PRIVACY.md`, `docs/google-verification.md`, and update `src/lib/strings.ts` and `README.md`**
  - `PRIVACY.md` (suitable for GitHub Pages): exact Canvas and Google data accessed, confirmed scope, direct browser-to-Google transfer only when connected, zero developer servers/analytics/third-party sharing, storage areas (`session`/`local`/`sync`), and how to disconnect and revoke access.
  - `docs/google-verification.md`: copy-pasteable scope justification for Google's verification form, shot-by-shot demo video script/checklist (consent screen with client ID visible, connect, sync, update/done, disconnect), and pre-submission checklist (including the open product-name/trademark item).
  - `README.md`: add **Google Calendar sync** section, update **Privacy** and **Permissions** (`identity`, Google endpoints only when connected), and append the 6 manual release checks from the spec (connect, first sync, move a due date, submit something, delete an event in Google, disconnect).
- [ ] **Step 4: Verify** `pnpm test && pnpm typecheck && pnpm build`. Expected: ALL unit tests PASS, `tsc --noEmit` exits 0, `pnpm build` produces `.output/chrome-mv3` with no `google-spike.html` and no `key` in `manifest.json`.
- [ ] **Step 5: Commit** `git add PRIVACY.md docs/google-verification.md README.md src/lib/strings.ts tests/unit/sidepanel/App.test.tsx && git commit -m "docs: add privacy policy, Google verification materials and Calendar sync README"`
