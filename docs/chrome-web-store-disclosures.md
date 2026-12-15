# Chrome Web Store Disclosures — OpenCampus

Copy-pasteable text for the Chrome Web Store **Privacy practices** tab (single-purpose description, permission justifications, and user data disclosures).

See also [Privacy Policy](../PRIVACY.md) and [Google OAuth Verification Materials](google-verification.md).

---

## 1. Single-Purpose Description

> OpenCampus enhances Canvas LMS in Chrome with customizable themes, dark mode, dashboard cards and sidebar widgets (to-do list, announcements, completed work, course progress bars, and course grade calculator), optional Google Calendar sync for Canvas deadlines, and optional read-only AI assistant access (MCP) to user-allowlisted Canvas courses.

---

## 2. Permission Justifications

### `storage`
> Stores user preferences (themes, dark mode schedule, dashboard card and sidebar settings, grade calculator settings, Google Calendar sync preferences and calendar IDs) in `chrome.storage.sync`, local caches and optional AI access credentials/allowlist in `chrome.storage.local` (never synced), and transient Google OAuth access tokens in memory-only `chrome.storage.session`.

### `sidePanel`
> Hosts the extension's full settings interface — theme editor with live preview, dashboard card and sidebar customization, course grade calculator settings, Google Calendar sync controls, optional AI access pairing and course allowlist controls, and custom site management — scoped to the user's active Canvas tab.

### `scripting`
> Dynamically registers the extension's Canvas content script and theme stylesheets on custom school-hosted Canvas domains only after the user explicitly grants host access to that origin via "Use on this site" in the popup.

### `activeTab`
> Reads the active tab's URL only when the user clicks the toolbar icon to open the popup, so the popup can determine whether the current page is a Canvas site and offer the "Use on this site" toggle for custom school domains.

### `identity`
> Runs `chrome.identity.launchWebAuthFlow` solely when the user explicitly clicks "Connect Google Calendar" in the side panel, allowing the user to authorize read/write access to a single dedicated secondary calendar named "Canvas" (`calendar.app.created`) and read their account email (`userinfo.email`) without requiring broad Google host permissions.

### `alarms`
> Used exclusively when the user opts into the optional AI access (MCP) feature: runs a periodic reconnect check so Chrome can restore the extension's outbound WebSocket connection to the stateless OpenCampus relay if the Manifest V3 service worker was terminated by Chrome. No alarm is scheduled when AI access is disabled.

### `offscreen`
> Opens a single hidden offscreen document (`/offscreen.html`) for two local-only tasks: (1) observing Chrome's `prefers-color-scheme` media query so the extension's toolbar icon adapts to Chrome's light and dark themes, and (2) locally parsing and extracting plain text from Canvas course files (PDF, PPTX, DOCX, HTML) when a user-paired AI client invokes the read-only `read_file` tool, so raw binary files never leave the browser.

### Host permission: `https://*.instructure.com/*`
> Automatically injects OpenCampus themes and dashboard enhancements on standard Instructure-hosted Canvas LMS sites and allows the extension's background service worker to make read-only Canvas API requests using the user's existing browser session for the optional AI access feature.

### Optional host permission: `https://*/*`
> Never requested at install time. Requested one specific origin at a time only when a user opens a Canvas LMS hosted on a custom school domain and explicitly clicks "Use on this site" in the popup.

---

## 3. Data Usage & Limited Use Disclosure

- **Data collected / handled:**
  - **Authentication / credentials:** Short-lived Google OAuth access token (memory-only in `chrome.storage.session`, only if the user connects Google Calendar); anonymous relay `user_id` and secret (in `chrome.storage.local`, never synced, only if the user enables AI access).
  - **Website content (Canvas LMS):** Course names, assignments, due dates, grades, announcements, discussions, syllabi, modules, and course files read using the user's active Canvas session solely to power the extension's Canvas UI, optional Google Calendar sync (sent directly from the browser to the user's own Google Calendar), and optional read-only AI access (forwarded in memory through the stateless OpenCampus relay only to an AI client explicitly paired by the user, and only for courses checked in the user's allowlist).
- **Certifications (all true):**
  - We do **not** sell or transfer user data to third parties, outside of the approved use cases initiated by the user (syncing to the user's own Google Calendar, or replying to an AI client the user explicitly paired).
  - We do **not** use or transfer user data for purposes unrelated to the extension's single purpose.
  - We do **not** use or transfer user data to determine creditworthiness or for lending purposes.
  - The extension contains **no analytics, no telemetry, no advertising, and no remote code execution**. All executable code is bundled in the extension package.
