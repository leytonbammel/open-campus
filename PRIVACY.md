# Privacy Policy — OpenCampus

**Last updated:** December 15, 2026

OpenCampus is a free, open-source Chrome extension for Canvas LMS. It has **no accounts, no analytics, no telemetry, no ads, and no sale or third-party sharing of user data**.

- **Core features (themes, dark mode, dashboard cards, sidebar, and grade calculator)** run 100% locally in your browser with no developer server.
- **Google Calendar sync (optional, off by default)** sends your Canvas items directly from your browser to your own Google account — never through any server of ours.
- **AI access via MCP (optional, off by default)** lets you connect an external AI client of your choice (such as Claude or ChatGPT) to read allowlisted Canvas courses through a minimal, stateless OpenCampus relay hosted on Cloudflare Workers. The relay never stores or logs Canvas content, tool arguments, tool responses, grades, or file text.

---

## 1. Data Accessed

### Canvas LMS data (in your browser)

When you visit a Canvas site that OpenCampus is enabled on (`*.instructure.com` or a custom school domain you opt into), the extension reads data from your Canvas site using same-origin API requests with your existing browser session:

- **Active courses:** course names, course codes, and course IDs.
- **Grades, assignments, and assignment groups:** current course grades (for dashboard cards), published course assignments and your submission/score metadata (for dashboard course progress bars and the Completed tab), and course assignment groups, weights, drop rules, and grading schemes (for the Grade Calculator on course Grades pages).
- **Course announcements:** announcement titles, posted timestamps, unread state, author display names, plain-text body snippets, and Canvas page URLs (for the dashboard Announcements tab).
- **Upcoming items, missing submissions, and calendar events:** assignments, quizzes, graded discussions, missing submissions, and Canvas calendar events (both course events and your personal Canvas calendar events), including titles, due/start/end times, all-day flags, locations, completion/submission/override status, Canvas page URLs, and your Canvas site origin and Canvas user ID.

Only when you explicitly click a checkbox in the dashboard to-do list, OpenCampus sends a same-origin write (`POST` or `PUT` to `/api/v1/planner/overrides` on your own Canvas site, authenticated with your existing browser session and CSRF token) to mark that planner item complete or incomplete in Canvas. No writes are ever sent automatically.

OpenCampus never runs on quiz-taking pages (`/courses/.../quizzes/.../take`, `quiz-lti`, `canvadocs`) or LockDown Browser / Respondus.

### Canvas data accessed via optional AI access (MCP)

AI access is completely optional and **off by default**. When you explicitly turn on **AI access** in the side panel, approve an AI client pairing request, and that AI client invokes one of the extension's 11 fixed read-only MCP tools (`list_courses`, `get_course_syllabus`, `list_assignments`, `get_assignment`, `list_modules`, `list_course_files`, `read_file`, `list_announcements`, `list_discussions`, `get_grades`, `get_upcoming`), the extension service worker fetches the requested Canvas data using your browser's existing Canvas session cookies:

- **Strictly read-only:** AI access only performs HTTP `GET` requests. It cannot submit assignments, post discussions, send messages, modify grades, or mark planner items complete.
- **Per-course allowlist:** Only courses you explicitly enable in the side panel's **AI access** tab can be read. Requests for any non-allowlisted course or unknown origin are refused locally inside the extension before any Canvas request is made.
- **Local file text extraction:** When `read_file` is called on a course file (PDF, PPTX, DOCX, HTML, or plain text, up to 20 MiB), the extension downloads the file directly in your browser using Canvas's public file download URL and extracts plain text locally inside Chrome's hidden offscreen document. Raw binary files are never sent to the relay; only the extracted text slice requested by your AI client is returned.
- **Google Calendar data is never exposed to AI access.**

### Google account data (optional, only if you connect Google Calendar)

Google Calendar sync is completely optional and off by default. Google's sign-in and Calendar endpoints (`accounts.google.com`, `www.googleapis.com` and `oauth2.googleapis.com`) are contacted **only from the extension's background service worker**, and **only after you click "Connect Google Calendar"**. Google account and Calendar data never touch the optional AI access relay. (Separately, a theme that uses a Google Font loads it from Google Fonts; see section 2.)

When you connect, OpenCampus requests two Google OAuth scopes:

1. **`https://www.googleapis.com/auth/calendar.app.created`**
   Allows OpenCampus to create one secondary calendar named **"Canvas"** and to read, create, update, and delete events **only** on calendars that OpenCampus itself created. OpenCampus cannot list, read, or modify your primary calendar or any of your other calendars.
2. **`email`** (`https://www.googleapis.com/auth/userinfo.email`)
   Allows OpenCampus to read your Google account's email address from `https://www.googleapis.com/oauth2/v3/userinfo`. Because `calendar.app.created` alone cannot reveal which account signed in, OpenCampus uses this email address to:
   - show which Google account is connected in the side panel,
   - remember which **"Canvas"** calendar ID belongs to which Google account (`calendarIds` in `chrome.storage.sync`), and
   - pass `login_hint` when renewing your access token silently, and check that the renewed token belongs to that same account (a token for any other account is discarded unused).

---

## 2. Where Data Goes (Network Destinations)

OpenCampus makes network requests only to the following destinations:

- **Your own Canvas site (and Canvas's file storage CDN during `read_file`):** API requests using your existing browser session to read courses, grades, course announcements, course assignments/submissions, assignment groups/grading schemes, upcoming items, missing submissions, Canvas calendar events, and — when AI access is enabled and requested — syllabi, modules, discussions, and course file metadata/downloads. Only when you click a checkbox in the dashboard to-do list does OpenCampus send a same-origin planner override write (`POST`/`PUT /api/v1/planner/overrides`).
- **OpenCampus AI access relay (only when you explicitly enable AI access):**
  - Data flows `Canvas → your browser (OpenCampus extension) → stateless OpenCampus relay (Cloudflare Workers) → your chosen AI client`.
  - The extension opens an authenticated outbound WebSocket connection to the relay so your paired AI client can call the 11 read-only MCP tools.
  - **What the relay stores:** Only an anonymous randomly generated `user_id`, a salted SHA-256 hash of your extension's relay secret (never the plaintext secret), and OAuth 2.1 client/grant metadata needed to authenticate your paired AI client(s).
  - **What the relay never stores or logs:** The relay never persists, caches, or logs Canvas course content, syllabi, assignments, grades, discussions, announcements, file text, or tool call arguments/results. Tool responses pass straight through in memory to your paired AI client.
  - Once a tool response reaches the AI client you chose to pair (such as Claude or ChatGPT), that AI provider handles the conversation under its own privacy policy.
- **Google (only after you click "Connect Google Calendar", and only from the background service worker):**
  - `https://accounts.google.com/` — Google OAuth sign-in and silent token renewal.
  - `https://www.googleapis.com/` — Google Calendar API v3 (creating/reading/updating/deleting the **"Canvas"** calendar and its events) and OAuth2 userinfo (reading your account email).
  - `https://oauth2.googleapis.com/` — Revoking your OAuth token when you disconnect (sent only when a valid token is available; see section 5).
- **Google Fonts:** Requested only when your active theme uses a Google Font (the built-in **Harbor** and **Graphite** presets, or a Google Font you choose in the theme editor) or when you explicitly choose a Google Font for course card details, the dashboard sidebar, or the course grade calculator. The default **Paper** and **Midnight** presets, "Match theme / Canvas", and System font options load no font.
- **Image URLs you provide:** Loaded when your active theme or a course card uses an image URL you entered or imported.

No data is sold, rented, used for advertising, or shared with third parties beyond the external services you explicitly choose to connect (your own Google account for Calendar sync, or an AI client you pair via the OpenCampus relay).

---

## 3. Authentication Tokens & Credentials

- **Google Calendar sync:** Uses Chrome's `chrome.identity.launchWebAuthFlow` with the OAuth implicit flow (`response_type=token`). There is **no refresh token** and no client secret. The short-lived OAuth access token is stored **only in `chrome.storage.session`** (in memory only — never written to disk and cleared when the browser closes). Access tokens are never logged and never included in error messages.
- **AI access (MCP):** Enabling AI access registers a random anonymous `user_id` and secret with the relay. The extension stores these credentials **only in `chrome.storage.local`** (never in `chrome.storage.sync`) and uses them to mint short-lived, single-use WebSocket connection tickets. External AI clients authenticate via OAuth 2.1 with PKCE and an interactive pairing code that you must explicitly approve in the extension side panel.

---

## 4. Local & Synced Browser Storage

OpenCampus uses Chrome's built-in storage areas to keep your settings and sync state on your device:

- **`chrome.storage.session` (memory only, never written to disk):**
  - Google OAuth access token (with expiry timestamp and bound account email).
  - Transient UI state (such as a requested side panel tab).
- **`chrome.storage.sync` (synced across your Chrome profiles if Chrome Sync is enabled):**
  - Theme, dark mode, and dashboard card settings.
  - `todoSettings`: dashboard sidebar toggles, upcoming/missing/announcements/completed windows, completed tab sorting and score visibility, course progress bar timeframe and per-course filters, and sidebar typography.
  - `gradeCalculatorSettings`: course Grades page calculator toggle, default target percentage, preset and category-breakdown toggles, and typography.
  - `calendarSettings`: reminder times, sync window length (1–8 weeks), and per-course disabled toggles.
  - `calendarIds`: mapping of connected Google account email to the ID of the **"Canvas"** calendar created by OpenCampus.
- **`chrome.storage.local` (this browser only, never synced):**
  - Saved custom themes, theme caches, and local course/API caches.
  - `calendarState`: connection state, connected account email, sync timestamps and event counts, active course lists per Canvas origin, and `deletedByExtension` (for each **"Canvas"** calendar ID, the IDs of events the extension itself deleted, each with a timestamp). These records tell the extension's own deletions apart from yours: events you delete in Google Calendar stay deleted, while an event the extension removed (for example, when you turned its course off or its due date moved past the sync window) can come back when its item returns. Each record is kept for 180 days after the later of the event's original end time and its deletion.
  - `mcpCredentials`: your anonymous relay `user_id`, relay secret, and relay URL (created only if you turn on AI access; never synced).
  - `mcpSettings`: whether AI access is enabled, your per-course positive allowlist (`allowedCourses`), and known Canvas site origins.
  - `mcpState`: relay connection status, active AI client session count, any pending pairing-code approval prompt, and the course list shown in the AI access allowlist UI.

---

## 5. Chrome Permissions Used

- **`storage`:** Saves settings, custom themes, sync state, and local caches in Chrome storage.
- **`sidePanel`:** Opens the full settings, theme editor, Google Calendar controls, and AI access controls in Chrome's side panel.
- **`scripting`:** Registers the content script and theme styles for custom school domains you opt into.
- **`activeTab`:** Reads the current tab's URL when you open the popup so it can offer "Use on this site" for custom Canvas domains.
- **`identity`:** Runs Google OAuth sign-in (`chrome.identity.launchWebAuthFlow`) only when you choose to connect Google Calendar.
- **`alarms`:** Schedules a periodic reconnect check for the optional AI access relay so Chrome can recover the WebSocket connection after a Manifest V3 service worker restart. No alarm runs when AI access is disabled.
- **`offscreen`:** Runs a single hidden offscreen page used for two local tasks: (1) watching whether Chrome is in light or dark mode so the toolbar icon stays visible, and (2) locally extracting plain text from Canvas files (PDF, PPTX, DOCX, HTML) when a paired AI client calls `read_file`.
- **`https://*.instructure.com/*` (host access):** Automatically works on standard Instructure-hosted Canvas sites.
- **`https://*/*` (optional host access):** Requested one origin at a time only when you explicitly grant access to a custom school domain.

---

## 6. Disconnecting, Revoking Access & Deleting Data

### Turning off AI access & revoking AI sessions

1. **Turn off AI access:** Open the side panel → **AI access** tab → toggle **AI access** off. The extension immediately closes its WebSocket connection to the relay and cancels reconnect alarms, so no AI client can reach your browser.
2. **Revoke all paired AI sessions:** Click **Disconnect all sessions** in the **AI access** tab. The extension calls `/api/revoke-all` on the relay, which immediately revokes every OAuth 2.1 grant and access token issued for your `user_id`. Any previously paired AI client receives HTTP 401 and must re-pair with a new approval code if you re-enable access later.

### Disconnecting Google Calendar

1. **In OpenCampus:** Open the side panel → **Calendar** tab → click **Disconnect**. You will be asked whether to **keep** or **delete** the **"Canvas"** calendar in Google Calendar (defaulting to **keep**). Confirming asks Google to revoke access via `https://oauth2.googleapis.com/revoke` when a valid access token is available (the extension tries to renew one silently first). If none is available (for example, you are signed out of Google in this browser), no revoke request is sent, and you can remove OpenCampus's access in your Google Account (item 2 below). Disconnect always deletes the access token from `chrome.storage.session` and resets the local calendar connection state (`calendarState` in `chrome.storage.local`).
   - **What survives Disconnect:** `calendarSettings` (reminders, sync window, disabled courses) stays in `chrome.storage.sync`. Unless you choose to delete the **"Canvas"** calendar (and deletion succeeds), `calendarIds` (account email → calendar ID) also stays in `chrome.storage.sync`, the **"Canvas"** calendar and its events stay in Google Calendar, and that calendar's `deletedByExtension` records stay in `chrome.storage.local` so that reconnecting the same account works the same way as before. Deleting the calendar also deletes its records.
   - **How to remove them:** Choose **Delete the "Canvas" calendar** when disconnecting (or delete the **"Canvas"** calendar directly in Google Calendar), and uninstall the extension to remove device data (see below).
2. **In your Google Account:** You can confirm that access was revoked — or remove OpenCampus's access directly — at [https://myaccount.google.com/permissions](https://myaccount.google.com/permissions).

### Uninstalling the extension

Uninstalling OpenCampus removes all data stored on this device (`chrome.storage.local` and `chrome.storage.session`, including `mcpCredentials`, `mcpSettings`, and `mcpState`). Settings in `chrome.storage.sync` (including `calendarSettings` and `calendarIds`) are handled by Chrome Sync and may be restored if you reinstall the extension on a synced browser. The **"Canvas"** calendar and its events stay in Google Calendar until you delete them.

---

## 7. Google API Services User Data Policy

OpenCampus's use and transfer to any other app of information received from Google APIs adheres to the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements.

---

## 8. Contact & Source Code

OpenCampus is open source under the MIT License. You can inspect the complete source code (including the open-source relay in `relay/`) or report privacy questions via the project repository:

- [https://github.com/leytonbammel/open-campus](https://github.com/leytonbammel/open-campus)
