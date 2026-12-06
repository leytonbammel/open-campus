# Privacy Policy — open-canvas

**Last updated:** December 5, 2026

open-canvas is a free, open-source Chrome extension for Canvas LMS. It has **no developer servers, no accounts, no analytics, no telemetry, and no third-party data sharing**.

Your data stays in your browser. If you choose to connect Google Calendar, your Canvas items are sent directly from your browser to your own Google account — never through any server of ours.

---

## 1. Data Accessed

### Canvas LMS data (in your browser)

When you visit a Canvas site that open-canvas is enabled on (`*.instructure.com` or a custom school domain you opt into), the extension reads data from your Canvas site using same-origin API requests with your existing browser session:

- **Active courses:** course names, course codes, and course IDs.
- **Grades:** current course grades (when you enable grades on dashboard cards).
- **Upcoming items and calendar events:** assignments, quizzes, graded discussions, and Canvas calendar events (both course events and your personal Canvas calendar events), including titles, due/start/end times, all-day flags, locations, completion/submission status, Canvas page URLs, and your Canvas site origin and Canvas user ID.

open-canvas never runs on quiz-taking pages (`/courses/.../quizzes/.../take`, `quiz-lti`, `canvadocs`) or LockDown Browser / Respondus.

### Google account data (optional, only if you connect Google Calendar)

Google Calendar sync is completely optional and off by default. Google is contacted **only from the extension's background service worker**, and **only after you click "Connect Google Calendar"**.

When you connect, open-canvas requests two Google OAuth scopes:

1. **`https://www.googleapis.com/auth/calendar.app.created`**
   Allows open-canvas to create one secondary calendar named **"Canvas"** and to read, create, update, and delete events **only** on calendars that open-canvas itself created. open-canvas cannot list, read, or modify your primary calendar or any of your other calendars.
2. **`email`** (`https://www.googleapis.com/auth/userinfo.email`)
   Allows open-canvas to read your Google account's email address from `https://www.googleapis.com/oauth2/v3/userinfo`. Because `calendar.app.created` alone cannot reveal which account signed in, open-canvas uses this email address to:
   - show which Google account is connected in the side panel,
   - remember which **"Canvas"** calendar ID belongs to which Google account (`calendarIds` in `chrome.storage.sync`), and
   - pass `login_hint` when renewing your access token silently.

---

## 2. Where Data Goes (Network Destinations)

open-canvas makes network requests only to the following destinations:

- **Your own Canvas site:** Same-origin API requests using your existing browser session to read courses, grades, upcoming items, and Canvas calendar events.
- **Google (only after you click "Connect Google Calendar", and only from the background service worker):**
  - `https://accounts.google.com/` — Google OAuth sign-in and silent token renewal.
  - `https://www.googleapis.com/` — Google Calendar API v3 (creating/reading/updating/deleting the **"Canvas"** calendar and its events) and OAuth2 userinfo (reading your account email).
  - `https://oauth2.googleapis.com/` — Revoking your OAuth token when you disconnect.
- **Google Fonts:** Requested only when your active theme uses a Google Font (the built-in **Harbor** and **Graphite** presets, or a Google Font you choose in the theme editor). The default **Paper** and **Midnight** presets load no font.
- **Image URLs you provide:** Loaded when your active theme or a course card uses an image URL you entered or imported.

No data is ever sent to servers operated by the developer, and no data is sold, rented, or shared with third parties.

---

## 3. Authentication Tokens

- Google sign-in uses Chrome's `chrome.identity.launchWebAuthFlow` with the OAuth implicit flow (`response_type=token`).
- There is **no refresh token** and no client secret.
- The short-lived OAuth access token is stored **only in `chrome.storage.session`** (in memory only — never written to disk and cleared when the browser closes). Access tokens are never logged and never included in error messages.

---

## 4. Local & Synced Browser Storage

open-canvas uses Chrome's built-in storage areas to keep your settings and sync state on your device:

- **`chrome.storage.session` (memory only, never written to disk):**
  - Google OAuth access token (with expiry timestamp and bound account email).
  - Transient UI state (such as a requested side panel tab).
- **`chrome.storage.sync` (synced across your Chrome profiles if Chrome Sync is enabled):**
  - Theme, dark mode, and dashboard card settings.
  - `calendarSettings`: reminder times, sync window length (1–8 weeks), and per-course disabled toggles.
  - `calendarIds`: mapping of connected Google account email to the ID of the **"Canvas"** calendar created by open-canvas.
- **`chrome.storage.local` (this browser only):**
  - Saved custom themes, theme caches, and local course/API caches.
  - `calendarState`: connection state, connected account email, sync timestamps and event counts, active course lists per Canvas origin, and `deletedByExtension` (IDs of events deleted by the extension, used so events you manually delete in Google Calendar stay deleted).

---

## 5. Disconnecting, Revoking Access & Deleting Data

You can stop Google Calendar sync and revoke access at any time:

1. **In open-canvas:** Open the side panel → **Calendar** tab → click **Disconnect**. You will be asked whether to **keep** or **delete** the **"Canvas"** calendar in Google Calendar (defaulting to **keep**). Confirming asks Google to revoke access via `https://oauth2.googleapis.com/revoke`, always deletes the access token from `chrome.storage.session` (even if the revoke request fails), and resets the local calendar connection state (`calendarState` in `chrome.storage.local`).
   - **What survives Disconnect:** `calendarSettings` (reminders, sync window, disabled courses) stays in `chrome.storage.sync`. Unless you choose to delete the **"Canvas"** calendar (and deletion succeeds), `calendarIds` (account email → calendar ID) also stays in `chrome.storage.sync`, and the **"Canvas"** calendar and its events stay in Google Calendar.
   - **How to remove them:** Choose **Delete the "Canvas" calendar** when disconnecting (or delete the **"Canvas"** calendar directly in Google Calendar), and uninstall the extension to remove device data (see item 3 below).
2. **In your Google Account:** You can confirm that access was revoked — or remove open-canvas's access directly — at [https://myaccount.google.com/permissions](https://myaccount.google.com/permissions).
3. **Uninstalling the extension:** Uninstalling open-canvas removes the data stored on this device (`chrome.storage.local` and `chrome.storage.session`). Settings in `chrome.storage.sync` (including `calendarSettings` and `calendarIds`) are handled by Chrome Sync and may be restored if you reinstall the extension on a synced browser. The **"Canvas"** calendar and its events stay in Google Calendar until you delete them.

---

## 6. Google API Services User Data Policy

open-canvas's use and transfer to any other app of information received from Google APIs adheres to the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements.

---

## 7. Contact & Source Code

open-canvas is open source under the MIT License. You can inspect the complete source code or report privacy questions via the project repository:

- [https://github.com/leytonbammel/open-canvas](https://github.com/leytonbammel/open-canvas)
