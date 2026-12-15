# Google OAuth Verification Materials

This document holds the materials needed to submit `OpenCampus` for Google OAuth verification (and Chrome Web Store publication): copy-pasteable scope justifications, a shot-by-shot demo video script, and a pre-submission checklist.

See also [Google Cloud Setup Guide](google-cloud-setup.md), [Chrome Web Store Disclosures](chrome-web-store-disclosures.md), and [Privacy Policy](../PRIVACY.md).

---

## 1. Scope Justifications (Copy-Paste for Verification Form)

### `https://www.googleapis.com/auth/calendar.app.created`

> OpenCampus is a Chrome extension for students using Canvas LMS. When a student explicitly clicks "Connect Google Calendar" in the extension's side panel, the extension creates a single dedicated secondary calendar named "Canvas" in the user's Google Calendar and syncs their upcoming Canvas assignments, quizzes, graded discussions, and Canvas calendar events into that calendar with customizable popup reminders and links back to Canvas. When a due date changes in Canvas, the event is updated; when an item is submitted or marked complete, the event title is prefixed with "✓ " and its reminders are cleared; when an item is removed in Canvas, its future event is removed.
>
> We request `https://www.googleapis.com/auth/calendar.app.created` because it is the narrowest scope that supports this feature: it lets the extension create its own secondary calendar and manage events only inside calendars it created, without ever reading, listing, or modifying the user's primary calendar or any other calendars. All Google Calendar sync traffic goes directly from the user's browser to Google's APIs — Google account and Calendar data never touch any developer server (including the extension's separate, optional AI access MCP relay). Sync is strictly one-way (Canvas → Google Calendar) and strictly opt-in.

### `email` (`https://www.googleapis.com/auth/userinfo.email`)

> `https://www.googleapis.com/auth/calendar.app.created` alone does not reveal which Google account signed in (calling `https://www.googleapis.com/oauth2/v3/userinfo` returns HTTP 401 without the `email` scope). The extension requests the non-sensitive `email` scope solely to read the signed-in user's email address from `https://www.googleapis.com/oauth2/v3/userinfo` so that it can:
>
> 1. Display which Google account is currently connected in the extension's side panel.
> 2. Store the ID of the created "Canvas" secondary calendar keyed by account email (`calendarIds` in `chrome.storage.sync`), since `calendar.app.created` does not allow listing calendars and the stored ID is how the extension finds its calendar again across browser sessions or synced Chrome profiles.
> 3. Pass the email address as `login_hint` during silent OAuth token renewal (`prompt=none`), and confirm that the renewed token belongs to that same account before using it.
>
> The email address is stored only in Chrome's extension storage on the user's browser and is never sent to any developer server or third party.

---

## 2. Demo Video Script & Checklist

Google's verification review requires a YouTube video (Unlisted is fine, English, clear enough to read the browser address bar) demonstrating the OAuth consent flow and every requested scope in action.

### Before recording

1. Build the extension with strict host permissions so the demo runs with production host permissions (no `<all_urls>`), proving Google CORS works as shipped:
   ```bash
   OC_STRICT_HOSTS=1 pnpm build:dev
   ```
2. Load `.output/chrome-mv3-dev` unpacked in `chrome://extensions` (disable any other `OpenCampus` build).
3. Have a Canvas tab open (with at least one upcoming assignment/event) and a Google Calendar tab ready in the same browser window.
4. Make sure no sensitive personal information (unrelated emails, grades you don't want shown) is visible on screen.

### Shot-by-shot script

1. **Opening & disconnected state (10–15s)**
   - Show Canvas open in Chrome.
   - Open the `OpenCampus` side panel and click the **Calendar** tab.
   - Show the disconnected state explaining that only the **"Canvas"** calendar is created and updated, and click **Connect Google Calendar**.
2. **OAuth consent screen with Client ID visible (15–20s)**
   - When the Google sign-in window opens, **pause clearly with the address bar visible** so the reviewer can read the `client_id` and `scope` query parameters in the URL (`https://accounts.google.com/o/oauth2/v2/auth?...`).
   - Select your test Google account and walk through the consent screen showing the requested permissions (`calendar.app.created` and `email`), then click **Allow / Continue**.
3. **Connected state & first sync (15–20s)**
   - Return to the side panel **Calendar** tab.
   - Show **"Connected as `<your-email>`"** (demonstrating use of the `email` scope) and the sync completing (or click **Sync now**).
   - Point out the last-synced timestamp and synced event count.
4. **Verify events in Google Calendar (15–20s)**
   - Switch to Google Calendar (`calendar.google.com`).
   - Show the newly created **"Canvas"** secondary calendar in the left sidebar (and that the primary calendar is untouched).
   - Click one synced event to show the title, due time, popup reminders, and link back to Canvas.
5. **Update / completion & popup "Sync now" (20–30s)**
   - Change a setting (e.g., adjust reminders) or mark/submit an item in Canvas.
   - Open the toolbar popup, show the sync status line, and click **Sync now** (or trigger sync from the side panel).
   - Switch back to Google Calendar and show the updated event (e.g., updated reminders, or `✓ ` prefix with reminders removed for a completed item).
6. **Disconnect & revoke (15–20s)**
   - Return to the side panel **Calendar** tab and click **Disconnect**.
   - Show the **"Keep or delete the 'Canvas' calendar in Google?"** prompt (noting **Keep** is selected by default).
   - Confirm disconnect and show the UI returning to the disconnected state.

---

## 3. Pre-Submission Checklist

Complete every item before submitting to Google OAuth verification and the Chrome Web Store:

- [ ] **Check trademark use (open item):** The product name `OpenCampus` no longer contains `"Canvas"` (a trademark of Instructure, Inc.), but the secondary calendar is still named `"Canvas"` and the listing describes the extension as working with Canvas LMS. Google's OAuth brand verification and the Chrome Web Store may flag trademarked names, so confirm the calendar name and listing text are acceptable (rename the calendar if needed) before submitting.
- [ ] **Host `PRIVACY.md` at a public HTTPS URL:** Publish `PRIVACY.md` (for example, via GitHub Pages) at a stable public URL, and enter that Privacy Policy URL (and Homepage URL) in the Google OAuth consent screen and the Chrome Web Store listing.
- [ ] **Verify the homepage / privacy-policy domain:** Add the domain that hosts the homepage and privacy policy as an **authorized domain** on the OAuth consent screen (**Google Auth platform → Branding**), and verify ownership of it in [Google Search Console](https://search.google.com/search-console). Brand verification requires this.
- [ ] **Verify OAuth consent screen & scopes:** In Google Cloud Console (**Google Auth platform → Data Access**), confirm both `https://www.googleapis.com/auth/calendar.app.created` and `https://www.googleapis.com/auth/userinfo.email` are listed.
- [ ] **Confirm `calendar.app.created` scope classification:** `calendar.app.created` is expected to be classified as a **Sensitive** scope (which requires full Google OAuth verification). Confirm its actual classification on the Google Cloud Console **Data Access** page before submitting.
- [ ] **Add the Chrome Web Store redirect URI:** After creating the Chrome Web Store listing and obtaining the production extension ID, add `https://<your-web-store-extension-id>.chromiumapp.org/` to the Web application OAuth client's **Authorized redirect URIs** (keep the dev URI `https://oohcmdmlcoggkohklgnkcheofnnllnfe.chromiumapp.org/` alongside it).
- [ ] **Set the production `VITE_GOOGLE_CLIENT_ID`:** Ensure the production build (`pnpm build`) is built with the final `VITE_GOOGLE_CLIENT_ID` configured.
- [ ] **Run manual release checks on the strict-host build:** Build with `OC_STRICT_HOSTS=1 pnpm build:dev` (keeps production host permissions without `<all_urls>`, proving Google CORS works) and verify on a real Canvas + Google account:
  - [ ] Connect Google Calendar (consent screen, `"Canvas"` calendar created)
  - [ ] First sync (events, reminders, and links appear in Google Calendar)
  - [ ] Popup **Sync now** works and updates the popup status line
  - [ ] Move a due date in Canvas → sync moves the event
  - [ ] Submit/complete an item → sync adds `✓ ` prefix and removes reminders
  - [ ] Delete an event in Google Calendar → next sync keeps it deleted
  - [ ] Move a due date past the sync window → sync removes the event; once the old date has passed (or the clock is set past it) and the new date is in the window → sync brings the event back at the new date
  - [ ] Disconnect (keep/delete prompt defaults to keep, asks Google to revoke the token when one is available, and clears the local token)
- [ ] **Record and upload the demo video** following Section 2 above, and paste the link and Section 1 scope justifications into Google's verification form.
- [ ] **Verify production build output:** Run `pnpm test && pnpm typecheck && pnpm build`, and confirm `.output/chrome-mv3/manifest.json` contains **no `key`** field and `.output/chrome-mv3/` contains **neither `google-spike.html` nor `mcp-spike.html`**.
