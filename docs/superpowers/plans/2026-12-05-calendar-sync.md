# open-canvas — Project 2: Google Calendar Sync Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Automatically sync a student's Canvas assignments, quizzes, graded discussions, and Canvas calendar events (course and personal) into a dedicated "Canvas" Google Calendar with customizable reminders, done markers, and OAuth verification readiness.

**Architecture:** Pure modules handle deterministic base32hex event-id derivation, Canvas item → Google Event body mapping, and reconcile diffing from `(snapshot, existingEvents, deletedByExtension)` with zero I/O. The Canvas content script extends Project 1's same-origin data layer to gather snapshots (tracking fetch completeness across pagination caps and empty responses) after page load or on demand, and the background service worker owns isolated Google OAuth, the Google Calendar REST client, Web Locks serialization, and the reconcile orchestrator. The side panel gets a **Calendar** section and the toolbar popup gets a sync status line and **Sync now** button.

**Tech Stack:** Node 22, pnpm, WXT 0.21, TypeScript, React 19, Tailwind 4, Chrome Manifest V3 (`chrome.identity.launchWebAuthFlow`, `chrome.storage.session`/`local`/`sync`, Web Locks), Vitest 5 + happy-dom + `wxt/testing/fake-browser`, @testing-library/react.

**Spec:** `docs/superpowers/specs/2026-12-05-calendar-sync-design.md` (builds on `docs/superpowers/specs/2026-12-03-foundation-design.md`)

## Global Constraints

- Manifest V3, Chrome only. Production permissions are exactly: `activeTab`, `identity`, `scripting`, `sidePanel`, `storage`. Production `host_permissions` stays `["https://*.instructure.com/*"]` and `optional_host_permissions` stays `["https://*/*"]` (no `tabs`, no `<all_urls>`, no `oauth2` block; add Google host permissions only if the Task 2 spike proves service-worker CORS requires them).
- Development builds (`--mode development`) add a fixed manifest `key` (stable extension ID and `https://<id>.chromiumapp.org/` redirect URI) and include the dev-only `google-spike` page. Neither `key` nor `google-spike` may exist in production builds (`pnpm build`).
- Allowed network destinations gain `https://www.googleapis.com/`, `https://accounts.google.com/`, and `https://oauth2.googleapis.com/` — from the background service worker only, and only after the user connects Google. Still no servers, analytics, or accounts of our own.
- Narrowest scope list defined in one constant `GOOGLE_SCOPES` starting with `['https://www.googleapis.com/auth/calendar.app.created']` (add `'email'` if the Task 2 spike shows `calendar.app.created` alone cannot reveal the account email, or adjust to the narrowest working scope and record why).
- Pinned spec values: default reminders `1 week` (`10080` min), `24 hours` (`1440` min), `6 hours` (`360` min), `1 hour` (`60` min); Google limits of at most `5` reminders and at most `4 weeks` (`40320` min) before; sync window default `4` weeks, range `1–8` weeks (from start of local today); all-day event reminder `9:00` the day before (`900` min before `00:00` of `start.date`); done title prefix `"✓ "` with reminders removed (assignments, quizzes, graded discussions only — never Canvas calendar events); deterministic base32hex event IDs (`0-9a-v`, length `5–1024`); calendar name `"Canvas"` and description marker `"Created by open-canvas"`; auto-sync throttle `30` minutes (`30 * 60 * 1000` ms).
- Storage boundaries: access token in `chrome.storage.session` only (never on disk); `calendarSettings` (`remindersMinutes`, `windowWeeks`, `disabledCourses` keyed by `${origin}|${courseId}`) and `calendarIds` (`Record<email, calendarId>`) in `chrome.storage.sync` (< 8,000 bytes per item); connection state, connected account email, sync timestamps (`syncStartedAt` for 5-min stale recovery), active course lists, and `deletedByExtension` in `chrome.storage.local`.
- Anti-goals enforced in code: never touch non-"Canvas" calendars or events from other Canvas origins/users; never delete events from a failed, partial, page-capped, or empty Canvas response (no courses or no items); never open an interactive Google login window except on an explicit user click; never run sync on quiz-taking pages or LockDown Browser, and never block Canvas theming or dashboard load.
- All user-visible strings live in `src/lib/strings.ts`. Verify every task with `pnpm test <file>`, `pnpm test`, and `pnpm typecheck`.
- Commit after every task with a conventional-commit subject line only — never any `Co-Authored-By` or AI-credit lines.

## Review Focus

1. **Empty or page-capped Canvas responses (partial response disguised as HTTP 200):** `canvasGetAllComplete` reports `{ items, complete: false }` when the page cap is hit while a `rel="next"` link remains; `gatherCanvasSnapshot` marks `complete: false` when either fetch is truncated OR `courses.length === 0 || items.length === 0`; `computeReconcilePlan` emits zero deletes whenever `!snapshotComplete || desired.length === 0` (inserts/updates still run). Owned by **Task 3**, **Task 6**, **Task 7**, and **Task 10**.
2. **Canvas `calendar_event` items and ungraded discussions in `/api/v1/planner/items`:** Project 1 forces `UpcomingItem.done = true` on `calendar_event` and `announcement` items for dashboard cards; calendar sync must ignore `UpcomingItem.done` and use raw submission/override completion (`completed`) only for assignments, quizzes, and graded discussions (`plannable.assignment_id != null || isRecord(raw.submissions)`), so calendar events keep their reminders with no `"✓ "` prefix and ungraded discussions are skipped. Owned by **Task 3** and **Task 5**.
3. **409 insert conflict, past-event extensions, and MV3 crash safety:** on 409 conflict, GET the event — skip if user-deleted (`cancelled` and not in `deletedByExtension`), otherwise update (including moving a past event forward when Canvas extends its deadline into the window, while past events absent from the snapshot stay untouched); write `deletedByExtension` *before* sending DELETE; cap backoff/Retry-After waits at 10 s; treat `syncing` older than 5 min as stale. Owned by **Task 4**, **Task 6**, **Task 9**, and **Task 10**.
4. **Mid-sync HTTP 401 under concurrency or HTTP 404 (deleted "Canvas" calendar):** on first 401, `runWithConcurrency` stops launching new ops, waits for in-flight ops, renews silently once (never interactive), and restarts the whole sync once (re-list + re-plan); a second 401 sets `"Reconnect Google"`. On calendar 404, recreate with `Intl.DateTimeFormat().resolvedOptions().timeZone`, update `calendarIds[email]`, and surface `"Your Canvas calendar was removed; recreated it"`. Owned by **Task 9** and **Task 10**.
5. **All-day Canvas events and invalid/over-limit reminder settings:** all-day events emit `{ date: 'YYYY-MM-DD' }` with an exclusive next-day `end.date` and one `900`-minute (9:00 day-before) popup reminder; reminder arrays with >5 entries, >40320 min, negative values, or duplicates are sanitized in storage and blocked in the UI. Owned by **Task 4**, **Task 5**, and **Task 11**.

---

## File Structure

```
PRIVACY.md                                # Standalone privacy policy (GitHub Pages / Web Store ready)
README.md                                 # Add Calendar sync, Privacy/Permissions updates, manual checks
docs/
  google-cloud-setup.md                   # Author setup guide: Cloud project, OAuth client, dev/store URIs
  google-verification.md                  # Scope justification copy + demo video script/checklist
wxt.config.ts                             # Add `identity`, dev-only `key`, splice `google-spike` in prod
src/
  lib/
    messages.ts                           # Calendar + dev-spike OcMessage variants & reply types
    strings.ts                            # Calendar side panel, popup, and updated About privacy copy
    canvas/{api.ts,types.ts,endpoints.ts} # `canvasGetAllComplete`, extended `UpcomingItem`, `getCalendarPlannerItems`, `getActiveCourses`
    storage/
      lock.ts                             # Generalized `withNamedLock` + `withStorageLock`
      calendar-store.ts                   # `calendarSettings`, `calendarIds` (sync) & `calendarState` (local)
    calendar/
      config.ts                           # Build-time `GOOGLE_CLIENT_ID`, `GOOGLE_SCOPES`, pinned constants
      event-id.ts                         # Pure SHA-256 -> lowercase base32hex deterministic event IDs
      mapper.ts                           # Pure item filter, sync window, Canvas item -> GoogleEventBody
      reconcile.ts                        # Pure diff engine -> insert/update/delete ops + prune list
      google-auth.ts                      # Isolated OAuth implicit flow (`launchWebAuthFlow`, session token)
      google-api.ts                       # Google Calendar v3 REST client, 409/429 backoff (<=10s), fail-fast concurrency
      sync-orchestrator.ts                # Background connect/disconnect/sync coordinator under Web Lock
    dev/google-spike.ts                   # Dev-only real-Google API & scope probe runner
  content/calendar-sync.ts                # Snapshot gatherer, post-load auto-sync, on-demand listener
  entrypoints/
    background.ts                         # Calendar message routing + dev-only spike handler
    canvas.content/index.ts               # Start `startCalendarSync` after load (outside quizzes)
    google-spike/{index.html,main.ts}     # Dev-only unlisted spike UI (excluded from production build)
    sidepanel/{App.tsx,sections/Calendar.tsx}
    popup/App.tsx                         # Compact sync status line + Sync now / Reconnect button
tests/unit/
  helpers/upcoming-item.ts                # Shared `makeUpcomingItem(overrides)` factory for unit tests
  ...                                     # Mirrors src/ (plus updated manifest, canvas, background, UI tests)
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
  // Single constant so adding 'email' (if the spike shows calendar.app.created cannot reveal email) is a one-line change.
  export const GOOGLE_SCOPES: readonly string[] = ['https://www.googleapis.com/auth/calendar.app.created'];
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
  export const STALE_SYNC_MS = 5 * 60 * 1000;
  export function isGoogleConfigured(): boolean;
  ```
- Produces (`wxt.config.ts`): `buildManifest({ mode })` adds `'identity'` to `permissions`, adds fixed Base64 DER RSA public `key` only when `mode === 'development'`, and registers `hooks['entrypoints:found']` to remove `info.name === 'google-spike'` in place via `splice` outside `'development'`.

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
  Generate a one-time 2048-bit RSA public key (SubjectPublicKeyInfo DER, Base64, no PEM headers; discard private key) as `DEV_MANIFEST_KEY` in `wxt.config.ts`, attach `key: DEV_MANIFEST_KEY` only in `mode === 'development'`, and compute its 32-char Chrome extension ID (`a`–`p` hex of first 16 bytes of SHA-256 of DER) for the setup guide. In `hooks['entrypoints:found']`, mutate `infos` **in place** via `splice` (not reassignment) when `wxt.config.mode !== 'development'` to remove `'google-spike'`.
- [ ] **Step 4: Write `docs/google-cloud-setup.md`**
  Step-by-step for the author: create Google Cloud project, enable Google Calendar API, configure External OAuth consent screen with `https://www.googleapis.com/auth/calendar.app.created` (note to record whether Google classifies it as sensitive, and note that non-sensitive `email` may be added after the spike if needed) and up to 100 test users, create a **Web application** OAuth client with dev redirect URI `https://<dev-extension-id>.chromiumapp.org/` (plus note for Web Store redirect URI before release), paste client ID into `src/lib/calendar/config.ts` (or `.env.local` as `VITE_GOOGLE_CLIENT_ID`), and open `chrome-extension://<dev-extension-id>/google-spike.html` in the dev build.
- [ ] **Step 5: Verify** `pnpm test tests/unit/manifest.test.ts && pnpm typecheck && pnpm build && pnpm build:dev`. Expected: PASS; `.output/chrome-mv3/manifest.json` has `"identity"` and NO `"key"`, `"oauth2"`, or `"<all_urls>"`; `.output/chrome-mv3-dev/manifest.json` has `"key"`.
- [ ] **Step 6: Commit** `git add wxt.config.ts src/lib/calendar/config.ts docs/google-cloud-setup.md tests/unit/manifest.test.ts && git commit -m "feat: add identity permission, dev manifest key and Google Cloud setup guide"`

---

### Task 2: Dev-only real-Google spike page
Route: claude — token handling

**Files:**
- Create: `src/lib/dev/google-spike.ts`, `src/entrypoints/google-spike/index.html`, `src/entrypoints/google-spike/main.ts`, `tests/unit/dev/google-spike.test.ts`
- Modify: `src/lib/messages.ts`, `src/entrypoints/background.ts`

**Interfaces:**
- Consumes: `GOOGLE_CLIENT_ID`, `GOOGLE_SCOPES`, `CALENDAR_DESCRIPTION_MARKER` from `src/lib/calendar/config.ts`.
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
    scopes?: readonly string[];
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
  test('runs all 12 probes in order, exercises non-interactive renewal flags, and cleans up created calendar', async () => {
    // 1. interactive-auth (prompt=select_account)
    // 2. create-calendar (timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone)
    // 3. get-calendar
    // 4. list-calendars
    // 5. insert-event (base32hex id, description, source, reminders; records creator?.email)
    // 6. put-then-get-roundtrip (PUT then GET; records diff of description, source & reminders returned by Google)
    // 7. duplicate-insert-409 (status 409 => ok: true)
    // 8. delete-and-list-show-deleted (DELETE then events.list with showDeleted=true AND timeMin/timeMax; records whether cancelled event returns inside time range and whether extendedProperties survive)
    // 9. uncancel-by-update (PUT with status: 'confirmed')
    // 10. email-probes (GET https://www.googleapis.com/oauth2/v3/userinfo & GET /calendars/primary)
    // 11. delete-calendar
    // 12. silent-renewal (interactive: false, abortOnLoadForNonInteractive: false, timeoutMsForNonInteractive: 5000, prompt=none)
    expect(report.ok).toBe(true);
    expect(report.steps.map((s) => s.step)).toEqual([
      'interactive-auth', 'create-calendar', 'get-calendar', 'list-calendars',
      'insert-event', 'put-then-get-roundtrip', 'duplicate-insert-409',
      'delete-and-list-show-deleted', 'uncancel-by-update', 'email-probes',
      'delete-calendar', 'silent-renewal',
    ]);
    expect(launchWebAuthFlow).toHaveBeenLastCalledWith(
      expect.objectContaining({
        interactive: false,
        abortOnLoadForNonInteractive: false,
        timeoutMsForNonInteractive: 5000,
      }),
    );
  });
  test('still attempts DELETE /calendars/{id} in finally when a mid-spike probe fails', async () => { /* ... */ });
  ```
- [ ] **Step 2: Run** `pnpm test tests/unit/dev/google-spike.test.ts`. Expected: FAIL (`google-spike.ts` missing).
- [ ] **Step 3: Implement `src/lib/dev/google-spike.ts`, `src/entrypoints/google-spike/{index.html,main.ts}`, and dev-only background handler**
  Default `scopes` to `GOOGLE_SCOPES` (`scopes.join(' ')`). Pass `timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone` to `POST /calendars`. Inside `background.ts`'s `if (import.meta.env.MODE === 'development')` block, handle `oc/run-google-spike` (when `!sender.tab`) by dynamically importing `../lib/dev/google-spike` and replying with `await runGoogleSpike()` — running from the service worker simultaneously tests CORS without extra host permissions. Never include raw `access_token` in `SpikeReport`. The unlisted page renders **Run Google Calendar spike** and **Copy JSON report** buttons.
- [ ] **Step 4: Verify** `pnpm test tests/unit/dev/google-spike.test.ts && pnpm typecheck && pnpm build && pnpm build:dev`. Expected: PASS; `.output/chrome-mv3-dev/google-spike.html` exists; `.output/chrome-mv3/google-spike.html` does NOT exist.
- [ ] **Step 5: Commit** `git add src/lib/messages.ts src/lib/dev/google-spike.ts src/entrypoints/google-spike/ src/entrypoints/background.ts tests/unit/dev/google-spike.test.ts && git commit -m "feat: add dev-only Google Calendar API spike page"`

---

> **Spike Handoff Gate (after Task 2):**
> - **Author action:** Follow `docs/google-cloud-setup.md`, paste `GOOGLE_CLIENT_ID`, run `pnpm build:dev`, load `.output/chrome-mv3-dev`, open `chrome-extension://<dev-id>/google-spike.html`, click **Run Google Calendar spike**, and paste the JSON report back.
> - **Can proceed immediately against mocks (no spike dependency):** **Tasks 3, 4, 5, 6, and 7** (Canvas data layer, storage/locking, pure event-id & mapper, pure reconcile diff, content-script snapshot gatherer).
> - **Blocked until spike results return:** **Tasks 8, 9, and 10** (Google OAuth, Google Calendar REST client, background sync orchestrator — depend on confirmed scope, whether `'email'` must be added to `GOOGLE_SCOPES` for `/oauth2/v3/userinfo`, `showDeleted` + `timeMin`/`timeMax` behavior, PUT-then-GET field normalization, and service-worker CORS) and **Task 13** (publishing docs naming the confirmed scope). **Tasks 11 and 12** (UI) follow Task 10.

---

### Task 3: Extend Canvas data layer for calendar sync
Route: gemini — no trigger
Review: opus — the snapshot completeness gate (canvasGetAllComplete / snapshot.complete) guards against mass deletion

**Files:**
- Create: `tests/unit/helpers/upcoming-item.ts`
- Modify: `src/lib/canvas/api.ts`, `src/lib/canvas/types.ts`, `src/lib/canvas/endpoints.ts`, `tests/fixtures/canvas/planner_items.json`, `tests/unit/canvas/api.test.ts`, `tests/unit/canvas/endpoints.test.ts`, `tests/unit/content/format.test.ts`, `tests/unit/content/card-extras.test.ts`

**Interfaces:**
- Produces (`src/lib/canvas/api.ts`):
  ```ts
  export interface PaginatedResult<T> { items: T[]; complete: boolean; }
  export async function canvasGetAllComplete<T>(path: string, maxPages?: number): Promise<PaginatedResult<T>>;
  export async function canvasGetAll<T>(path: string, maxPages?: number): Promise<T[]>; // unchanged behavior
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
    completed: boolean; // raw submission/override completion for assignment, quiz & graded discussion only; always false for calendar_event
    url: string;
    done: boolean;      // unchanged Project 1 semantics (true for calendar_event & announcement so dashboard cards hide them)
    missing: boolean;
  }
  export interface ActiveCourse { courseId: string; name: string; courseCode: string; }
  ```
- Produces (`src/lib/canvas/endpoints.ts`):
  ```ts
  export function getUpcomingItems(from: Date): Promise<UpcomingItem[]>; // unchanged for Project 1 callers
  export function getCalendarPlannerItems(
    from: Date,
    to: Date,
    options?: { bypassCache?: boolean },
  ): Promise<PaginatedResult<UpcomingItem>>;
  export function getActiveCourses(
    options?: { bypassCache?: boolean },
  ): Promise<PaginatedResult<ActiveCourse>>;
  ```
- Produces (`tests/unit/helpers/upcoming-item.ts`):
  ```ts
  export function makeUpcomingItem(overrides?: Partial<UpcomingItem>): UpcomingItem;
  ```

- [ ] **Step 1: Add `tests/unit/helpers/upcoming-item.ts`, update `format.test.ts` & `card-extras.test.ts`, and add failing tests in `api.test.ts` & `endpoints.test.ts`**
  Create `makeUpcomingItem` with sensible defaults (`id: '1'`, `plannableType: 'assignment'`, `startAt: null`, `endAt: null`, `allDay: false`, `location: null`, `isGraded: true`, `completed: false`, etc.) and replace bare `UpcomingItem` object literals in `tests/unit/content/format.test.ts` (line 61) and `tests/unit/content/card-extras.test.ts` (lines ~126, 193, 244, 296, 428) so `pnpm typecheck` stays green.
  In `api.test.ts`:
  ```ts
  test('canvasGetAllComplete reports complete:false when page cap is hit with next link remaining, and complete:true otherwise', async () => {
    // 3 linked pages with maxPages = 2 -> { items: [1, 2, 3], complete: false }
    // 2 linked pages with maxPages = 2 and no next on page 2 -> { items: [1, 2], complete: true }
  });
  ```
  In `endpoints.test.ts` (extending `planner_items.json` so `calendar_event` fields `start_at`, `end_at`, `all_day`, `location_name` sit under `raw.plannable`, adding a graded `discussion_topic` with `plannable.assignment_id`, and adding a `planner_note` — keeping existing item 5005 as ungraded `discussion_topic` with `submissions: false` and no `assignment_id`):
  - Update existing `UpcomingItem` `toEqual` assertions with the new fields while preserving `done: true` on `announcement` and `calendar_event`.
  - Assert `Office hours` (`calendar_event`) has `done: true`, `completed: false`, and extracts `startAt`, `endAt`, `allDay`, `location` from `raw.plannable`.
  - Assert existing fixture item 5005 (`discussion_topic`, `submissions: false`, no `assignment_id`) has `isGraded: false`, `completed: false`; assert graded `discussion_topic` (`plannable.assignment_id != null` or `submissions` object) has `isGraded: true` and reflects `submitted`/`graded`/`marked_complete` in `completed`.
  - Assert `getCalendarPlannerItems(from, to, { bypassCache })` calls `canvasGetAllComplete('/api/v1/planner/items?start_date=...&end_date=...&per_page=100')`, caches `{ items, complete }` under `planner:<fromDay>:<toDay>` (5-min TTL) unless `bypassCache: true`, and preserves `complete: false`.
  - Assert `getActiveCourses({ bypassCache })` calls `canvasGetAllComplete('/api/v1/courses?enrollment_state=active&per_page=100')`, caches `{ items, complete }` under `'active_courses'` (10-min TTL) unless `bypassCache: true`, drops entries missing `id`/`name`, and preserves `complete: false`.
- [ ] **Step 2: Run** `pnpm test tests/unit/canvas/api.test.ts tests/unit/canvas/endpoints.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement changes in `src/lib/canvas/api.ts`, `types.ts`, and `endpoints.ts`**
  In `api.ts`, implement `canvasGetAllComplete` returning `{ items, complete: next === null }` and have `canvasGetAll` return `(await canvasGetAllComplete(path, maxPages)).items`. In `mapUpcomingItem`, read `start_at`, `end_at`, `all_day`, `location_name`, `location_address` from `raw.plannable` (never top-level `raw`); compute `isGraded` as `true` for `assignment`/`quiz`, for `discussion_topic` when `raw.plannable.assignment_id != null || isRecord(raw.submissions)`, else `false`; compute `rawCompleted = override?.marked_complete === true || submissions?.submitted === true || submissions?.graded === true`; set `completed = isGraded && rawCompleted` (always `false` for `calendar_event`, `announcement`, `planner_note`, and ungraded discussions); keep `done = isNonWork || rawCompleted` unchanged.
- [ ] **Step 4: Verify** `pnpm test tests/unit/canvas/ tests/unit/content/format.test.ts tests/unit/content/card-extras.test.ts && pnpm typecheck`. Expected: PASS and `tsc --noEmit` exits 0.
- [ ] **Step 5: Commit** `git add src/lib/canvas/ tests/fixtures/canvas/planner_items.json tests/unit/helpers/upcoming-item.ts tests/unit/canvas/ tests/unit/content/format.test.ts tests/unit/content/card-extras.test.ts && git commit -m "feat: extend Canvas data layer with completeness tracking and active courses"`

---

### Task 4: Calendar settings, sync bookkeeping store & named Web Locks
Route: claude — concurrency/locking

**Files:**
- Modify: `src/lib/storage/lock.ts`, `tests/unit/storage/lock.test.ts`
- Create: `src/lib/storage/calendar-store.ts`, `tests/unit/storage/calendar-store.test.ts`

**Interfaces:**
- Consumes: `SettingsTooLargeError` (`src/lib/storage/settings.ts`); `ActiveCourse` (`src/lib/canvas/types.ts`); reminder/window/`STALE_SYNC_MS` constants (`src/lib/calendar/config.ts`).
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
  export const DEFAULT_CALENDAR_SETTINGS: CalendarSettings; // [10080, 1440, 360, 60], windowWeeks 4, disabledCourses {}

  export type CalendarSyncStatus =
    | 'disconnected' | 'idle' | 'syncing' | 'reconnect' | 'workspace-blocked' | 'error';
  export type CalendarNotice = 'calendar-recreated' | 'calendar-delete-failed' | null;
  export interface SourceSyncRecord { at: number; eventCount: number; }
  export interface CalendarState {
    connected: boolean;
    accountEmail: string | null;
    status: CalendarSyncStatus;
    syncStartedAt: number | null; // set when status === 'syncing'; cleared on completion/error
    notice: CalendarNotice;
    lastError: string | null;
    lastSyncAt: number | null;
    lastEventCount: number;
    lastSyncBySource: Record<string, SourceSyncRecord>;
    coursesByOrigin: Record<string, ActiveCourse[]>;
    deletedByExtension: Record<string, number>;
  }
  export const DEFAULT_CALENDAR_STATE: CalendarState;

  export function isSyncStale(state: CalendarState, nowMs?: number): boolean; // status === 'syncing' && (!syncStartedAt || nowMs - syncStartedAt > STALE_SYNC_MS)
  export function getCalendarSettings(): Promise<CalendarSettings>;
  export function updateCalendarSettings(patch: Partial<CalendarSettings>): Promise<CalendarSettings>;
  export function getSyncedCalendarId(email: string): Promise<string | null>;
  export function setSyncedCalendarId(email: string, calendarId: string | null): Promise<void>;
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
    // Holding 'oc-calendar-sync' allows inner withStorageLock('oc-storage') to complete without deadlocking.
  });
  // calendar-store.test.ts:
  test('returns pinned defaults', async () => {
    expect(await getCalendarSettings()).toEqual({
      remindersMinutes: [10080, 1440, 360, 60], windowWeeks: 4, disabledCourses: {},
    });
    expect(await getCalendarState()).toMatchObject({ connected: false, status: 'disconnected', syncStartedAt: null });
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
  test('stores calendarIds keyed by normalized Google email in chrome.storage.sync separate from calendarSettings', async () => {
    await setSyncedCalendarId('Student@Gmail.com', 'cal-1');
    await setSyncedCalendarId('other@gmail.com', 'cal-2');
    expect(await getSyncedCalendarId('student@gmail.com')).toBe('cal-1');
    await setSyncedCalendarId('student@gmail.com', null);
    expect(await getSyncedCalendarId('student@gmail.com')).toBeNull();
    expect(await getSyncedCalendarId('other@gmail.com')).toBe('cal-2');
  });
  test('isSyncStale returns true when status is syncing and syncStartedAt is null or older than 5 minutes', () => {
    const t0 = 1_000_000;
    expect(isSyncStale({ ...DEFAULT_CALENDAR_STATE, status: 'syncing', syncStartedAt: t0 }, t0 + 5 * 60_000)).toBe(false);
    expect(isSyncStale({ ...DEFAULT_CALENDAR_STATE, status: 'syncing', syncStartedAt: t0 }, t0 + 5 * 60_000 + 1)).toBe(true);
    expect(isSyncStale({ ...DEFAULT_CALENDAR_STATE, status: 'syncing', syncStartedAt: null }, t0)).toBe(true);
  });
  test('serializes concurrent updateCalendarState calls and fires watchCalendar until unsubscribed', async () => { /* ... */ });
  ```
- [ ] **Step 2: Run** `pnpm test tests/unit/storage/lock.test.ts tests/unit/storage/calendar-store.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `withNamedLock` in `src/lib/storage/lock.ts` and `src/lib/storage/calendar-store.ts`**
  Use a `Map<string, Promise<unknown>>` fallback in `lock.ts` when `navigator.locks` is absent so distinct lock names never block each other. In `calendar-store.ts`, store `calendarSettings` and `calendarIds` (`Record<string, string>` keyed by `email.trim().toLowerCase()`) under separate `browser.storage.sync` keys (8,000-byte `TextEncoder` check) and `calendarState` under `browser.storage.local`, serializing all writes through `withStorageLock`.
- [ ] **Step 4: Verify** `pnpm test tests/unit/storage/ && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/storage/lock.ts src/lib/storage/calendar-store.ts tests/unit/storage/lock.test.ts tests/unit/storage/calendar-store.test.ts && git commit -m "feat: add named Web Locks and calendar settings/state storage"`

---

### Task 5: Pure event ID derivation and Canvas item → Google Event mapper
Route: gemini — no trigger

**Files:**
- Create: `src/lib/calendar/event-id.ts`, `src/lib/calendar/mapper.ts`
- Test: `tests/unit/calendar/event-id.test.ts`, `tests/unit/calendar/mapper.test.ts`

**Interfaces:**
- Consumes: `UpcomingItem`, `ActiveCourse` (`src/lib/canvas/types.ts`); `courseKey` (`src/lib/storage/calendar-store.ts`); `ALL_DAY_REMINDER_MINUTES` (`src/lib/calendar/config.ts`); `makeUpcomingItem` (`tests/unit/helpers/upcoming-item.ts`).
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
  test('isSyncableItem skips existing fixture ungraded discussion (id 5005) and keeps graded discussion, assignments, quizzes, active course & personal calendar events; skips announcements, planner_note, undated, inactive/disabled courses', () => { /* ... */ });
  test('maps timed assignment starting at dueAt (+30 min end) with courseCode (falling back to name), Canvas link, source, private props and [10080, 1440, 360, 60] popup reminders', () => { /* ... */ });
  test('calendar_event keeps its reminders and has no "✓ " prefix even though UpcomingItem.done is true; personal event has no course prefix', () => {
    // item: makeUpcomingItem({ plannableType: 'calendar_event', done: true, completed: false, courseId: null, ... })
    expect(body.summary).toBe('Office hours');
    expect(body.summary.startsWith('✓ ')).toBe(false);
    expect(body.reminders).toEqual({
      useDefault: false,
      overrides: [10080, 1440, 360, 60].map((minutes) => ({ method: 'popup', minutes })),
    });
  });
  test('maps all-day calendar_event to YYYY-MM-DD start, exclusive next-day end, and single 900-min (9:00 day-before) reminder', () => {
    expect(body.start).toEqual({ date: '2026-12-10' });
    expect(body.end).toEqual({ date: '2026-12-11' });
    expect(body.reminders).toEqual({ useDefault: false, overrides: [{ method: 'popup', minutes: 900 }] });
  });
  test('maps completed coursework (completed: true) with "✓ " prefix and empty reminders, and restores both when completed: false', () => { /* ... */ });
  ```
- [ ] **Step 2: Run** `pnpm test tests/unit/calendar/event-id.test.ts tests/unit/calendar/mapper.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `src/lib/calendar/event-id.ts` and `src/lib/calendar/mapper.ts`**
  `event-id.ts` hashes `${origin}\0${userId}\0${itemType}\0${itemId}` with `crypto.subtle.digest('SHA-256', ...)` and encodes with RFC 4648 base32hex alphabet `'0123456789abcdefghijklmnopqrstuv'` (no padding). In `mapper.ts`, NEVER read `item.done` — compute `isDone = item.plannableType !== 'calendar_event' && item.completed`; due-time items use a 30-minute duration starting at `dueAt`; course prefix uses `course.courseCode || course.name`; omit `source` when `item.url === '#'`; for all-day events, parse date-only prefix or local calendar day and set exclusive `end.date` to the next day (or day after `endAt` if multi-day).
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
  - `'emits no-op when synced fields match (normalizing timezone offsets, reminder order, omitted/empty description or location, and any Google PUT-then-GET round-trip differences)'` Implement the normalizations listed here now; if the spike's PUT-then-GET probe shows other fields Google rewrites, a small follow-up adds them.
  - `'emits update (uncancel: false) when due date, title, description, location, reminders, done state, or user Google edit differs'`
  - `'emits delete with endTimeMs for future owned event absent from a complete non-empty snapshot (deleted, moved past window, or course disabled)'`
  - `'incomplete snapshot emits zero deletes while still emitting inserts and updates'` -> `snapshotComplete: false` with a missing future event, a new desired event, and a modified desired event yields `0` `'delete'` ops, `1` `'insert'` op, and `1` `'update'` op.
  - `'empty desired list still deletes owned future events when snapshotComplete is true'` -> `desired: []`, `snapshotComplete: true` with future owned events yields one `'delete'` per event (e.g. the user switched every course off; outage-emptiness is gated upstream by Task 7's `complete`).
  - `'keeps user-deleted cancelled event deleted (no-op) when id is absent from deletedByExtension, even with sparse cancelled fields'`
  - `'un-cancels extension-deleted cancelled event via update (uncancel: true) when id is in deletedByExtension'`
  - `'never touches events from other Canvas origins, other Canvas users, or events without extension properties'`
  - `'never deletes existing events whose Google start is < now, but DOES update a past event forward when its item reappears in desired (extended deadline)'` -> asserts past event absent from `desired` produces 0 ops, while past event present in `desired` with future due date emits `{ kind: 'update', id, body, uncancel: false }`.
  - `'returns past deletedByExtension ids in pruneDeletedIds while keeping future ids'`
- [ ] **Step 2: Run** `pnpm test tests/unit/calendar/reconcile.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `computeReconcilePlan` in `src/lib/calendar/reconcile.ts`**
  Index `existing` by `event.id` first so sparse cancelled events match by ID regardless of missing `extendedProperties`. Check ownership on non-cancelled events via `extendedProperties?.private?.ocOrigin === origin && ocUserId === userId`. Normalize comparison fields (epoch ms for `dateTime`, exact string for `date`, sorted `reminders.overrides`, `''` vs `undefined` for `description`/`location`, and any normalization revealed by Task 2's `put-then-get-roundtrip` spike) so unchanged events never rewrite on every sync. Guard every delete with `snapshotComplete === true && startMs >= nowMs`. (No `desired.length` guard: empty Canvas responses are already `complete: false` from Task 7.) Past events absent from `desired` are never touched; past non-cancelled events present in `desired` (extended deadline) emit an update.
- [ ] **Step 4: Verify** `pnpm test tests/unit/calendar/reconcile.test.ts && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/calendar/reconcile.ts tests/unit/calendar/reconcile.test.ts && git commit -m "feat: add pure calendar reconcile diff engine"`

---

### Task 7: Content script snapshot builder & sync trigger
Route: gemini — no trigger
Review: opus — the snapshot completeness gate (canvasGetAllComplete / snapshot.complete) guards against mass deletion

**Files:**
- Modify: `src/lib/messages.ts`, `src/entrypoints/canvas.content/index.ts`
- Create: `src/content/calendar-sync.ts`, `tests/unit/content/calendar-sync.test.ts`

**Interfaces:**
- Consumes: `getSelfId` (`src/lib/canvas/self.ts`); `getActiveCourses`, `getCalendarPlannerItems` (`src/lib/canvas/endpoints.ts`); `isCanvasDocument` (`src/lib/canvas/detect.ts`); `computeSyncWindow` (`src/lib/calendar/mapper.ts`); `SYNC_THROTTLE_MS` (`src/lib/calendar/config.ts`); `getCalendarSettings`, `getCalendarState`, `sourceKey` (`src/lib/storage/calendar-store.ts`).
- Produces (`src/lib/messages.ts`):
  ```ts
  export interface CanvasSnapshot {
    origin: string; userId: string; fetchedAt: number;
    windowStartIso: string; windowEndIso: string;
    complete: boolean;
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
  - `'gatherCanvasSnapshot sets complete:true only when both fetches are complete AND both courses and items are non-empty'` -> asserts `complete: false` when `courses.complete === false`, when `items.complete === false`, when `courses.items.length === 0`, OR when `items.items.length === 0`.
  - `'never sends oc/calendar-snapshot when any Canvas fetch throws'` -> reject `getCalendarPlannerItems`; assert `sendMessage` not called.
  - `'auto-syncs after page load when connected and last sync for origin|userId is older than 30 min'` -> asserts `oc/calendar-snapshot` with `trigger: 'auto'`.
  - `'skips auto-sync when disconnected or last sync for origin|userId is within 30 min'`
  - `'replies to oc/calendar-request-snapshot with { ok: true, snapshot } using bypassCache on Canvas docs, and { ok: false, reason: "not-canvas" | "fetch-failed" } otherwise'`
- [ ] **Step 2: Run** `pnpm test tests/unit/content/calendar-sync.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `src/lib/messages.ts` additions, `src/content/calendar-sync.ts`, and wire into `src/entrypoints/canvas.content/index.ts`**
  In `gatherCanvasSnapshot`, compute `complete = courses.complete && items.complete && courses.items.length > 0 && items.items.length > 0`. In `canvas.content/index.ts`, schedule `startCalendarSync(document, window)` after the `load` event (or deferred `setTimeout(..., 0)` if `readyState === 'complete'`) only when `isCanvasDocument(document)` is true (already gated against quizzes/LockDown). Never block theming or dashboard startup.
- [ ] **Step 4: Verify** `pnpm test tests/unit/content/calendar-sync.test.ts && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/messages.ts src/content/calendar-sync.ts src/entrypoints/canvas.content/index.ts tests/unit/content/calendar-sync.test.ts && git commit -m "feat: add content-script Canvas snapshot builder and post-load sync trigger"`

---

### Task 8: Google OAuth & session token module *(depends on Task 2 spike results)*
Route: claude — access/token handling

**Files:**
- Create: `src/lib/calendar/google-auth.ts`
- Test: `tests/unit/calendar/google-auth.test.ts`

**Interfaces:**
- Consumes: `GOOGLE_CLIENT_ID`, `GOOGLE_SCOPES`, `isGoogleConfigured` (`src/lib/calendar/config.ts` — if Task 2 spike shows `calendar.app.created` cannot reveal email, add `'email'` to `GOOGLE_SCOPES` in `config.ts`).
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
  - `'connectGoogle runs interactive launchWebAuthFlow with prompt=select_account, scope=GOOGLE_SCOPES.join(" "), validates state, and stores token ONLY in storage.session'` -> asserts `storage.local` and `storage.sync` contain no token.
  - `'connectGoogle rejects mismatched OAuth state with GoogleAuthError("failed")'`
  - `'connectGoogle best-effort classifies admin_policy_enforced / org_internal as workspace-blocked, and access_denied / window-close / no-redirect as cancelled'` -> asserts both redirect error codes (`admin_policy_enforced`, `org_internal`) map to `'workspace-blocked'` and `access_denied` (user clicked Cancel) maps to `'cancelled'``, while Chrome's no-redirect / closed-window rejection maps to `'cancelled'` (UI appends the school-account hint on both `'cancelled'` and `'error'`).
  - `'getValidAccessToken returns cached session token while >60s before expiry without calling launchWebAuthFlow'`
  - `'getValidAccessToken silently renews with interactive: false, abortOnLoadForNonInteractive: false, timeoutMsForNonInteractive: 5000, prompt=none and login_hint when missing or within 60s of expiry'`
  - `'getValidAccessToken clears session token and throws reconnect-required without ever opening interactive login when silent renewal fails'`
  - `'revokeGoogleToken POSTs to https://oauth2.googleapis.com/revoke and clears storage.session even if fetch rejects'`
- [ ] **Step 2: Run** `pnpm test tests/unit/calendar/google-auth.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `src/lib/calendar/google-auth.ts`**
  Keep OAuth URL building (`scope: GOOGLE_SCOPES.join(' ')`), `crypto.getRandomValues` `state` check, fragment parsing, best-effort Workspace-block classification (`admin_policy_enforced`, `org_internal` → workspace-blocked; `access_denied` → cancelled, whose message already carries the school-account hint), `browser.storage.session` (`googleAuthToken` key), silent renewal (`interactive: false, abortOnLoadForNonInteractive: false, timeoutMsForNonInteractive: 5000`), and revocation isolated in this module. Never log or embed access tokens in error messages.
- [ ] **Step 4: Verify** `pnpm test tests/unit/calendar/google-auth.test.ts && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/calendar/google-auth.ts tests/unit/calendar/google-auth.test.ts && git commit -m "feat: add isolated Google OAuth and session-token module"`

---

### Task 9: Google Calendar REST API client *(depends on Task 2 spike results)*
Route: claude — delete semantics, bearer-token handling, concurrency limiter

**Files:**
- Create: `src/lib/calendar/google-api.ts`
- Test: `tests/unit/calendar/google-api.test.ts`

**Interfaces:**
- Consumes: `GoogleEventBody` (`src/lib/calendar/mapper.ts`); `ExistingGoogleEvent` (`src/lib/calendar/reconcile.ts`).
- Produces (`src/lib/calendar/google-api.ts`):
  ```ts
  export const MAX_BACKOFF_WAIT_MS = 10_000;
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
  export function getEvent(token: string, calendarId: string, id: string, opts?: GoogleApiOptions): Promise<ExistingGoogleEvent | null>;
  export function insertEvent(token: string, calendarId: string, id: string, body: GoogleEventBody, opts?: GoogleApiOptions): Promise<'created' | 'conflict'>;
  export function updateEvent(token: string, calendarId: string, id: string, body: GoogleEventBody, opts?: GoogleApiOptions): Promise<void>;
  export function deleteEvent(token: string, calendarId: string, id: string, opts?: GoogleApiOptions): Promise<void>;
  export function fetchAccountEmail(token: string, opts?: GoogleApiOptions): Promise<string | null>;
  export function runWithConcurrency<T>(tasks: readonly (() => Promise<T>)[], limit?: number): Promise<T[]>;
  ```

- [ ] **Step 1: Write failing tests in `tests/unit/calendar/google-api.test.ts`**
  - `'getEvent returns ExistingGoogleEvent on 200 and null on 404'`
  - `'insertEvent returns "created" on 200 and "conflict" on 409 without throwing'`
  - `'updateEvent sends PUT with status: "confirmed" (supports un-cancelling)'`
  - `'deleteEvent and deleteCalendar treat 404 and 410 as success'`
  - `'getCalendar returns null on 404 and throws GoogleApiError on 401'`
  - `'findCalendarByMarker paginates calendarList.list via nextPageToken and matches description marker'`
  - `'listEventsInWindow passes showDeleted=true, singleEvents=false, timeMin, timeMax and follows nextPageToken'`
  - `'retries with exponential backoff on 429 and 403 rateLimitExceeded/userRateLimitExceeded (respects Retry-After <= 10s); aborts immediately without sleeping when Retry-After or wait > 10s; does not retry 401 or non-rate-limit 403'`
  - `'runWithConcurrency caps concurrent tasks at limit (default 4), stops launching queued tasks on first error, waits for in-flight tasks to finish, and rejects with the first error'`
  - `'fetchAccountEmail reads email from https://www.googleapis.com/oauth2/v3/userinfo (or spike-confirmed endpoint) and returns null if unavailable'`
- [ ] **Step 2: Run** `pnpm test tests/unit/calendar/google-api.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `src/lib/calendar/google-api.ts`**
  Base URL `https://www.googleapis.com/calendar/v3`, `Authorization: Bearer ${token}` (never embed tokens in error messages). `fetchAccountEmail` calls `https://www.googleapis.com/oauth2/v3/userinfo` (or the spike-confirmed path). Backoff wait = `Math.max(retryAfterMs, 500 * 2 ** attempt + jitter(0..250))`; if `wait > MAX_BACKOFF_WAIT_MS` (`10_000` ms), throw `GoogleApiError(status, 'rate-limit-abort', ...)` immediately without sleeping. `runWithConcurrency` stops pulling new tasks once any task rejects, awaits all in-flight tasks to settle, then rethrows the first error. Only add Google host permissions to `wxt.config.ts` if the Task 2 spike proved service-worker CORS requires them.
- [ ] **Step 4: Verify** `pnpm test tests/unit/calendar/google-api.test.ts && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/calendar/google-api.ts tests/unit/calendar/google-api.test.ts && git commit -m "feat: add Google Calendar REST API client with 409, 429 and fail-fast concurrency"`

---

### Task 10: Background sync orchestrator & message wiring *(depends on Task 2 spike results)*
Route: claude — deleting user data (calendar delete on disconnect) and concurrency/locking

**Files:**
- Create: `src/lib/calendar/sync-orchestrator.ts`, `tests/unit/calendar/sync-orchestrator.test.ts`
- Modify: `src/entrypoints/background.ts`, `tests/unit/background.test.ts`

**Interfaces:**
- Consumes: `withNamedLock` (`src/lib/storage/lock.ts`); `calendar-store.ts` (`getSyncedCalendarId(email)`, `setSyncedCalendarId(email, id)`, `isSyncStale`, etc.); `event-id.ts`; `mapper.ts`; `reconcile.ts`; `google-auth.ts`; `google-api.ts` (`getEvent`, `runWithConcurrency`, etc.); `listCustomSites` (`src/lib/sites.ts`); `OcMessage`, `CanvasSnapshot`, `SnapshotReply`, `CalendarActionResult` (`src/lib/messages.ts`); `CALENDAR_SUMMARY`, `CALENDAR_DESCRIPTION_MARKER`, `SYNC_THROTTLE_MS` (`src/lib/calendar/config.ts`).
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
  - `'connectCalendar fetches email, checks getSyncedCalendarId(email) first, then calendarList marker, creates "Canvas" with Intl.DateTimeFormat().resolvedOptions().timeZone only if neither exists, and saves setSyncedCalendarId(email, id)'`
  - `'connectCalendar persists status="workspace-blocked" when connectGoogle throws workspace-blocked'`
  - `'disconnectCalendar(false) revokes token, clears local state, leaves calendarIds[email] intact, and NEVER calls deleteCalendar'`
  - `'disconnectCalendar(true) renews token silently (never interactively), deletes calendar BEFORE revoking, clears calendarIds[email]; if silent renewal or deleteCalendar fails, still disconnects and sets notice="calendar-delete-failed"'`
  - `'syncSnapshot recreates the Canvas calendar on 404 using local Intl timeZone, saves setSyncedCalendarId(email, newId), sets notice="calendar-recreated", and finishes sync'`
  - `'syncSnapshot builds desired set from snapshot window and lists existing events with timeMin=snapshot.windowStartIso and timeMax=windowStart+9w so shrinking the window deletes events beyond the new end'`
  - `'syncSnapshot never deletes on an incomplete or empty snapshot (inserts and updates still run)'`
  - `'syncSnapshot 409 conflict: (a) skips when GET shows cancelled and id not in deletedByExtension; (b) updates and clears deletedByExtension when GET shows cancelled and id is in deletedByExtension; (c) updates a past event forward when its item is in the snapshot (extended deadline), while past events absent from the snapshot stay untouched'`
  - `'syncSnapshot writes deletedByExtension BEFORE calling deleteEvent, removes un-cancelled ids, and prunes past ids'`
  - `'syncSnapshot on mid-batch HTTP 401 aborts queued ops, renews silently once, restarts full list+plan+apply once, and sets status="reconnect" on a second 401'`
  - `'syncSnapshot records syncStartedAt, clears it on finish/error, recovers from a stale (>5 min) syncing status, and serializes overlapping auto-syncs under oc-calendar-sync (second skips via 30-min throttle)'`
  - `'requestSyncFromOpenCanvasTabs selects only the most recently active tab per distinct origin, verifies each replied snapshot.origin matches that tab URL origin, reconciles origins sequentially under oc-calendar-sync, and returns no-canvas-tab if none respond'`
  In `background.test.ts`:
  - `'rejects oc/calendar-connect, oc/calendar-disconnect, oc/calendar-sync-now and oc/calendar-settings-changed from content scripts (sender.tab set)'`
  - `'rejects oc/calendar-snapshot when sender.tab URL origin does not match snapshot.origin'`
  - `'routes valid calendar messages to sync-orchestrator and returns replies'`
- [ ] **Step 2: Run** `pnpm test tests/unit/calendar/sync-orchestrator.test.ts tests/unit/background.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `src/lib/calendar/sync-orchestrator.ts` and wire handlers in `src/entrypoints/background.ts`**
  Run `connectCalendar`, `disconnectCalendar`, and `syncSnapshot` under `withNamedLock(CALENDAR_SYNC_LOCK, ...)`. Use `Intl.DateTimeFormat().resolvedOptions().timeZone` whenever calling `createCalendar`. In `syncSnapshot`: set `status: 'syncing', syncStartedAt: now().getTime()` (clearing `syncStartedAt: null` in `finally`); filter desired items against `[snapshot.windowStartIso, snapshot.windowEndIso]`; call `listEventsInWindow(token, calendarId, snapshot.windowStartIso, addWeeksIso(snapshot.windowStartIso, 9))`; pass `snapshotComplete: snapshot.complete` to `computeReconcilePlan`; write `deletedByExtension[op.id] = op.endTimeMs` to `storage.local` **before** invoking `deleteEvent`; on 409 from `insertEvent`, call `getEvent` and follow the 3-case rule; on first 401 from list or `runWithConcurrency`, clear token, renew silently once, and restart the full list+plan+apply once (second 401 -> `status: 'reconnect'`). In `disconnectCalendar(true)`, use `getValidAccessToken` (never interactive); if renewal or `deleteCalendar` throws, still revoke/clear local state and set `notice: 'calendar-delete-failed'`. In `requestSyncFromOpenCanvasTabs`, group granted tabs by origin, pick the most recently active tab per origin (`active` desc, `lastAccessed ?? 0` desc, `id` desc), verify `reply.snapshot.origin === new URL(tab.url).origin`, and call `await syncSnapshot(reply.snapshot, trigger)` sequentially. If a DELETE fails (other than 404/410) after its `deletedByExtension` record was written, remove that record so a later user delete isn't mistaken for the extension's.
- [ ] **Step 4: Verify** `pnpm test tests/unit/calendar/ tests/unit/background.test.ts && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/calendar/sync-orchestrator.ts src/entrypoints/background.ts tests/unit/calendar/sync-orchestrator.test.ts tests/unit/background.test.ts && git commit -m "feat: add background calendar sync orchestrator and message routing"`

---

### Task 11: Side panel Calendar section
Route: gemini — no trigger

**Files:**
- Create: `src/entrypoints/sidepanel/sections/Calendar.tsx`, `tests/unit/sidepanel/Calendar.test.tsx`
- Modify: `src/entrypoints/sidepanel/App.tsx`, `src/lib/strings.ts`, `tests/unit/sidepanel/App.test.tsx`

**Interfaces:**
- Consumes: `getCalendarSettings`, `updateCalendarSettings`, `getCalendarState`, `watchCalendar`, `isSyncStale`, `courseKey` (`src/lib/storage/calendar-store.ts`); `OcMessage` (`oc/calendar-connect`, `oc/calendar-disconnect`, `oc/calendar-sync-now`, `oc/calendar-settings-changed`, `oc/calendar-has-canvas-tab`), `CalendarActionResult` (`src/lib/messages.ts`); `MAX_REMINDERS`, `MAX_REMINDER_MINUTES`, `MIN_WINDOW_WEEKS`, `MAX_WINDOW_WEEKS` (`src/lib/calendar/config.ts`).
- Produces: default export `CalendarSection` (`src/entrypoints/sidepanel/sections/Calendar.tsx`); adds `'calendar'` tab to `TABS` in `src/entrypoints/sidepanel/App.tsx`; adds `t.calendar` and `t.sidepanel.tabs.calendar` in `src/lib/strings.ts`.

- [ ] **Step 1: Write failing tests in `tests/unit/sidepanel/Calendar.test.tsx` and update `tests/unit/sidepanel/App.test.tsx`**
  - In `App.test.tsx`: assert 6 tabs including `t.sidepanel.tabs.calendar` (`'Calendar'`) and switching to it renders the Calendar heading.
  - In `Calendar.test.tsx`:
    - `'renders disconnected explanation (mentions Canvas calendar only) and "Connect Google Calendar" button sending oc/calendar-connect'`
    - `'renders connected email, last synced time + event count, default reminder chips (1 week, 24 hours, 6 hours, 1 hour), 4 weeks window, and active course checkboxes from state.coursesByOrigin (showing courseCode falling back to name)'`
    - `'Disconnect opens inline keep-vs-delete choice and sends deleteCalendar: false or true only on explicit choice'`
    - `'enforces Google reminder limits (max 5, max 4 weeks / 40320 min, no duplicates) and triggers oc/calendar-settings-changed'`
    - `'changing Sync ahead (1–8 weeks) or toggling a course saves origin|courseId in disabledCourses and triggers oc/calendar-settings-changed'`
    - `'shows "Open Canvas to sync" when oc/calendar-has-canvas-tab returns false, "Reconnect Google" on status=reconnect, Workspace error copy on status=workspace-blocked, school-account hint on connect cancel/error, "Your Canvas calendar was removed; recreated it" on notice=calendar-recreated, and "Couldn\'t delete the Canvas calendar; you can remove it in Google Calendar." on notice=calendar-delete-failed'`
    - `'treats stale syncing status (>5 min) as idle so Sync now remains actionable'`
- [ ] **Step 2: Run** `pnpm test tests/unit/sidepanel/Calendar.test.tsx tests/unit/sidepanel/App.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Add `t.calendar` strings and implement `Calendar.tsx` and `App.tsx`**
  Use the spec's exact strings (`"Connect Google Calendar"`, `"Connected as"`, `"Disconnect"`, `"Sync now"`, `"Reconnect Google"`, `"Your school blocks this app — connect a personal Google account"`, `"Open Canvas to sync"`, `"Your Canvas calendar was removed; recreated it"`, `"Couldn't delete the Canvas calendar; you can remove it in Google Calendar."`, and on connect cancel/failure include `"If you're using a school account, your school may block this app — try a personal Google account."`). Populate courses strictly from `state.coursesByOrigin` (`course.courseCode || course.name`). Treat `isSyncStale(state)` as idle.
- [ ] **Step 4: Verify** `pnpm test tests/unit/sidepanel/ && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/strings.ts src/entrypoints/sidepanel/App.tsx src/entrypoints/sidepanel/sections/Calendar.tsx tests/unit/sidepanel/App.test.tsx tests/unit/sidepanel/Calendar.test.tsx && git commit -m "feat: add Calendar settings section to side panel"`

---

### Task 12: Popup sync status line & "Sync now" button
Route: gemini — no trigger

**Files:**
- Modify: `src/entrypoints/popup/App.tsx`, `src/lib/strings.ts`, `tests/unit/popup/App.test.tsx`

**Interfaces:**
- Consumes: `getCalendarState`, `watchCalendar`, `isSyncStale` (`src/lib/storage/calendar-store.ts`); `OcMessage` (`oc/calendar-sync-now`, `oc/calendar-connect`, `oc/calendar-has-canvas-tab`), `CalendarActionResult` (`src/lib/messages.ts`); `t.popup` (`src/lib/strings.ts`).
- Produces: compact Calendar status bar above the footer in `src/entrypoints/popup/App.tsx` (adds no extra `switch`, `combobox`, or initial `alert`).

- [ ] **Step 1: Add failing tests in `tests/unit/popup/App.test.tsx`**
  - `'shows "Synced HH:MM" and "Sync now" button when connected with an open Canvas tab; clicking sends oc/calendar-sync-now'`
  - `'shows "Open Canvas to sync" when connected and no Canvas tab is open'`
  - `'shows "Reconnect Google" button when status is reconnect; clicking sends oc/calendar-connect'`
  - `'shows Workspace blocked message when status is workspace-blocked'`
  - `'hides Sync now and shows no alert when Google Calendar is disconnected'`
- [ ] **Step 2: Run** `pnpm test tests/unit/popup/App.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Update `src/lib/strings.ts` and `src/entrypoints/popup/App.tsx`**
  Load `getCalendarState()`, subscribe via `watchCalendar`, and query `{ type: 'oc/calendar-has-canvas-tab' }` when connected. Treat `isSyncStale(state)` as idle rather than stuck `"Syncing…"`. Render one status line above the footer when connected or in `reconnect`/`workspace-blocked` state with the matching action button (`"Sync now"` / `"Syncing…"` / `"Open Canvas to sync"` / `"Reconnect Google"`).
- [ ] **Step 4: Verify** `pnpm test tests/unit/popup/App.test.tsx && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/strings.ts src/entrypoints/popup/App.tsx tests/unit/popup/App.test.tsx && git commit -m "feat: add calendar sync status and Sync now button to popup"`

---

### Task 13: Publishing prerequisites, Privacy policy, About copy & README *(depends on Task 2 spike results for final scope)*
Route: gemini — no trigger

**Files:**
- Create: `PRIVACY.md`, `docs/google-verification.md`
- Modify: `README.md`, `src/lib/strings.ts`, `tests/unit/sidepanel/App.test.tsx`

**Interfaces:**
- Consumes: confirmed final `GOOGLE_SCOPES` from Task 2 spike & `src/lib/calendar/config.ts`.
- Produces: `PRIVACY.md`, `docs/google-verification.md`, updated `README.md`, updated `t.about.privacy` in `src/lib/strings.ts`.

- [ ] **Step 1: Update `tests/unit/sidepanel/App.test.tsx` for the updated `t.about.privacy` string**
  Update line 76 to assert `screen.getByText(t.about.privacy)` and verify `t.about.privacy` states that nothing goes to servers of ours and Canvas items are sent to the user's own Google Calendar only if they connect it.
- [ ] **Step 2: Run** `pnpm test tests/unit/sidepanel/App.test.tsx`. Expected: FAIL (`t.about.privacy` still has Project 1's wording).
- [ ] **Step 3: Write `PRIVACY.md`, `docs/google-verification.md`, and update `src/lib/strings.ts` and `README.md`**
  - `src/lib/strings.ts`: update `t.about.privacy` to state that nothing is sent to servers of ours and Canvas items go to the user's own Google Calendar only if they connect it.
  - `PRIVACY.md` (suitable for GitHub Pages): exact Canvas and Google data accessed, confirmed scopes, direct browser-to-Google transfer only when connected, zero developer servers/analytics/third-party sharing, storage areas (`session`/`local`/`sync`), and how to disconnect and revoke access.
  - `docs/google-verification.md`: copy-pasteable scope justification for Google's verification form, shot-by-shot demo video script/checklist (consent screen with client ID visible, connect, sync, update/done, disconnect), and pre-submission checklist (including the open product-name/trademark item).
  - `README.md`: add **Google Calendar sync** section, update **Privacy** and **Permissions** (`identity`, Google endpoints only when connected), and append the 6 manual release checks from the spec (connect, first sync, move a due date, submit something, delete an event in Google, disconnect).
- [ ] **Step 4: Verify** `pnpm test && pnpm typecheck && pnpm build`. Expected: ALL unit tests PASS, `tsc --noEmit` exits 0, `pnpm build` produces `.output/chrome-mv3` with no `google-spike.html` and no `key` in `manifest.json`.
- [ ] **Step 5: Commit** `git add PRIVACY.md docs/google-verification.md README.md src/lib/strings.ts tests/unit/sidepanel/App.test.tsx && git commit -m "docs: add privacy policy, Google verification materials and Calendar sync README"`
