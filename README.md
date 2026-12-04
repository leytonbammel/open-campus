# open-canvas

Themes and dashboard upgrades for Canvas LMS. Free, open source, and built for Chrome (Manifest V3).

## What it does

- **Themes:** 8 built-in presets (Paper, Meadow, Dune, Harbor, Midnight, Graphite, Pine, and Plum; Harbor and Graphite use a Google Font, marked **Google Font** in the theme lists), unlimited custom themes, a theme editor with live preview in your open Canvas tab, and import/export via `.json` file or shareable text code (`oc1:...`).
- **Dark mode:** Pick separate light and dark themes and choose when dark mode is active: Always, Never, Match device, or Schedule. A schedule is a daily window in local time (start and end, which may cross midnight) that repeats every day; a start equal to the end means dark mode never turns on.
- **Dashboard cards:** Customize course card colors and image URLs (from your theme or per-course), toggle card header gradients, condensed cards, and image color overlays, show current grades (with an optional hover-only mode), display upcoming assignments (with configurable count and optional past-due items), and enable a full-width dashboard layout.
- **Popup and side panel:** Use the toolbar popup for quick theme switching, dark mode toggles, and enabling custom school domains; open the side panel for the full theme editor, card customization, dark mode schedule, and site management.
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

## Privacy

open-canvas has no accounts, no backend servers, no analytics, and no telemetry.

The only network requests the production build (`pnpm build`) makes are:
- **Your own Canvas site:** Same-origin API requests using your existing browser session to fetch course grades and upcoming assignments for dashboard cards.
- **Google Fonts:** Requested only when the active theme uses a font: one you picked in the theme editor, or the Harbor (Inter) and Graphite (Work Sans) presets. The default presets, Paper and Midnight, load no font.
- **Image URLs you provide:** Loaded when your active theme or a course card uses an image URL you entered or imported.

Development builds (`pnpm build:dev`) also include the page-capture tool, which fetches the stylesheets of the Canvas page you capture so they can be saved with the snapshot.

All data stays in Chrome storage on your browser:
- `chrome.storage.sync` stores your settings (active themes, dark mode preferences, and card settings).
- `chrome.storage.local` stores saved custom themes, theme caches, and local course/API caches.

### Permissions

- `storage`: Saves your settings, custom themes, and local caches in Chrome storage.
- `sidePanel`: Opens the full settings and theme editor in Chrome's side panel.
- `scripting`: Registers the content script and theme styles for custom school domains you opt into, so Chrome runs them there.
- `activeTab`: When you open the popup, it reads the current tab's URL to decide whether to offer "Use on this site" for that origin.
- `https://*.instructure.com/*` (host access): Automatically themes standard Instructure-hosted Canvas sites.
- `https://*/*` (optional host access): Requested one origin at a time only when you explicitly grant access to a custom school domain.

## Development

- `pnpm test` — Run unit tests (Vitest).
- `pnpm typecheck` — Run TypeScript type checking (`tsc --noEmit`).
- `pnpm test:visual` — Build the production extension and run the Playwright visual test suite against saved Canvas HTML snapshots in `tests/visual/pages/` (`tests/visual/pages/` is git-ignored and never committed because snapshots come from a real account, even though scrubbed).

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

## Trademark & License

open-canvas is not affiliated with Instructure. "Canvas" is a trademark of Instructure, Inc.

Licensed under the MIT License. See [LICENSE](LICENSE).
