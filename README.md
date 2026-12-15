# OpenCampus

Themes and dashboard upgrades for Canvas LMS. Free, open source, and built for Chrome (Manifest V3).

## What it does

- **Themes:** 8 built-in presets (Paper, Meadow, Dune, Harbor, Midnight, Graphite, Pine, and Plum; Harbor and Graphite use a Google Font, marked **Google Font** in the theme lists), unlimited custom themes, a theme editor with live preview in your open Canvas tab, and import/export via `.json` file or shareable text code (`oc1:...`).
- **Dark mode:** Pick separate light and dark themes and choose when dark mode is active: Always, Never, Match device, or Schedule. A schedule is a daily window in local time (start and end, which may cross midnight) that repeats every day; a start equal to the end means dark mode never turns on.
- **Dashboard cards:** Customize course card colors and image URLs (from your theme or per-course), toggle card header gradients, condensed cards, and image color overlays, show current grades (with an optional hover-only mode), show compact due and missing assignment counts, display missing-first and upcoming assignments (with configurable count, font, and font size), and enable a full-width dashboard layout.
- **Dashboard sidebar (To-do, Announcements, Completed & Course Progress Bars):** A tabbed right-sidebar on the dashboard (replacing Canvas's native To Do on the classic dashboard and adding a right-hand column on the widget dashboard), all enabled by default and customizable in the side panel:
  - **Unified time window dropdown:** A dropdown at the top of the sidebar (**Week** by default — past 7 days & next 7 days — plus **Day**, **Month**, **Semester**, and **Custom** with inline Past/Next day inputs) that applies across Course Progress Bars, To-do, Announcements, and Completed.
  - **Course progress bars:** Per-course completion bars above the lists for all or selected active courses, hiding courses with no work due in the active window by default (customizable in the side panel) and updating live when you check items off.
  - **To-do tab:** Missing graded work first, then upcoming graded work in due-date order. Checking an item off marks it complete in Canvas's planner (and causes Google Calendar sync to add the `✓ ` prefix on its next sync).
  - **Announcements tab:** Aggregates recent announcements from all or selected courses with unread indicators and optional plain-text preview snippets.
  - **Completed tab:** Shows recently finished assignments sorted with **Graded** (including optional earned scores) above **Ungraded** by recency descending by default, with customizable sort order, grouping, and score visibility.
- **Course grade calculator:** Visible exclusively on course Grades pages (`/courses/.../grades`). Calculates the average percentage and exact points needed on upcoming/ungraded assignments to reach a target class grade (supporting weighted assignment groups, drop rules, quick presets/course grading schemes, and pinning hypothetical scores on individual assignments to solve for the rest). Customizable in the side panel's **Grades** tab and on by default.
- **Popup and side panel:** Use the toolbar popup for quick theme switching, dark mode toggles, Google Calendar sync status / **Sync now**, AI access status, and enabling custom school domains; open the side panel (scoped to the Canvas tab where you opened it) for the full theme editor, card customization, to-do / progress / announcements / completed settings, grade calculator settings, dark mode schedule, Google Calendar sync settings, AI access settings, and site management.
- **Google Calendar sync (optional):** Sync upcoming Canvas assignments, quizzes, graded discussions, and Canvas calendar events into a dedicated **"Canvas"** secondary calendar in Google Calendar with customizable reminders.
- **AI access via MCP (optional):** Connect external AI assistants (such as Claude or ChatGPT) to read your allowlisted Canvas courses — syllabi, assignments, modules, files (including local PDF/PPTX/DOCX text extraction), announcements, discussions, grades, and upcoming items — through a read-only remote MCP server bridged to your live browser session.
- **Custom school domains:** Works automatically on `*.instructure.com` sites. If your school hosts Canvas on its own domain, open it and click **Use on this site** in the popup to grant access one site at a time.
- **Covered pages:** Themes the Canvas navigation shared by every page (the global nav sidebar and its slide-out tray) and these pages:
  - Dashboard (and Dashboard with global nav tray open)
  - Course home
  - Modules
  - Assignments list and individual assignment pages
  - Syllabus
  - Grades
  - Calendar
  - Inbox (Conversations)
  - Discussions
  - Announcements
  - Files
- **Quiz and proctoring safety:** Leaves quiz-taking pages (`/courses/.../quizzes/.../take`, `quiz-lti`, `canvadocs`) and LockDown Browser / Respondus untouched.

## Install from source

Requires **Node 22** and **pnpm**.

1. Install dependencies:
   ```bash
   pnpm install
   ```
2. Build the production extension:
   ```bash
   pnpm build
   ```
3. Open `chrome://extensions` in Chrome and turn on **Developer mode**.
4. Click **Load unpacked** and select `.output/chrome-mv3`.

For development with live reload, run `pnpm dev` and load `.output/chrome-mv3-dev` (or the output directory printed by WXT).

## Google Calendar sync

Google Calendar sync is optional and off until you click **Connect Google Calendar** in the side panel's **Calendar** tab.

- **Dedicated calendar:** Creates one secondary calendar named **"Canvas"** in your Google Calendar and only ever modifies calendars it created. Your primary calendar and other calendars are never read or touched.
- **What syncs:** Upcoming assignments, quizzes, graded discussions, and Canvas calendar events (course and personal) from your active courses within your chosen lookahead window (default **4 weeks**, configurable from **1 to 8 weeks**). Items with no due date are skipped.
- **Reminders & completion:** Sets popup reminders on every synced event (default **1 week**, **24 hours**, **6 hours**, and **1 hour** before; up to 5 reminders, up to 4 weeks before; all-day events get one reminder at 9:00 the day before). Submitted, graded, or completed assignments/quizzes are prefixed with `✓ ` and have their reminders removed.
- **Per-course control & deletes:** Toggle individual courses on or off in the side panel. Events you manually delete in Google Calendar stay deleted on future syncs, including after a disconnect and reconnect that keeps the **"Canvas"** calendar. Events the extension removed itself (a course turned off, a shorter window, or a due date moved past the window) come back when the item is in the window again, also after such a reconnect. The extension tells the two apart with `deletedByExtension` records, kept per calendar for 180 days. If the **"Canvas"** calendar is deleted, the next connect creates a new one and syncs everything into it.
- **When sync runs:** Automatically when you load a Canvas page if more than 30 minutes have passed since the last sync, or immediately via **Sync now** in the side panel or toolbar popup (requires an open Canvas tab).
- **Any Google account:** Sign-in uses `chrome.identity.launchWebAuthFlow`, so you can connect any Google account without signing in to Chrome. Note that some school-managed Google Workspace accounts block third-party apps; if yours does, connect a personal Google account instead.
- **Disconnecting:** Open the side panel → **Calendar** tab → **Disconnect**. You will be asked whether to keep or delete the **"Canvas"** calendar (defaulting to **keep**). Disconnect asks Google to revoke access when a valid access token is available (renewing one silently if needed); if none is available, for example because you are signed out of Google, no revoke request is sent and you should remove access at the link below. Disconnect always deletes the access token from the browser and resets local connection state (`calendarSettings` and, when keeping the calendar, `calendarIds` remain in `chrome.storage.sync`, and the kept calendar's `deletedByExtension` records remain in `chrome.storage.local`). You can confirm or remove access anytime at [https://myaccount.google.com/permissions](https://myaccount.google.com/permissions).
- **Known limitation (reinstall & uninstall):** Uninstalling OpenCampus removes the data stored on this device (`local` and `session`); settings in `chrome.storage.sync` are handled by Chrome Sync and may be restored if you reinstall on a synced browser, and the **"Canvas"** calendar and its events stay in Google Calendar until you delete them. Under the narrow `calendar.app.created` scope, Google does not let the extension list your calendars — OpenCampus finds its **"Canvas"** calendar again only through the calendar ID stored in `chrome.storage.sync`. If that record is lost (for example, reinstalling without Chrome Sync enabled, or clearing sync storage), the next connect creates a new **"Canvas"** calendar and the old one remains in Google Calendar for you to delete manually. Reinstalling also removes the `deletedByExtension` records from this device, so events the extension removed before then are treated like events you deleted and are not brought back.

For setting up your own Google Cloud OAuth client during development, see [docs/google-cloud-setup.md](docs/google-cloud-setup.md). For Google OAuth verification materials, see [docs/google-verification.md](docs/google-verification.md). For Chrome Web Store permission and privacy disclosures, see [docs/chrome-web-store-disclosures.md](docs/chrome-web-store-disclosures.md).

## AI access (MCP, optional)

AI access is optional and **off by default**. When turned on in the side panel's **AI access** tab, OpenCampus exposes a read-only Model Context Protocol (MCP) server for your Canvas courses so you can use them in remote MCP clients (such as Claude or ChatGPT) without needing Canvas API tokens or local bridge installs:

- **How pairing works:**
  1. Turn on **AI access** in the side panel → **AI access** tab. OpenCampus registers an anonymous connector URL (`<relay>/u/<user_id>/mcp`) and connects to the stateless OpenCampus relay over an authenticated outbound WebSocket.
  2. Paste your Connector URL into your AI client as a remote MCP server.
  3. Your AI client opens an OAuth 2.1 authorization page showing a 6-character pairing code (`XXX-XXX`). Confirm the same code in the side panel's **AI access** tab and click **Approve**.
- **Read-only by design (11 tools):** `list_courses`, `get_course_syllabus`, `list_assignments`, `get_assignment`, `list_modules`, `list_course_files`, `read_file`, `list_announcements`, `list_discussions`, `get_grades`, and `get_upcoming`. The extension strictly enforces GET-only access and never imports or executes any Canvas write paths.
- **Per-course allowlist & local file extraction:** Choose exactly which active courses AI clients may read in the **AI access** tab (requests for unchecked courses are refused locally). `read_file` downloads course files (PDF, PPTX, DOCX, HTML, plain text, capped at 20 MiB) directly in Chrome and extracts text locally inside Chrome's hidden offscreen document — raw binary files never transit the relay.
- **Visibility & instant revocation:** The toolbar icon shows an **`AI`** badge while an AI session is active (and **`!`** while a pairing request awaits approval), and the popup shows a status bar linking to the **AI access** tab. Toggle **AI access** off to disconnect immediately, or click **Disconnect all sessions** to revoke all OAuth 2.1 grants and tokens on the relay.
- **Local relay development:** The open-source Cloudflare Workers + Durable Objects relay lives in [`relay/`](relay/). Run `pnpm --dir relay dev` (listens on `http://localhost:8787`, which is the default `VITE_MCP_RELAY_URL` in development builds). For production builds, set `VITE_MCP_RELAY_URL` to your deployed relay URL.

## Privacy

See the full [Privacy Policy](PRIVACY.md).

OpenCampus has no accounts, no analytics, no telemetry, no ads, and no sale of user data. Core features and Google Calendar sync communicate only with your Canvas site and (if connected) Google directly from your browser. Optional **AI access (MCP)** routes read-only tool calls through a stateless OpenCampus relay on Cloudflare Workers that stores only an anonymous `user_id`, a salted SHA-256 secret hash, and OAuth grant metadata — never Canvas content, grades, file contents, or tool logs.

The only network requests the production build (`pnpm build`) makes are:
- **Your own Canvas site (and Canvas's file storage CDN during `read_file`):** API requests using your existing browser session to read active courses, course grades, upcoming planner items, missing submissions, course announcements, course assignments/submissions, assignment groups/grading schemes (on course Grades pages), Canvas calendar events, and — when AI access is enabled — syllabi, modules, discussions, and course files. Only when you click a checkbox in the dashboard to-do list does OpenCampus send a same-origin planner override write (`POST`/`PUT /api/v1/planner/overrides`) to mark that item complete or incomplete in Canvas.
- **OpenCampus AI access relay (only when you turn on AI access):** Registers an anonymous `user_id`, opens an authenticated outbound WebSocket, approves/denies pairing requests, relays read-only MCP tool calls/responses to your paired AI client, and revokes sessions when you click **Disconnect all sessions**.
- **Google (only after you click "Connect Google Calendar", and only from the background service worker):**
  - `https://accounts.google.com/` — OAuth sign-in and silent token renewal.
  - `https://www.googleapis.com/` — Google Calendar API v3 (for the **"Canvas"** calendar only) and OAuth2 userinfo (to read the connected account's email address).
  - `https://oauth2.googleapis.com/` — Token revocation when you disconnect (only when a valid token is available).
- **Google Fonts:** Requested only when the active theme uses a Google Font (one you picked in the theme editor, or the Harbor/Inter and Graphite/Work Sans presets) or when you explicitly select a Google Font for course card details, the dashboard sidebar, or the course grade calculator. The default presets (Paper and Midnight) and the default "Match theme / Canvas" and System font options load no font.
- **Image URLs you provide:** Loaded when your active theme or a course card uses an image URL you entered or imported.

Development builds (`pnpm build:dev`) also include the page-capture tool, which fetches the stylesheets of the Canvas page you capture so they can be saved with the snapshot.

Google sign-in uses the OAuth implicit flow (`chrome.identity.launchWebAuthFlow`) with **no refresh token**. Extension data stays in Chrome storage on your browser:
- `chrome.storage.session` (memory only, never written to disk) stores the short-lived Google OAuth access token (and transient UI state).
- `chrome.storage.sync` stores your theme, dark mode, card, sidebar (`todoSettings`), and grade calculator (`gradeCalculatorSettings`) settings, plus `calendarSettings` (reminders, sync window, disabled courses) and `calendarIds` (per-account **"Canvas"** calendar IDs).
- `chrome.storage.local` stores saved custom themes, theme caches, local course/API caches, `calendarState` (connection state, connected account email, sync timestamps/counts, course lists, and `deletedByExtension` records), and — if you enable AI access — `mcpCredentials`, `mcpSettings`, and `mcpState` (never synced).

### Permissions

- `storage`: Saves your settings, custom themes, sync state, AI access credentials/allowlist, and local caches in Chrome storage.
- `sidePanel`: Opens the full settings, theme editor, Google Calendar controls, and AI access controls in Chrome's side panel.
- `scripting`: Registers the content script and theme styles for custom school domains you opt into, so Chrome runs them there.
- `activeTab`: When you open the popup, it reads the current tab's URL to decide whether to offer "Use on this site" for that origin.
- `identity`: Runs Google OAuth sign-in (`chrome.identity.launchWebAuthFlow`) only when you choose to connect Google Calendar. No Google host permissions are requested.
- `alarms`: Schedules a periodic reconnect check for the optional AI access relay so Chrome can restore the WebSocket connection after a Manifest V3 service worker restart.
- `offscreen`: Opens a single hidden page that watches Chrome's light/dark mode (so the toolbar icon switches for dark mode) and locally extracts plain text from Canvas files (PDF, PPTX, DOCX, HTML) when a paired AI client calls `read_file`.
- `https://*.instructure.com/*` (host access): Automatically themes and serves standard Instructure-hosted Canvas sites.
- `https://*/*` (optional host access): Requested one origin at a time only when you explicitly grant access to a custom school domain.

## Development

- `pnpm test` — Run extension unit tests (Vitest).
- `pnpm typecheck` — Run extension TypeScript type checking (`tsc --noEmit`).
- `pnpm test:visual` — Build the production extension and run the Playwright visual test suite against saved Canvas HTML snapshots in `tests/visual/pages/` (`tests/visual/pages/` is git-ignored and never committed because snapshots come from a real account, even though scrubbed).
- `pnpm --dir relay typecheck` — Typecheck the Cloudflare Workers relay (`relay/`).
- `pnpm --dir relay test` — Run relay integration and OAuth 2.1 tests inside real `workerd` (`@cloudflare/vitest-plugin`).
- `pnpm --dir relay dev` — Run the relay locally on `http://localhost:8787`.

## Capturing pages for style work

1. Build the development bundle:
   ```bash
   pnpm build:dev
   ```
2. Load `.output/chrome-mv3-dev` unpacked in `chrome://extensions` (the development build has its own folder; `.output/chrome-mv3` is the production build).
3. Open a Canvas page. In development builds, a floating **Save page for testing** button appears in the bottom-left corner of the page.
4. Click **Save page for testing** to scrub personal data, inline stylesheets, and download an HTML snapshot named for that page type.
5. Save the downloaded files into `tests/visual/pages/` using the filenames expected by `tests/visual/coverage.ts` and `tests/visual/themes.spec.ts`:
   - `canvas-dashboard.html`
   - `canvas-dashboard-tray.html` (captured while the global navigation tray is open)
   - `canvas-course-home.html`
   - `canvas-modules.html`
   - `canvas-assignments.html`
   - `canvas-assignment.html`
   - `canvas-syllabus.html`
   - `canvas-grades.html`
   - `canvas-calendar.html`
   - `canvas-inbox.html`
   - `canvas-discussions.html`
   - `canvas-announcements.html`
   - `canvas-files.html`
6. Spot-check the saved `.html` file for anything personal before using it.

The **Save page for testing** tool (and the development `<all_urls>` host permission) does not exist in production builds (`pnpm build`).

`pnpm build:dev` writes to `.output/chrome-mv3-dev` and leaves the production build in `.output/chrome-mv3` alone. Before the manual checks below, remove or turn off the unpacked development build so only the production build runs on Canvas.

## Manual checks before a release

Run `pnpm build`, load the production build (`.output/chrome-mv3`, not `chrome-mv3-dev`) unpacked in Chrome with the development build turned off, and verify on a live Canvas account:

- (a) Turning a theme on shows no white flash on page loads.
- (b) Swapping themes from the popup updates open tabs instantly.
- (c) The editor previews live in the tab next to it.
- (d) Dark mode follows the device setting and a schedule set 1 minute ahead.
- (e) Card colors, images, grades and assignments appear, and grades-on-hover works.
- (f) A quiz "take" page is untouched.
- (g) Exporting a theme code and importing it into a fresh profile works.
- (h) On a custom-domain Canvas (if available), "Use on this site" in the popup grants access and themes the page after reload.
- (i) Hover/focus states on course navigation, the sidebar buttons and module rows look right on a dark theme.

For the **Google Calendar sync** checks below, build with `OC_STRICT_HOSTS=1 pnpm build:dev` and load `.output/chrome-mv3-dev` (this keeps production host permissions without `<all_urls>`, proving Google CORS works, while retaining the stable dev extension ID whose redirect URI is registered in Google Cloud). Verify on a live Canvas and Google account:

- (j) **Connect:** Side panel → **Calendar** → **Connect Google Calendar** completes sign-in, displays the connected email, and creates the **"Canvas"** calendar.
- (k) **First sync:** Upcoming assignments, quizzes, and Canvas calendar events appear in Google Calendar with reminders and links back to Canvas.
- (l) **Popup Sync now:** Clicking **Sync now** in the toolbar popup runs a sync and updates the popup's sync status line.
- (m) **Move a due date:** Changing an item's due date in Canvas and syncing moves the event in Google Calendar.
- (n) **Submit / complete:** Submitting or marking an assignment complete in Canvas and syncing adds the `✓ ` prefix and removes its reminders.
- (o) **Delete in Google:** Deleting a synced event in Google Calendar and syncing again keeps the event deleted.
- (p) **Due date moved past the window and back:** Push an item's due date in Canvas past the sync window and sync (its event is removed). Then wait until the old due date has passed (or set the computer clock past it) and the new due date is inside the window, and sync again: the event comes back at the new date.
- (q) **Disconnect:** Clicking **Disconnect** shows the keep/delete prompt (defaulting to keep), asks Google to revoke the token, clears the local token, and returns to the disconnected state.

For the **dashboard to-do list and due/missing cards** checks below, verify on a live Canvas account (using the production build `.output/chrome-mv3`, or `.output/chrome-mv3-dev` with `OC_STRICT_HOSTS=1` when checking Google Calendar sync together):

- (r) **Widget-dashboard column:** On the widget dashboard, the right-hand to-do column appears beside the course cards by default (and toggling **Show to-do list on the dashboard** in side panel → **To-do** hides/restores it).
- (s) **Classic-dashboard replacement:** On the classic dashboard, the to-do list replaces Canvas's native To Do list in the right sidebar by default.
- (t) **Check off persists in Canvas:** Checking an item off in the to-do list marks it complete in Canvas's planner and persists after reloading the page.
- (u) **Uncheck reverts:** Unchecking an item marks it incomplete again in Canvas.
- (v) **Google Calendar sync picks up check-off:** After checking an item off in the to-do list and clicking **Sync now**, the corresponding event in Google Calendar gets the `✓ ` prefix and drops its reminders.
- (w) **Card counts match sidebar:** Course cards display per-course upcoming and missing counts by default matching the sidebar (and update immediately when an item is checked off).
- (x) **Time window dropdown, Announcements, Completed & Progress Bars:** On the dashboard sidebar, the Time window dropdown defaults to Week and switches cleanly across Day / Week / Month / Semester / Custom (with inline Past/Next inputs), applying to Progress Bars, To-do, Announcements, and Completed together; courses with no work due are hidden from Progress Bars by default (and can be shown via side panel → **To-do**); Announcements supports per-course filtering; and Completed lists Graded above Ungraded sorted by recency descending by default.
- (y) **Course Grade Calculator:** On a course Grades page (`/courses/.../grades`), the Grade Calculator appears in the right sidebar, computes required scores for weighted and unweighted courses, updates live when pinning hypothetical scores on upcoming assignments, and does not appear on non-Grades pages.
- (z) **Quiz safety:** A quiz "take" page remains completely untouched.

For the **AI access (MCP)** checks below, run the relay (`pnpm --dir relay dev` or a deployed relay with `VITE_MCP_RELAY_URL` set) and verify on a live Canvas account with `OC_STRICT_HOSTS=1 pnpm build:dev` (or a production build configured with `VITE_MCP_RELAY_URL`):

- (aa) **Pair & read syllabus/PDF:** Turn on **AI access** in side panel → **AI access**, paste the Connector URL into an MCP client, approve the matching 6-character pairing code in the side panel, confirm the `AI` badge appears on the toolbar icon, and ask the AI client to list courses, fetch a course syllabus (`get_course_syllabus`), and extract text from a course PDF/PPTX (`read_file`).
- (ab) **Course allowlist enforcement:** Uncheck a course in the **AI access** tab and ask the AI client to read that course; confirm the extension refuses the request locally.
- (ac) **Disable toggle & Disconnect all sessions:** Turn **AI access** off and confirm tool calls immediately report the extension offline; turn it back on, click **Disconnect all sessions**, and confirm the previously paired AI client receives HTTP 401 until re-paired.
- (ad) **Service-worker kill & reconnect:** With **AI access** enabled, terminate the extension service worker from `chrome://serviceworker-internals` and confirm it reconnects automatically (within 1 minute via the `oc-mcp-reconnect` alarm) and serves subsequent tool calls.
- (ae) **Relay log inspection:** Inspect the relay logs (`wrangler dev` / Cloudflare tail) and confirm zero Canvas course content, grades, file contents, or tool arguments/results appear in logs.

## Trademark & License

OpenCampus is not affiliated with Instructure. "Canvas" is a trademark of Instructure, Inc.

Licensed under the MIT License. See [LICENSE](LICENSE).
