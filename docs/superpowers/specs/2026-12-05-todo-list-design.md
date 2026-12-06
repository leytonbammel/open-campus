# open-canvas — Project 3: To-do list and due/missing on cards — Design

Date: 2026-12-05
Status: approved 2026-12-05

Builds on [Project 1: Foundation](2026-12-03-foundation-design.md) and [Project 2: Google Calendar sync](2026-12-05-calendar-sync-design.md). Read those first: their anti-goals, constraints, and data-layer rules still apply unless this document changes them. In particular, this project deliberately lifts Project 1's "read-only in Project 1" limit for one user-triggered write: marking a planner item complete or incomplete in Canvas when the user clicks a checkbox.

## Intent

Students using Canvas want two things right on the dashboard without hunting through individual courses: a quick read on each course card showing the current grade percentage plus how much work is due or missing, and a master to-do list in the right sidebar covering every active course — missing work first, then upcoming work in due-date order — with checkboxes to mark items off.

Project 1 already built the grade badge and per-card upcoming list, and Project 2 extended the Canvas planner data layer. Project 3 upgrades the course cards with due/missing counts and missing-first ordering, and adds the master to-do sidebar on both Canvas's classic dashboard and its newer widget dashboard.

## Goals

1. **Master to-do list in the dashboard right sidebar** *(chosen by the author)*: lists all active courses' graded work in one place — missing assignments first, then upcoming assignments in chronological order — replacing Canvas's own To Do list on the classic dashboard and adding a right-hand column in Canvas's empty sidebar slot on the new widget dashboard.
2. **Real check-off in Canvas** *(chosen by the author)*: clicking a checkbox marks the item complete in Canvas through the Planner overrides API (`marked_complete`), so completion syncs across devices, shows up in Canvas's planner, and causes Google Calendar sync to add the `✓ ` prefix on its next sync with no calendar code changes.
3. **Clear definition of missing work** *(chosen by the author)*: includes anything past due and not submitted, graded, or marked complete within a configurable lookback window (default 14 days), plus anything Canvas itself flags as missing (`submissions.missing` from the planner and older items from `/api/v1/users/self/missing_submissions` with no age limit).
4. **Due and missing summary on dashboard cards** *(chosen by the author)*: keeps the existing grade badge and upcoming list, adds a compact count line (for example, `3 upcoming · 1 missing`), and puts missing items at the top of each card's list in red.
5. **Focused on graded work** *(chosen by the author)*: tracks assignments, quizzes, and graded discussions only — no planner notes, ungraded discussions, pages, or calendar events.

## Non-goals

- Other Project 3 roadmap items (ring styles, widgets, timer, card image cropping, theme auto-rotate) — separate projects/designs later.
- A duplicate to-do tab in the Chrome side panel or toolbar popup.
- Creating, editing, or deleting Canvas planner notes (personal to-dos).
- Dismissing/ignoring items via Canvas's To Do `ignore` endpoint (separate from planner completion).
- Displaying ungraded discussions, pages with to-do dates, announcements, or Canvas calendar events in the to-do list.
- Any new permissions or network destinations.

## Anti-goals (failure even if it "works")

- **Writing to Canvas without a click.** The extension must never send a `POST` or `PUT` to Canvas except in direct response to the user toggling a checkbox. Page loads, refreshes, and settings changes stay strictly read-only.
- **Making Canvas feel slow.** Data fetches and panel rendering run after DOMContentLoaded and never block theming or the dashboard layout.
- **Breaking Canvas's React DOM.** The extension inserts its panel only into `#right-side` (which Canvas's React dashboard does not own), never inside React-managed subtrees such as `[data-widget-dashboard-dark-root]` or `[data-testid="dashboard-tabs"]`.
- **Touching quizzes or proctoring.** Quiz-taking pages (`/courses/.../quizzes/.../take`, `quiz-lti`, `canvadocs`) and LockDown Browser remain completely untouched.
- **New network destinations.** All requests stay same-origin to the user's own Canvas instance using the existing browser session. No servers, analytics, or third-party endpoints.

## Constraints

- **Two Canvas dashboard layouts exist in the wild.**
  - *Classic dashboard:* `<body>` has `.with-right-side`, and Canvas renders its own To Do list inside `#right-side` (`.Sidebar__TodoListContainer`).
  - *Widget dashboard* (used by the author's school): `<body>` has `.full-width` (and no `.with-right-side`), `[data-widget-dashboard-dark-root]` and `[data-testid="dashboard-tabs"]` render Dashboard and Courses tabs, there is a `switch-to-old-dashboard-button`, and `#right-side-wrapper` / `<aside id="right-side">` is still present in the server-rendered shell as an empty hidden container.
- **Canvas CSRF protection on writes.** Same-origin `POST`/`PUT` calls to `/api/v1/planner/overrides` require `X-CSRF-Token` set to the URL-decoded `_csrf_token` cookie value, plus `X-Requested-With: XMLHttpRequest` and `credentials: 'same-origin'`. Error messages must never include response bodies (they can carry grades or personal data).
- **Canvas API rate limits and caching.** Cards and the to-do sidebar run on the same dashboard page and need the same planner/course/missing data. They must share one page-level store so data is fetched once per page, and writes must invalidate the relevant cache entries immediately so reloads and Calendar sync see the new state.
- **Content-script styling rules.** Content scripts stay plain DOM inside Shadow DOM hosts (no React in content scripts), matching `card-extras.ts`. Global stylesheet rules are checked by `tests/unit/content/styles-scoping.test.ts`; any non-themed layout rules for the to-do sidebar must be explicitly scoped under `html.oc-todo-active` / `html.oc-todo-column` and exempted in the scoping test like `cards.css` (Ruling A), so the to-do list works whether theming is on or off.
- **Storage limits.** `todoSettings` and `cardSettings` live in `chrome.storage.sync` (8,000-byte per-item cap enforced by `writeSync`).

## Approaches considered

**Where the master to-do list lives**

- **Dashboard right sidebar, replacing Canvas's To Do on classic and adding a right-hand column via `#right-side` on the widget dashboard — chosen by the author.** Keeps everything on the Canvas dashboard itself, matches BetterCampus's layout on both dashboard variants, and avoids touching Canvas's React-managed DOM.
- Chrome side panel only. Dropped: forces the user to keep Chrome's side panel open and separates the list from the course cards.
- A section above the course cards or a floating drawer. Dropped: pushes cards down or overlaps page content.

**What checking an item off does**

- **Marks it complete in Canvas via the Planner overrides API (`marked_complete`) — chosen by the author.** Syncs across browsers and devices, updates Canvas's own planner, and automatically flows into Project 2's Google Calendar sync (which already reads `planner_override.marked_complete` for the `✓ ` prefix).
- Local-only `chrome.storage` checklist. Dropped: doesn't sync with Canvas or Google Calendar.
- Canvas's To Do `ignore` action. Dropped: hides items only from Canvas's legacy sidebar without marking them done in the planner.

**What counts as missing**

- **Past-due incomplete items within a configurable lookback window (default 14 days), plus anything Canvas flags missing (including older items via `/api/v1/users/self/missing_submissions`) — chosen by the author.** Catches both recent past-due items Canvas hasn't flagged yet and older missing assignments that teachers still leave open, without flooding the list with years-old unflagged work.
- Only Canvas's `missing_submissions` endpoint. Dropped: misses items whose deadline just passed before a late/missing policy marks them.
- All past-due items with no time limit. Dropped: unsubmitted optional or old-term items would pile up forever.

## Design

### Pieces and where they run

- **Canvas data layer (`src/lib/canvas/`)** extends `UpcomingItem` with override and assignment metadata, adds `getMissingSubmissions`, adds prefix-based cache invalidation, and introduces a small CSRF-aware write helper (`write.ts`) for `setPlannerComplete`.
- **Pure to-do model (`src/lib/todo/model.ts`)** merges planner items and missing submissions into sorted `missing` and `upcoming` lists, applies the current page's optimistic check-off overlay, and computes per-course counts.
- **Settings (`src/lib/storage/todo-settings.ts`, `src/lib/storage/settings.ts`)** stores `todoSettings` and `cardSettings.showCounts` in `chrome.storage.sync`.
- **Dashboard content script (`src/content/todo/`, `src/content/cards/`)** shares one page-level `todo-store` between the course cards and the right-sidebar panel, mounts the panel inside `#right-side` using a Shadow DOM host, and runs only on the dashboard (`classifyPage === 'dashboard'`) outside quiz/LockDown pages.
- **Side panel (`src/entrypoints/sidepanel/`)** adds a **To-do** tab right after **Cards** and updates the **Cards** section with the new count toggle and labels. No popup changes.

### Data layer and Canvas writes

- **`UpcomingItem` (`src/lib/canvas/types.ts`)** gains three fields while keeping every existing field and semantic (`done`, `completed`, `missing`) unchanged:
  - `assignmentId: string | null` — the item `id` when `plannableType === 'assignment'`, or `plannable.assignment_id` (if present) for quizzes and graded discussions.
  - `overrideId: string | null` — `planner_override.id` when present.
  - `markedComplete: boolean` — `planner_override.marked_complete === true`.
- **`getMissingSubmissions(courseIds: string[]): Promise<PaginatedResult<UpcomingItem>>` (`src/lib/canvas/endpoints.ts`)**:
  - Skips the network call and returns `{ items: [], complete: true }` when `courseIds` is empty.
  - Calls `GET /api/v1/users/self/missing_submissions?include[]=planner_overrides&filter[]=submittable&per_page=100` plus `&course_ids[]=<id>` for each sorted unique course id, via `canvasGetAllComplete`.
  - Cached for 5 minutes under key name `missing:<sorted courseIds joined by ,>`.
  - Maps each Canvas Assignment record to `UpcomingItem`:
    - If `is_quiz_assignment === true` or `quiz_id != null`: `plannableType: 'quiz'`, `id: toId(quiz_id) ?? assignmentId`.
    - Else if `discussion_topic.id != null`: `plannableType: 'discussion_topic'`, `id: toId(discussion_topic.id)`.
    - Else: `plannableType: 'assignment'`, `id: assignmentId`.
    - `assignmentId`: the assignment's `id`; `title`: `name`; `dueAt`: `due_at`; `courseId`: `course_id`; `url`: via `resolveSameOriginUrl(html_url)`; `isGraded: true`; `missing: true`; `overrideId`: `planner_override.id`; `markedComplete`, `completed`, `done`: `planner_override.marked_complete === true`.
- **Planner window fetch:** reuses `getCalendarPlannerItems(from, to)` where `from` is start of local today minus `lookbackDays` and `to` is end of local today plus `upcomingDays`.
- **Cache invalidation (`src/lib/canvas/cache.ts`)**: `invalidateCached(namePrefixes: string[]): Promise<void>` looks up the current origin and `getSelfId()` and removes only `apiCache:<origin>|<userId>|<name>` entries whose `<name>` starts with one of `namePrefixes`. Called with `['planner:', 'missing:']` after a successful planner write.
- **Write helper (`src/lib/canvas/write.ts`)**:
  - `canvasSend<T>(method: 'POST' | 'PUT', path: string, body: unknown): Promise<T>` enforces same-origin `/api/v1/...` paths (refusing cross-origin URLs just like `canvasFetch`), uses `credentials: 'same-origin'`, sends `Content-Type: application/json`, `Accept: application/json`, `X-Requested-With: XMLHttpRequest`, and `X-CSRF-Token` parsed and URL-decoded from the `_csrf_token` cookie in `document.cookie`.
  - Missing `_csrf_token` cookie throws `new CanvasApiError(0, 'no-csrf')`.
  - Strips Canvas's `while(1);` prefix before JSON parsing. Never retries writes automatically. Never puts response bodies into `CanvasApiError` messages.
- **`setPlannerComplete(target: { plannableType: PlannableType; id: string; overrideId: string | null }, complete: boolean): Promise<{ overrideId: string }>`**:
  - When `overrideId` is non-null: `PUT /api/v1/planner/overrides/<encoded overrideId>` with `{ marked_complete: complete }`.
  - When `overrideId` is null: `POST /api/v1/planner/overrides` with `{ plannable_type: target.plannableType, plannable_id: target.id, marked_complete: complete }`.
  - Extracts and returns `{ overrideId }` from the response's `id`.

### Settings

- New `todoSettings` key in `chrome.storage.sync` (`src/lib/storage/todo-settings.ts`), reusing `mergeValid`, `readSync`, `writeSync`, and `withStorageLock` from `settings.ts`, plus `watchTodoSettings`:
  - `enabled: boolean` (default `true`)
  - `upcomingDays: number` (default `14`, integer clamped `1–28`)
  - `lookbackDays: number` (default `14`, integer clamped `1–60`)
  - `includeCanvasMissing: boolean` (default `true`)
  - `font: string | null` (default `null`, matching theme/Canvas; or `'system-sans'` / `'system-serif'` / `'system-mono'` / any font in `FONTS`)
  - `fontSize: number` (default `16`, integer clamped `11–18` px)
- `CardSettings` (`src/lib/storage/settings.ts`) gains `showCounts: boolean` (default `true`), `font: string | null` (default `null`), and `fontSize: number` (default `14`, integer clamped `10–18` px), with `gradient`, `showGrades`, `showAssignments`, and `showPastDue` also defaulting to `true`.
- `CardSettings.showPastDue` keeps its existing storage key for backwards compatibility, and now controls whether missing assignments appear first at the top of each card's list (relabeled in the UI to "Show missing assignments first").
- The `upcomingDays`, `lookbackDays`, and `includeCanvasMissing` settings in `todoSettings` also govern the dashboard cards, so card counts/lists and the sidebar always agree.

### Pure model and counts

`src/lib/todo/model.ts` is pure (zero DOM or I/O):

- `TodoItem`: `{ key, plannableType, id, assignmentId, courseId, title, dueAt, url, overrideId, section: 'missing' | 'upcoming', checked }`.
- `buildTodoModel({ plannerItems, canvasMissing, settings, now, checked })` returns `{ missing: TodoItem[]; upcoming: TodoItem[] }`:
  - **Eligibility:** `plannableType` is `'assignment'`, `'quiz'`, or `'discussion_topic'`; `isGraded === true`; `courseId !== null`; `dueAt` parses to a finite timestamp.
  - **Completion:** exclude any item already completed in Canvas (`item.completed === true`).
  - **Missing section:**
    - Planner items with `dueMs < nowMs` where either `dueMs >= startOfLocalDay(now) - lookbackDays` or `item.missing === true`.
    - Plus `canvasMissing` items when `settings.includeCanvasMissing` is `true` (excluding any already completed in Canvas).
    - Deduplicated by `assignmentId` when present, falling back to `${plannableType}:${id}`. When an item appears in both sources, the planner item wins (it carries the fresher planner state and `plannable_type`/`plannable_id`).
  - **Upcoming section:** planner items with `nowMs <= dueMs <= endOfLocalDay(now + upcomingDays)`.
  - **Ordering:** both `missing` and `upcoming` sort by due date ascending (oldest missing first; soonest upcoming first), with case-insensitive `title` (then `key`) as deterministic tie-break.
  - **Optimistic check-off overlay:** `checked: ReadonlyMap<string, boolean>` marks items toggled during the current page view. Checked items remain visible in place (rendered struck through) until the next page load/reload, so the user can immediately uncheck a misclick without the row vanishing.
- `countsByCourse(model)` returns `Map<string, { upcoming: number; missing: number }>` counting only unchecked items (`!item.checked`), so checking off a row in the sidebar updates the course card's count immediately.

### Page-level store

`src/content/todo/todo-store.ts` exposes a page-level singleton `getTodoStore()` shared by `start-cards.ts` and `start-todo.ts`, so active courses, planner items, and missing submissions are fetched once per dashboard load instead of twice:

- State: `{ status: 'loading' | 'ready' | 'error', model: TodoModel, courses: Map<string, ActiveCourse>, writeError: string | null }`.
- API: `subscribe(listener)`, `getState()`, `ensureLoaded()`, `refresh(options?: { bypassCache?: boolean })`, `toggle(key: string, checked: boolean)`.
- Watches `watchTodoSettings` and rebuilds the model (re-fetching if windows widened or `includeCanvasMissing` turned on) whenever settings change live.
- **Optimistic toggle:** `toggle(key, checked)` sets the overlay map entry and notifies subscribers immediately, then calls `setPlannerComplete`. On success, it stores the returned `overrideId` on the in-memory item (so an immediate uncheck uses `PUT` instead of a second `POST`), clears `writeError`, and calls `invalidateCached(['planner:', 'missing:'])`. On failure, it reverts the overlay entry to its previous value, sets `writeError`, and notifies subscribers. Unchecking sends `marked_complete: false` through the exact same path.

### Dashboard cards

- `start-cards.ts` stops calling `getUpcomingItems` directly and reads from `getTodoStore()` whenever `cardSettings.showAssignments || cardSettings.showCounts`. (`getUpcomingItems` stays exported from `endpoints.ts` for backwards compatibility.)
- `card-extras.ts`:
  - **Count line** (when `showCounts` is enabled): renders a compact summary line above the assignment list — e.g. `3 upcoming · 1 missing`, omitting whichever count is zero, or `Nothing due` when both are zero. The missing segment uses `var(--oc-overdue-color, #c62828)`.
  - **Per-card list** (when `showAssignments` is enabled): takes that course's unchecked items from the shared model — missing items first (when `showPastDue` is on, labelled `missing · <Mon D>` in red), followed by upcoming items — capped at `assignmentCount`.
  - **Intentional behavior change:** per-card lists now show graded work within the configured `upcomingDays` / `lookbackDays` windows (matching the sidebar) rather than unbounded future planner items.

### Sidebar slot and layout

`src/content/todo/todo-dom.ts` and `src/content/styles/todo.css` (imported from `src/content/styles/index.css`):

- Runs only on dashboard pages (`classifyPage(url) === 'dashboard'`) and only when `todoSettings.enabled` is `true`.
- **Classic dashboard** (`body.classList.contains('with-right-side')`):
  - Inserts `<oc-todo-panel>` as the first child of `#right-side` and adds `html.oc-todo-active`.
  - `todo.css` hides Canvas's native `.Sidebar__TodoListContainer` under `html.oc-todo-active`.
- **Widget dashboard** (no `with-right-side`, and `[data-widget-dashboard-dark-root]` or `[data-testid="dashboard-tabs"]` is present):
  - Adds `html.oc-todo-active` and `html.oc-todo-column`, and inserts `<oc-todo-panel>` into the empty server-rendered `#right-side` (never into React-managed nodes).
  - `todo.css` reveals `#right-side-wrapper` at Canvas's standard 288px column width beside `#content-wrapper` (flex/column layout verified against the saved `canvas-dashboard.html` snapshot in Playwright). Because `#right-side-wrapper` sits outside the Dashboard/Courses tabs, the to-do column stays visible on both tabs.
- **Resilience:** mounting is idempotent; a `MutationObserver` re-attaches the host if Canvas replaces or clears `#right-side` during navigation/hydration, and cleans up classes and host cleanly when disabled.
- **`fullWidth` precedence:** `html.oc-dashboard-full` (from `cards.css`) continues to hide `#right-side-wrapper` even when `oc-todo-column` is set, so the user's explicit full-width setting wins. The side panel displays a notice when both are enabled.

### To-do panel

`src/content/todo/todo-panel.ts` renders plain DOM inside an open Shadow DOM root (`<oc-todo-panel>`), exporting `TODO_PANEL_CSS` for the visual harness. All dynamic strings are set with `textContent` — never `innerHTML`.

- **Header:** `"To do"` heading and a **Refresh** button (calls `store.refresh({ bypassCache: true })`).
- **Sections:** `"Missing (N)"` (red accent) followed by `"Upcoming (N)"`. Empty sections are omitted when the other has items; when both are empty, render `"You're all caught up."`.
- **Rows:** each row contains:
  - a native `<input type="checkbox">` with an accessible label naming the item title;
  - the course code (falling back to course name);
  - the item title as an `<a>` link (using the same-origin validated URL);
  - the due text from `formatDue` (missing rows show `missing · <Mon D>` in red).
  - Checked items stay in place with strike-through styling and dimmed text so they can be unchecked.
- **Truncation:** each section shows the first 10 rows by default with a `"Show N more"` button to expand the rest.
- **States & accessibility:** loading indicator; load error with a **Retry** button; dismissible/inline write-error banner (`"Couldn't mark that done in Canvas. Try again."`); and an `aria-live="polite"` status region announcing refreshes, completions, and errors.
- **Theming:** styles reference `--oc-*` CSS custom properties with sensible light fallbacks (e.g. `var(--oc-text-0, #2d3b45)`, `var(--oc-bg-1, #ffffff)`, `var(--oc-border, #c7cdd1)`, `var(--oc-overdue-color, #c62828)`), so the panel stays readable both with a theme active (light or dark) and with theming off.
- **Entrypoint wiring:** `src/entrypoints/canvas.content/index.ts` calls `startTodo(document)` inside the dashboard branch after `DOMContentLoaded` when `isCanvasDocument(document)` is true.

### Side panel UI

- Add `'todo'` to `SIDEPANEL_TABS` (`src/lib/sidepanel-nav.ts`) immediately after `'cards'`, rendered by `src/entrypoints/sidepanel/sections/Todo.tsx`:
  - Toggle: **"Show to-do list on the dashboard"** with hint *"Replaces Canvas's To Do list. Checking an item marks it done in Canvas."*
  - Number inputs: **Upcoming window (days)** (`1–28`, default `14`) and **Missing lookback (days)** (`1–60`, default `14`), with note *"Also used by course card counts and lists."*
  - Toggle: **"Include older work Canvas marks missing"** (default on).
  - Appearance controls: **Font** dropdown ("Match theme / Canvas", System fonts, Google Fonts) and **Font size (px)** (`11–18`, default `16`).
  - Conditional notice when `cardSettings.fullWidth` is enabled explaining that full-width dashboard hides the right sidebar.
- **Cards section (`src/entrypoints/sidepanel/sections/Cards.tsx`)**:
  - Add toggle **"Show due and missing counts"** (`showCounts`), plus **Font** dropdown and **Font size (px)** (`10–18`, default `14`) for card details.
  - Relabel `showPastDue` toggle to **"Show missing assignments first"**.
  - Update the `fullWidth` toggle hint to mention that it also hides the to-do list sidebar.
- All user-visible copy lives in `src/lib/strings.ts`. No popup changes.

### Manifest, privacy and docs

- **Manifest:** no new permissions or host permissions.
- **Privacy & README updates:**
  - Document that open-canvas now makes one type of write to the user's own Canvas instance (marking a planner item done or undone via `/api/v1/planner/overrides`), and only when the user clicks a checkbox in the to-do list.
  - Update `README.md` (features, privacy section, and manual release checks), `PRIVACY.md`, and the **About** section copy in `src/lib/strings.ts`.

### Testing

- **Unit tests (Vitest + happy-dom):**
  - Data layer: extended `UpcomingItem` mapping, `getMissingSubmissions` mapping/pagination/caching/empty-courses skip, `invalidateCached` prefix scoping.
  - Canvas writes: CSRF cookie decoding, `POST` vs `PUT`, missing-CSRF error, cross-origin rejection, error message redaction (no response body).
  - Storage: `todoSettings` defaults, clamping, corrupt-key recovery, size guard, watcher; updated `cardSettings` defaults (`showCounts`).
  - Pure model: window boundaries across local day edges (using `tests/setup/tz.ts`), graded-only filtering, completion exclusion, dedupe precedence between planner and `missing_submissions`, sort order, check-off overlay, and `countsByCourse`.
  - Store: single shared fetch, optimistic toggle & revert on error, `overrideId` capture on `POST` -> `PUT` uncheck, cache invalidation.
  - Cards: count line formatting, missing-first ordering, shared store integration.
  - DOM/panel/CSS: classic vs widget dashboard detection, `fullWidth` precedence, MutationObserver re-attach, panel rendering/show-more/error states/no `innerHTML`, stylesheet scoping test update, content-script entrypoint test update.
  - Side panel: `Todo.test.tsx`, updated `Cards.test.tsx` and `App.test.tsx`.
- **Visual harness (Playwright, `tests/visual/themes.spec.ts`):** mount a fixture to-do panel with `TODO_PANEL_CSS` into `canvas-dashboard.html` with `oc-todo-active oc-todo-column` across every preset; verify contrast >= 4.5 on the panel, verify `#right-side-wrapper` is visible (~288px wide and positioned to the right of the cards container), and save screenshots to `tests/visual/output/`.
- **Manual release checks** (added to `README.md`) on a live Canvas account:
  - To-do column renders beside course cards on the widget dashboard.
  - To-do list replaces Canvas's native To Do on the classic dashboard.
  - Checking an item marks it done in Canvas's planner and persists after page reload.
  - Unchecking reverts it in Canvas.
  - A checked item gains the `✓ ` prefix in Google Calendar after **Sync now**.
  - Card count line matches the sidebar counts.
  - Quiz-taking page remains untouched.

## How development will run

Implementation runs task-by-task following `docs/superpowers/plans/2026-12-05-todo-list.md`, with each task verified by unit tests (`pnpm test`), type checking (`pnpm typecheck`), and builds (`pnpm build` from Task 7 onward) before committing.

## Left to the builder

- Exact spacing, typography, checkbox visual styling, and shadow-DOM micro-layout inside `TODO_PANEL_CSS` and `CARD_EXTRAS_CSS`, within the 4.5:1 contrast floor.
- Exact wording of aria-live announcements and minor helper labels (all stored in `src/lib/strings.ts`).
- Whether `todo-store` exposes a reset helper strictly for tests.
- Minor helper factoring inside `src/content/todo/`.

## Open items

Confirm these four behaviors against a live Canvas account during or right after implementation:

1. **Override `plannable_type` / `plannable_id` for quizzes and graded discussions:** Confirm whether `POST /api/v1/planner/overrides` accepts the planner item's own `plannable_type` (`quiz` / `discussion_topic`) and `plannable_id`, or expects `assignment` + `assignment_id`. Default implementation sends the planner item's own `plannable_type` and `id`.
2. **`missing_submissions` fields for quizzes and discussions:** Confirm whether Canvas's `/api/v1/users/self/missing_submissions` payload includes `quiz_id` and `discussion_topic.id` on non-standard assignments so they deduplicate cleanly against planner items.
3. **Widget-dashboard flex CSS on the live page:** Confirm the exact container rules needed so `#right-side-wrapper` sits cleanly beside `#content-wrapper` on live widget dashboards (as well as in the captured `canvas-dashboard.html` snapshot).
4. **`POST /api/v1/planner/overrides` when an override already exists:** Confirm what status Canvas returns if a student already created an override in another tab and we `POST` without an `overrideId`. If Canvas rejects with 400/409/422, fall back to re-fetching the planner item to obtain its `overrideId` and retrying via `PUT`.
