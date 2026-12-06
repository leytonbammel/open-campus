# open-canvas — Project 2: Google Calendar sync — Design

Date: 2026-12-05
Status: approved 2026-12-05

Builds on [Project 1: Foundation](2026-12-03-foundation-design.md). Read that first: its anti-goals, constraints, and data-layer rules still apply unless this document changes them.

## Intent

The author wants Canvas assignments, quizzes and calendar events to show up in Google Calendar automatically, so Google notifies them about due dates and Google Calendar becomes the one place where all their priorities live. Today they have to look in Canvas, or copy things over by hand.

The extension will go public on the Chrome Web Store soon, so the Google side has to pass Google's OAuth app verification and work for students other than the author.

## Goals

1. Assignments, quizzes and Canvas calendar events from the user's active courses appear as **events** in Google Calendar *(the author chose events over Google Tasks: the Tasks API stores only a due date, not a time, so it can't remind someone an hour before an 11:59 pm deadline)*.
2. **Effective notifications**: every synced event has reminders the extension sets. The defaults are 1 week, 24 hours, 6 hours and 1 hour before *(chosen by the author)*, and the user can change them.
3. Events stay in step with Canvas: a moved due date moves the event, and a deleted item removes its event. Submitted work is marked done and stops reminding.
4. Any student can connect **any Google account**, school or personal.
5. The Google side is ready for **Google's OAuth verification** and a public Web Store release.

## Non-goals

- Outlook or other calendars (later project).
- Two-way sync. Changes made in Google never flow back to Canvas.
- Google Tasks.
- Syncing Canvas planner notes (personal to-dos), ungraded discussions or announcements.
- Planned study sessions, auto-scheduling and custom reminder rules per course (Project 5).
- Per-course event colors (the calendar has one color, chosen by the user in Google).
- Background sync on a timer. Project 1 already decided that sync runs only while a Canvas tab is open, or on "Sync now".
- Submitting the app to Google's verification or to the Web Store. Project 2 produces what those submissions need; the author submits them.

## Anti-goals (failure even if it "works")

- **Touching the user's other calendars or events.** The extension writes only to the calendar it created.
- **Mass deletion from bad data.** A failed, partial or empty Canvas response must never delete events. Deletion happens only when a complete, successful fetch shows that an item is gone.
- **Duplicate events.** These must not appear when two Canvas tabs sync at once, when the user's settings sync to a second computer, or after a reinstall.
- **Surprise login windows.** A Google sign-in window opens only when the user clicks something. Background sync failures show a "Reconnect Google" prompt instead.
- **Phoning home.** Still no servers, analytics or accounts of our own. Project 1's list of allowed network destinations gains Google's OAuth and Calendar API endpoints, and only after the user connects Google.
- **Making Canvas feel slow.** Sync runs after the page has loaded and never blocks theming or the dashboard.

## Constraints

- Calendar access is a sensitive Google scope. Before strangers can sign in, Google requires a verified OAuth consent screen: a privacy policy URL, a homepage, a demo video and a written reason for each scope. Google quotes 3–5 business days for review, but sensitive-scope reviews often take weeks with back-and-forth; plan the launch around weeks. Until then the app works only for up to 100 test users added in the Google Cloud console.
- Request the **narrowest scope** that works. The preferred scope is `https://www.googleapis.com/auth/calendar.app.created`, which covers creating secondary calendars and managing events on those calendars only. If it turns out not to support something this design needs, fall back to the narrowest one that does and record why. Whether Google classifies `calendar.app.created` as sensitive is unconfirmed; treat it as sensitive and plan for verification unless the Cloud console's consent-screen page says otherwise. Whether it allows listing, reading and deleting the calendars the app created (`calendarList.list`, `calendars.get`, `calendars.delete`) is checked by the early spike (see Testing).
- `chrome.identity` is not available in content scripts. All Google calls happen in the background service worker.
- The OAuth redirect URI (`https://<extension-id>.chromiumapp.org/`) depends on the extension ID. Development builds need a fixed ID (a manifest `key`) so the redirect URI stays registered, and the Web Store ID has to be added to the OAuth client before release.
- School-managed Google accounts (Google Workspace for Education, especially users under 18) often block outside apps unless an admin approves them. The extension can't fix that. It should detect the error and tell the user to connect a personal account or ask their school.
- The Google Cloud project and OAuth client are created by the author in their own Google account. Agents can't do that step (it needs the author's credentials).
- The implicit (token) flow is discouraged by Google and could be retired later. Accepted risk; the auth code should be isolated in one module so the flow can be swapped.
- Google Calendar API per-user rate limits. Writes must back off on 403 `rateLimitExceeded` / 429 responses.

## Approaches considered

**What a Canvas item becomes in Google**

- **Calendar events for everything — chosen by the author.** Reliable timed reminders. No checkbox; completion is shown on the event itself.
- Google Tasks for assignments and quizzes. Dropped: the Tasks API saves only the due date, so tasks can't notify before a deadline time.
- Subscribing Google Calendar to Canvas's own `.ics` feed URL. No login or Google review, but Google refreshes subscribed feeds up to a day late, doesn't let users set notifications on them, and offers no control over content. Dropped because notifications are the point.

**How users sign in to Google**

- **`chrome.identity.launchWebAuthFlow` with a normal Google login window — chosen by the author.** Works with any Google account, doesn't need Chrome sign-in, and works in Firefox later. Cost: access tokens last about an hour with no refresh token. The extension renews them silently (non-interactive flow) while the user is still signed in to Google in the browser, and asks the user to reconnect when that fails.
- `chrome.identity.getAuthToken` (Chrome's own sign-in). Smoothest renewal, but tied to the Chrome profile's account and Chrome-only. Dropped because students often keep their real calendar on a different account from their Chrome profile.

## Design

### Pieces and where they run

- **Content script (Canvas tab)** gathers Canvas items with the existing data layer (same-origin API, user's session, caching, pagination, rate limits) and hands them to the background worker as one complete snapshot, together with the Canvas origin and user id. It sends a snapshot only when every fetch succeeded.
- **Background service worker** owns Google: sign-in, tokens, the "Canvas" calendar, and reconciling the snapshot against the events already in that calendar.
- **Side panel** gets a new **Calendar** section. The **popup** gets a sync status line and a "Sync now" button.

### Connecting Google

- "Connect Google Calendar" in the side panel runs the interactive login (`launchWebAuthFlow`, OAuth implicit/token flow with a "Web application" OAuth client and `prompt=select_account`). No client secret exists or ships. The client ID is public by design.
- The access token is kept in `chrome.storage.session` (memory only, survives worker restarts, not written to disk). The connected account's email (used as `login_hint` for silent renewal) is kept in `chrome.storage.local`. The calendar id is kept in `chrome.storage.sync`, keyed by Google account email, so a second computer finds it (see below). If `calendar.app.created` alone can't reveal the account's email, add the non-sensitive `email` scope (the spike checks this).
- Silent renewal (`interactive: false`, `prompt=none`) is tried when the token is missing or expired. If it fails, sync stops and the popup and side panel show "Reconnect Google".
- "Disconnect" revokes the token and clears the stored account. It then asks whether to keep the "Canvas" calendar in Google or delete it. The calendar is deleted only if the user explicitly chooses that.
- The Workspace "app blocked by admin" error gets its own message (see Constraints).

### The "Canvas" calendar

- On connect, the extension first looks for a calendar it created earlier: the stored id (kept in `chrome.storage.sync`, so a second computer finds it), and failing that, the account's calendar list, matched on a fixed marker in the calendar's description (e.g. "Created by open-canvas"). Only if neither finds one does it create a secondary calendar named "Canvas" (the name may follow the store-listing rename; see Open items) in the user's time zone. This keeps reinstalls and second computers from creating a second calendar. *(Designer's call.)*
- If that calendar has been deleted in Google, the next sync recreates it after telling the user ("Your Canvas calendar was removed; recreated it"). *(Designer's call: treat deleting the calendar as a reset, not as disconnecting. The user can disconnect explicitly.)*
- One calendar holds events from every Canvas site and account the user syncs. Each event records its source in private extended properties (Canvas origin, Canvas user id, item type, item id), and reconciling only ever touches events whose origin and user match the snapshot.

### What syncs

- Sources: Canvas planner items (assignments, quizzes, graded discussions) and Canvas calendar events, for active courses, plus the user's personal Canvas calendar events (no course; titled without a course prefix). *(Designer's call to include personal events.)* The existing `UpcomingItem` type lacks some needed fields (plannable id and type, event start and end, all-day flag). Extend the data layer's types and mapping instead of making a second path.
- **Window:** from the start of today to N weeks ahead. N defaults to 4 and can be changed in settings (1–8 weeks). *(Designer's call.)* Events whose Google start is already in the past are never deleted by reconciling, so history stays put. The one exception is an update: if Canvas moves a past item's due date back into the window (an extension), its event is moved forward and gets its reminders again. *(Designer's call, made after plan review.)*
- Items with no due date are skipped.
- **Per-course toggle** in settings. Courses are on by default, including newly appearing ones. A course switched off has its future events removed on the next sync; its past events stay. *(Designer's call.)*

### Event shape

- **Assignment, quiz or graded discussion:** a short event that **starts at the due time**, so reminders count back from the deadline. The exact length (zero-length versus a short block) is left to the builder, as long as it starts at the due time. Title: course code or short name + item title. The description contains a link to the Canvas page; the event also carries Canvas as its `source` link.
- **Canvas calendar event:** its real start and end, all-day when Canvas marks it all-day, title and location as in Canvas, with a link back.
- **Reminders:** popup reminders set on every event from the user's reminder setting (default 1 week, 24 hours, 6 hours and 1 hour before). Events don't rely on the calendar's default notifications. The settings UI enforces Google's limits (at most 5 reminders, at most 4 weeks before).
- **All-day events** get one reminder at 9:00 the day before instead of the timed reminders, since "1 hour before" an all-day event would fire at 11 pm the night before. *(Designer's call.)*
- **Done** applies only to assignments, quizzes and graded discussions; Canvas calendar events are never marked done (the data layer's `done` is forced true for them for the dashboard's sake, so don't use it for events). When Canvas reports the item submitted, graded, or marked complete in the planner (the data layer's existing `done` logic), the title gets a "✓ " prefix and the event's reminders are removed. If the item becomes not-done again (e.g. resubmission required), the prefix and reminders come back.

### Reconciling

- **Deterministic event ids.** Each Google event id is derived from a hash of (Canvas origin, Canvas user id, item type, item id), encoded in base32hex (lowercase `a`–`v` and `0`–`9`, length 5–1024, as Google requires for client-set ids; plain hex works too, base64 does not). Two tabs, two computers or a reinstall all compute the same id, so inserts can't duplicate (a 409 conflict means "already exists; update it").
- On each sync: list the extension's events in the window (with `showDeleted=true`), then compute creates, updates (title, time, description, reminders, done state) and deletes for this origin and user. Cancelled events come back with sparse fields (extended properties may be missing), so match by event id, never by property filters. Apply them with bounded concurrency and backoff.
- **The extension owns these events.** If the user edits one in Google, the next sync puts the synced fields back to match Canvas.
- **If the user deletes one of these events in Google, it stays deleted.** *(Designer's call: a student deleting an optional assignment shouldn't see it come back.)* Google can't tell a user's delete from the extension's: both leave a cancelled event with the same id, and re-inserting returns 409. So the extension keeps a local record (`storage.local`, pruned once past) of events *it* deleted. When such an item reappears, the extension un-cancels the event with a full update. A cancelled event with no local record counts as deleted by the user and stays deleted. If the local record is lost (reinstall), the rare reappearing item stays deleted. That's accepted. Google doesn't promise to keep cancelled events forever; if one is gone, the id is free and a normal insert works.
- Deletes only happen under the rule in Anti-goals: a complete, successful snapshot. An empty snapshot (no courses, or no items at all) counts as incomplete. A fetch that stops at a page cap while Canvas still offers a next page is incomplete. The planner fetch passes the window's end date so the cap is rarely hit.
- **Items that leave the window without being deleted in Canvas** (due date moved past the window, or into the past) are treated as missing from the snapshot. The future event is deleted by the extension (and recorded locally as above), and comes back via un-cancel when the item is in the window again. Events whose *Google* start is already in the past are never deleted, though an extended deadline can move one forward (see Window). *(Designer's call.)*
- One sync at a time per browser, using the existing Web Locks pattern (`withStorageLock` or a separate lock name).

### When sync runs

- When a Canvas page loads (after the page is ready), if the last successful sync for that origin and user was more than ~30 minutes ago and Google is connected.
- "Sync now" in the popup or side panel asks an open Canvas tab to send a fresh snapshot (bypassing the data layer's cache). If no Canvas tab is open, the button says "Open Canvas to sync".
- Settings changes that affect events (reminders, window, course toggles) trigger a sync through an open Canvas tab the same way.

### Settings and UI

Side panel → **Calendar**:

```
Google Calendar
  Connected as  student@gmail.com        [Disconnect]
  Last synced 10:42 · 23 events          [Sync now]

  Reminders     [1 week ×] [24 hours ×] [6 hours ×] [1 hour ×] [+ add]
  Sync ahead    [4 weeks ▾]
  Courses       [✓] BIO 101   [✓] CHEM 210   [ ] Advising
```

Not connected: a short explanation (what gets synced, that only the "Canvas" calendar is touched) and "Connect Google Calendar". Error states: "Reconnect Google", "Your school blocks this app — connect a personal Google account", "Open Canvas to sync".

Popup: one line of status ("Synced 10:42" / "Reconnect Google") and "Sync now".

Calendar settings go in `chrome.storage.sync` with the rest of the settings. Course toggles are keyed by Canvas origin + course id (don't repeat the Project 1 backlog bug of course-id-only keys). The token, account and sync bookkeeping go in `storage.session` / `storage.local`.

### Manifest

- Add the `identity` permission. The OAuth client id is a build-time constant (public, not a secret). No manifest `oauth2` block is needed, since that belongs to `getAuthToken`.
- Calls to `https://www.googleapis.com/` and `https://accounts.google.com/` from the service worker. Add host permissions only if CORS requires it; prefer not to.
- A fixed `key` for development builds so the extension id (and redirect URI) is stable.

### Publishing prerequisites (produced in this project, submitted by the author)

- `docs/google-cloud-setup.md`: step-by-step for the author to create the Google Cloud project, enable the Calendar API, configure the consent screen (scopes, test users), create the OAuth client with the dev and store redirect URIs, and paste the client id into the build config.
- A privacy policy (`PRIVACY.md`, also suitable for publishing as a web page, e.g. GitHub Pages) that says exactly what data is accessed, where it goes, and that nothing is sent to servers of ours.
- Text for the scope justification and a script/checklist for the demo video Google asks for.
- README section on Calendar sync.

### Testing

- Unit tests (Vitest) for: event id derivation, mapping Canvas items to event bodies (timed, all-day, done, reminders), reconcile diffs (create/update/delete/no-op, user-deleted stays deleted, edited is restored, other origins untouched, past events untouched), the "incomplete snapshot never deletes" rule, token expiry and silent-renewal fallback, and 409/429 handling, all against a mocked Google API.
- **A real-Google spike comes early and blocks the Google client work.** Agents can't sign in to Google, so an early task builds a dev-only page (development builds only, like Project 1's page capture) that the author opens once. It connects with `calendar.app.created` and tries every call the design relies on: create calendar, find it again through the calendar list, insert with a client-set id, 409 on duplicate, delete then list with `showDeleted`, un-cancel by update, delete calendar, silent renewal. It prints the results for the author to paste back. If the scope falls short, choose the fallback scope then.
- **Google Cloud setup comes early.** The author needs to create the OAuth client before anything can be tried against real Google. Development against mocks doesn't wait for it, but the first real end-to-end check does.
- Manual check by the author on their real Canvas and Google account before calling the project done: connect, first sync, move a due date, submit something, delete an event in Google, disconnect.

## How development will run

Implementation is done by subagents, mostly Gemini via `agy` (the `dispatching-gemini-agents` skill), with Claude reviewing. Claude acts as advisor.

## Left to the builder

- Exact event length for due-time events; title format details.
- How the snapshot and sync results travel between content script and worker (message shapes).
- Hash and encoding for event ids, within Google's id rules.
- Concurrency limit and backoff numbers for Google writes; the sync-throttle interval (~30 min).
- Side panel and popup layout within the sections above.

## Open items

- **Product name.** The Google consent screen shows the app's name and goes through Google's brand review. "Canvas" in the name may be questioned (Project 1 already flagged the Instructure trademark). Decide the public name before submitting for Google verification, and name the calendar to match.
