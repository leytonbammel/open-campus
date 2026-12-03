# open-canvas — Project 1: Foundation — Design

Date: 2026-12-03
Status: approved 2026-12-03

## Intent

open-canvas is a free, open-source Chrome extension that improves Canvas LMS for students. It is built for its author (a student using Canvas daily) and for anyone else who finds it. It replicates the useful parts of BetterCampus (formerly BetterCanvas) — including features BetterCampus sells — with no accounts, no servers, and no paywall.

The author's two priorities across the whole effort are **unlimited theme swaps** and **Google Calendar sync**. This document covers only Project 1, the foundation every later project builds on, and it is shaped around making themes excellent.

### Overall roadmap (for context; only Project 1 is designed here)

1. **Foundation** (this doc): extension shell, Canvas detection and data access, settings popup, themes and dark mode, dashboard cards.
2. **Google Calendar sync** (moved up because it's a priority). Outlook later.
3. **Dashboard extras**: to-do list (ring styles, custom timeframe), widgets, timer, card image cropping, theme auto-rotate.
4. **Grades**: grade/GPA view, what-if grades, semester goals, past-GPA import.
5. **Planning**: agenda/due view, planned study sessions, auto-schedule, reminders.

Out of scope for all projects: AI features, lecture transcription, notes, PDF annotations, a hosted theme marketplace.

## Goals (Project 1)

1. **Works on any school's Canvas**, including custom domains (e.g. `canvas.myschool.edu`), not just `*.instructure.com`.
2. **Themes, unlimited**: apply, swap, create, edit, save, delete, export and import themes with no limits. A theme restyles Canvas consistently across its main pages.
3. **Dark mode** as part of theming: a light theme and a dark theme, with "follow my device" and "on a schedule" options.
4. **Dashboard cards**: custom card colors (per card or from the theme's palette), card images by URL, gradient cards, condensed cards, hide Canvas's color overlay, current grade on each card, and the next few upcoming assignments on each card.
5. **Settings**: a toolbar popup for quick actions and a side panel where everything is configured, with changes applying live to open Canvas tabs.
6. **A shared Canvas data layer** later projects reuse (courses, grades, assignments/planner items), with caching and pagination handled once.

## Non-goals (Project 1)

- Anything from Projects 2–5 (calendar sync, to-do list, widgets, timer, grade tools, planner).
- Image cropping/editing for cards (Project 3). Project 1 takes image URLs only.
- Replacing Canvas's sidebar/navigation, search bar, or notifications.
- Firefox/Safari *testing*. The toolkit produces a Firefox build almost free; only Chrome is supported and tested in Project 1.
- Localization. English only; strings go through one place so translation can be added later.

## Anti-goals (failure even if it "works")

- **Copying BetterCampus.** No code, CSS, images, preset themes, or names lifted from their extension. Their package was studied only to learn the feature set and general approach (CSS-variable theming, same-origin Canvas API calls). Everything is written fresh.
- **Breaking Canvas.** Theming must never hide content, make text unreadable, or interfere with submitting work. Quiz-taking pages (classic quizzes and New Quizzes) and anything inside LockDown Browser must be left alone.
- **Phoning home.** No analytics, telemetry, accounts, or servers of our own. The only network requests are to the user's own Canvas site, Google Fonts (only when the user picks a font), and image URLs the user enters.
- **Asking for more access than needed.** No blanket "read all websites" permission at install time.
- **Making Canvas feel slow**, or a flash of unstyled (white) page before the theme applies.

## Constraints

- Chrome Manifest V3 and Chrome Web Store policies (single purpose, minimal permissions).
- Canvas's page structure differs between pages and changes over time; Instructure ships UI updates and schools add their own branding. The styling layer must be easy to patch when Canvas changes.
- Canvas API rate limiting (`X-Rate-Limit-Remaining` header). Requests must be cached and not repeated on every page load.
- `chrome.storage.sync` limits: ~100 KB total, 8 KB per item.
- "Canvas" is an Instructure trademark. The name used in a Web Store listing may need to change before publishing (see Open items). The repo name is fine.

## Approaches considered

**Toolkit**

- **A. WXT + TypeScript + React + Tailwind — chosen by the author.** Live reload in development, a Firefox build for free later, and structure that will hold up through Projects 2–5 (grades, planner, calendar sync all need real UI and state). Cost: a build step; contributors need Node.
- B. Plain JavaScript, no build step (how the original BetterCanvas worked). Easiest for anyone to clone and load, but it becomes painful as features grow — BetterCampus itself rewrote away from it.
- (Plasmo was considered and dropped: less actively maintained than WXT.)

**Theming**

- **CSS-variable override stylesheet — the one sensible way.** One hand-written stylesheet that restyles Canvas's main elements using a small set of color variables. A theme is just a small bundle of values (colors, font, card palette, images), so unlimited swaps and saves are free, and themes are easy to share as a file.
- Dropped: whole-page color inversion (the Dark Reader approach). It mangles images and can't do card images, fonts, or palettes.

## Design

### Extension shell

- WXT project, TypeScript, React for UI (popup and any in-page UI), Tailwind for the popup's own styling. In-page UI (e.g. card grade/assignment additions) is rendered in a shadow root or with prefixed class names so it never collides with Canvas's styles.
- Entry points: background service worker, one content script for Canvas pages, the popup.
- License: MIT. *(Builder's/author's call — proposed default.)*

### Finding Canvas, and permissions

- At install, the extension has host access to `https://*.instructure.com/*` only.
- For custom-domain schools, the popup offers "Use on this site": it asks Chrome for permission for that one origin (`optional_host_permissions` + `chrome.permissions.request`) and registers the content script for it (`chrome.scripting.registerContentScripts`). Granted origins are remembered and can be removed in settings.
- On every matched page, the content script confirms it's actually Canvas (Canvas-specific page markers such as the app root element and its global `ENV` object) before doing anything.
- The author's own school is on `*.instructure.com`, so the custom-domain flow isn't needed for the author's day-one use and can come later in the plan.
- Quiz-taking pages and New Quizzes frames are detected and skipped entirely (no theme, no additions).

### Canvas data layer

- Runs in the content script and calls the Canvas REST API on the same origin with the user's existing session (`/api/v1/...`), so no API tokens or logins.
- Handles pagination (`Link` headers), rate limits (back off when `X-Rate-Limit-Remaining` is low), and caching with a short time-to-live in `chrome.storage.local`, keyed by Canvas origin + user, so switching schools or accounts never mixes data.
- Project 1 needs: dashboard cards / active courses, current course scores, upcoming assignments (planner items). Typed, documented functions so Projects 2–5 can add more endpoints the same way.
- **Runs only while a Canvas tab is open** *(decided by the author)*. Calendar sync in Project 2 will run while Canvas is open or when the user presses "sync now", not on a background timer. So the data layer stays in the content script and uses the page's session and user identity directly. No background-request path is needed.
- Read-only in Project 1. (Write calls later will need Canvas's CSRF token; the layer should leave room for that.)

### Themes

**What a theme is** — a versioned JSON object:

- name
- colors: main/alt/other backgrounds, main/alt/other text, links, borders, sidebar, sidebar text
- sidebar style: solid, gradient (two colors), or image (URL)
- font: none, or a Google Font from a curated list
- card palette: list of colors applied to dashboard cards in order
- card images: optional list of image URLs applied to cards in order
- whether it's a light or dark theme

**What the user can do** — all unlimited:

- Pick from built-in presets (around 8, original designs: a few dark, a few light).
- Create a theme from scratch or by duplicating any theme, edit every field with live preview on the open Canvas tab, save it.
- Swap themes freely; delete saved themes.
- Export a theme as a `.json` file or a copyable text code; import either. This is the sharing mechanism (no marketplace).
- Turn theming off entirely ("Canvas default").

**Dark mode** — the user chooses a light theme and a dark theme, then picks when the dark one is used: always, never, follow device setting, or on a daily schedule (start/end time).

**How it's applied**

- The content script runs at page start. The active theme's resolved CSS variables are kept ready in storage so the style tag is injected before Canvas paints, avoiding a white flash.
- The override stylesheet is organized by Canvas area (global nav, dashboard, course pages, assignments, modules, grades, calendar, inbox, discussions, files, rich content), with each area's selectors in its own file so fixes after Canvas updates are local.
- Changes from the popup apply instantly to all open Canvas tabs (storage change events).

**Coverage target for Project 1**: dashboard, course home, modules, assignments list and assignment page, grades page, calendar, inbox, discussions, announcements, files, syllabus, the global nav tray, and user-written page content. Pages outside this list may show partial theming; that's acceptable as long as nothing becomes unreadable.

### Dashboard cards

Applies to Canvas's card view of the dashboard. Settings, all optional:

- Card colors: from the theme's palette, or set per card (overrides kept locally; Canvas's own course colors are not modified).
- Card images: from the theme, or per card by URL.
- Gradient cards; condensed (shorter) cards; hide Canvas's color overlay on images.
- Show current grade on each card (with an option to show only on hover, for privacy).
- Show the next N upcoming assignments on each card (N configurable, past-due optional).
- Dashboard full width.

### Settings: popup and side panel

*(Designer's call, made after review: a Chrome popup closes as soon as the user clicks the page, which breaks live preview while editing, and file import from a popup is unreliable.)*

- **Toolbar popup** for quick actions: theming on/off, switch theme, dark-mode mode, "Use on this site", and a button to open the side panel.
- **Side panel** (Chrome's panel docked beside the page) for everything else: Themes (browse/apply/create/edit/import/export) with live preview on the Canvas tab next to it, Dark mode, Cards, Sites (custom domains), About.

Settings live in `chrome.storage.sync` so they follow the user across their Chrome installs; saved themes and anything large live in `chrome.storage.local` (export/import covers moving themes between machines).

### Testing

- Unit tests (Vitest) for the data layer (pagination, caching, rate-limit backoff), theme schema validation/migration, import/export round-trips, and dark-mode schedule logic.
- Styling coverage is checked against saved HTML snapshots of real Canvas pages (with personal data removed) rendered in a headless browser, with screenshots reviewed for unreadable or unthemed areas.
- **Page capture comes early and blocks the styling work** *(decided by the author)*. The development agents can't log into Canvas, so an early task builds a dev-only "Save page for testing" button (in development builds only, never in releases). It saves the current page's HTML plus the CSS it loaded, and replaces names, emails, avatars, grades, comments and similar with placeholders. The author loads the development build and clicks it once on each page type in the coverage list. Stylesheet tasks wait for those snapshots.
- Manual check on the author's real Canvas before calling the project done.

## How development will run

Implementation is done by subagents, including Gemini agents, per the author's instruction (using the `dispatching-gemini-agents` skill when the plan is executed).

## Left to the builder

- Exact Canvas selectors and how variables map onto them.
- The curated font list and the preset themes' look (original, readable, a mix of light and dark).
- Cache time-to-live values; how the "Canvas default" state is represented.
- Popup layout and visual design, within the sections above.
- How snapshot pages are captured and sanitized.

## Open items

- **Store-listing name**: "Canvas" in the product name may conflict with Instructure's trademark (BetterCanvas renamed to BetterCampus). Not blocking for Project 1; decide before publishing.
