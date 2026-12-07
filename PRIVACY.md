# Privacy Policy — OpenCampus

**Last updated:** December 6, 2026

OpenCampus is a free, open-source Chrome extension for Canvas LMS. It has **no developer servers, no accounts, no analytics, no telemetry, and no third-party data sharing**.

Your data stays in your browser. If you choose to connect Google Calendar, your Canvas items are sent directly from your browser to your own Google account — never through any server of ours.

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

### Google account data (optional, only if you connect Google Calendar)

Google Calendar sync is completely optional and off by default. Google's sign-in and Calendar endpoints (`accounts.google.com`, `www.googleapis.com` and `oauth2.googleapis.com`) are contacted **only from the extension's background service worker**, and **only after you click "Connect Google Calendar"**. (Separately, a theme that uses a Google Font loads it from Google Fonts; see section 2.)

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

- **Your own Canvas site:** Same-origin API requests using your existing browser session to read courses, grades, course announcements, course assignments/submissions, assignment groups/grading schemes, upcoming items, missing submissions, and Canvas calendar events, and — only when you click a checkbox in the dashboard to-do list — to mark that planner item complete or incomplete.
- **Google (only after you click "Connect Google Calendar", and only from the background service worker):**
  - `https://accounts.google.com/` — Google OAuth sign-in and silent token renewal.
  - `https://www.googleapis.com/` — Google Calendar API v3 (creating/reading/updating/deleting the **"Canvas"** calendar and its events) and OAuth2 userinfo (reading your account email).
  - `https://oauth2.googleapis.com/` — Revoking your OAuth token when you disconnect (sent only when a valid token is available; see section 5).
- **Google Fonts:** Requested only when your active theme uses a Google Font (the built-in **Harbor** and **Graphite** presets, or a Google Font you choose in the theme editor) or when you explicitly choose a Google Font for course card details, the dashboard sidebar, or the course grade calculator. The default **Paper** and **Midnight** presets, "Match theme / Canvas", and System font options load no font.
- **Image URLs you provide:** Loaded when your active theme or a course card uses an image URL you entered or imported.

No data is ever sent to servers operated by the developer, and no data is sold, rented, or shared with third parties.

---

## 3. Authentication Tokens

- Google sign-in uses Chrome's `chrome.identity.launchWebAuthFlow` with the OAuth implicit flow (`response_type=token`).
- There is **no refresh token** and no client secret.
- The short-lived OAuth access token is stored **only in `chrome.storage.session`** (in memory only — never written to disk and cleared when the browser closes). Access tokens are never logged and never included in error messages.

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
- **`chrome.storage.local` (this browser only):**
  - Saved custom themes, theme caches, and local course/API caches.
  - `calendarState`: connection state, connected account email, sync timestamps and event counts, active course lists per Canvas origin, and `deletedByExtension` (for each **"Canvas"** calendar ID, the IDs of events the extension itself deleted, each with a timestamp). These records tell the extension's own deletions apart from yours: events you delete in Google Calendar stay deleted, while an event the extension removed (for example, when you turned its course off or its due date moved past the sync window) can come back when its item returns. Each record is kept for 180 days after the later of the event's original end time and its deletion.

---

## 5. Disconnecting, Revoking Access & Deleting Data

You can stop Google Calendar sync and revoke access at any time:

1. **In OpenCampus:** Open the side panel → **Calendar** tab → click **Disconnect**. You will be asked whether to **keep** or **delete** the **"Canvas"** calendar in Google Calendar (defaulting to **keep**). Confirming asks Google to revoke access via `https://oauth2.googleapis.com/revoke` when a valid access token is available (the extension tries to renew one silently first). If none is available (for example, you are signed out of Google in this browser), no revoke request is sent, and you can remove OpenCampus's access in your Google Account (item 2 below). Disconnect always deletes the access token from `chrome.storage.session` and resets the local calendar connection state (`calendarState` in `chrome.storage.local`).
   - **What survives Disconnect:** `calendarSettings` (reminders, sync window, disabled courses) stays in `chrome.storage.sync`. Unless you choose to delete the **"Canvas"** calendar (and deletion succeeds), `calendarIds` (account email → calendar ID) also stays in `chrome.storage.sync`, the **"Canvas"** calendar and its events stay in Google Calendar, and that calendar's `deletedByExtension` records stay in `chrome.storage.local` so that reconnecting the same account works the same way as before. Deleting the calendar also deletes its records.
   - **How to remove them:** Choose **Delete the "Canvas" calendar** when disconnecting (or delete the **"Canvas"** calendar directly in Google Calendar), and uninstall the extension to remove device data (see item 3 below).
2. **In your Google Account:** You can confirm that access was revoked — or remove OpenCampus's access directly — at [https://myaccount.google.com/permissions](https://myaccount.google.com/permissions).
3. **Uninstalling the extension:** Uninstalling OpenCampus removes the data stored on this device (`chrome.storage.local` and `chrome.storage.session`). Settings in `chrome.storage.sync` (including `calendarSettings` and `calendarIds`) are handled by Chrome Sync and may be restored if you reinstall the extension on a synced browser. The **"Canvas"** calendar and its events stay in Google Calendar until you delete them.

---

## 6. Google API Services User Data Policy

OpenCampus's use and transfer to any other app of information received from Google APIs adheres to the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements.

---

## 7. Contact & Source Code

OpenCampus is open source under the MIT License. You can inspect the complete source code or report privacy questions via the project repository:

- [https://github.com/leytonbammel/open-campus](https://github.com/leytonbammel/open-campus)
