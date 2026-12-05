# Google Cloud Setup Guide

This guide walks you through creating the Google Cloud project and OAuth client that `open-canvas` needs to sync Canvas deadlines to Google Calendar. It assumes you have never used Google Cloud before.

> **Reference values for development**
>
> - **Dev extension ID:** `oohcmdmlcoggkohklgnkcheofnnllnfe`
> - **Dev OAuth redirect URI:** `https://oohcmdmlcoggkohklgnkcheofnnllnfe.chromiumapp.org/`
> - **OAuth scopes:** `https://www.googleapis.com/auth/calendar.app.created` and `email`

The development build includes a fixed public key in `wxt.config.ts` so your unpacked dev extension always gets the same ID (`oohcmdmlcoggkohklgnkcheofnnllnfe`).

---

## 1. Create a Google Cloud project

1. Open the [Google Cloud Console](https://console.cloud.google.com/) and sign in with the Google account you want to own the project (a personal Gmail account is recommended; school Google Workspace accounts often restrict Cloud Console).
2. Click the project selector dropdown in the top bar (next to the Google Cloud logo) and click **New Project**.
3. Enter a project name (for example, `open-canvas`), leave **Location** as **No organization**, and click **Create**.
4. Wait a few seconds for the notification, then make sure your new project is selected in the top bar dropdown.

## 2. Enable the Google Calendar API

1. In the left navigation menu, go to **APIs & Services → Library** (or search for `Google Calendar API` in the top search bar).
2. Click **Google Calendar API**.
3. Click **Enable** and wait for the page to finish loading.

## 3. Configure the OAuth consent screen

Google uses the OAuth consent screen to show students what your extension is asking permission to do.

1. In the left navigation menu, go to **Google Auth platform** (or **APIs & Services → OAuth consent screen**). If prompted, click **Get Started**.
2. Fill in the app information:
   - **App name:** `open-canvas` (note: before submitting for public Google verification, decide on your final Chrome Web Store product name).
   - **User support email:** select your email address.
   - **Audience / User Type:** choose **External** (so any Google account can sign in, not just one organization).
   - **Contact information:** enter your email address.
3. Click **Create** / **Save and Continue**.
4. Open the **Data Access** (or **Scopes**) tab and click **Add or remove scopes**:
   - In the **Manually add scopes** box at the bottom, paste:
     ```text
     https://www.googleapis.com/auth/calendar.app.created
     ```
   - Also add the `email` scope (non-sensitive) alongside `calendar.app.created`: tick `.../auth/userinfo.email` in the table, or paste `https://www.googleapis.com/auth/userinfo.email` into the same box. The extension needs it to show which account is connected and to renew sign-in silently, because `calendar.app.created` alone cannot read the account's email.
   - Click **Add to table**, then click **Update**, and then **Save**.
   - **Important — record the scope classification:** Look at which section Google puts `calendar.app.created` under (**Non-sensitive scopes** vs. **Sensitive scopes**) and write that down. Whether it is classified as sensitive determines whether Google requires a full verification review before public launch.
5. Open the **Audience** (or **Test users**) tab:
   - While the app's publishing status is **Testing**, only listed test users can sign in (Google allows up to **100 test users**).
   - Click **Add users**, add your own Google email address (and any extra test accounts you want to try), and click **Save**.

## 4. Create a Web application OAuth client

1. In the left navigation menu, go to **Google Auth platform → Clients** (or **APIs & Services → Credentials → Create Credentials → OAuth client ID**).
2. Click **Create Client** / **Create OAuth client ID**.
3. For **Application type**, select **Web application**. *(Do **not** choose "Chrome Extension" — `open-canvas` uses `chrome.identity.launchWebAuthFlow`, which requires a Web application client.)*
4. Give it a name (for example, `open-canvas extension`).
5. Under **Authorized redirect URIs**, click **Add URI** and enter the development redirect URI verbatim:
   ```text
   https://oohcmdmlcoggkohklgnkcheofnnllnfe.chromiumapp.org/
   ```
   Make sure the trailing slash (`/`) is included.
6. Click **Create**.
7. Copy the **Client ID** (it ends in `.apps.googleusercontent.com`). You can ignore the **Client secret** — the extension never uses or ships a client secret.

> **Before releasing on the Chrome Web Store:** When you upload the production build to the Chrome Web Store, Google assigns it a **different extension ID** (production builds intentionally do not include the dev manifest `key`). Before publishing, come back to this OAuth client and add a **second** Authorized redirect URI for the store build:
>
> ```text
> https://<your-web-store-extension-id>.chromiumapp.org/
> ```
>
> Keep the dev redirect URI in place so local development keeps working.

## 5. Add the Client ID to your local build

Create a `.env.local` file in the root of this repository (`.env.local` is already in `.gitignore` so it will not be committed):

```env
VITE_GOOGLE_CLIENT_ID=your-client-id-here.apps.googleusercontent.com
```

*(Alternatively, you can paste the Client ID directly as the fallback value of `GOOGLE_CLIENT_ID` in `src/lib/calendar/config.ts`, though `.env.local` is preferred during development so you don't accidentally commit local config.)*

## 6. Load the dev build and run the Google spike

1. Build the development version of the extension with strict host permissions:
   ```bash
   OC_STRICT_HOSTS=1 pnpm build:dev
   ```
   The spike must be run from this build. A normal dev build grants `<all_urls>`, and that host permission lets the extension skip CORS for every Google request, so the spike's CORS results would mean nothing. `OC_STRICT_HOSTS=1` keeps the production host permissions while still including the dev key (same extension ID) and the spike page. The report's top-level `hostPermissionCoversGoogle` field should be `false`; if it is `true`, rebuild with the variable set. Run a plain `pnpm build:dev` again afterwards for everyday development, since the dev page-capture tool fetches stylesheets through `<all_urls>`.
2. Open Chrome and navigate to `chrome://extensions`.
3. Turn on **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the `.output/chrome-mv3-dev` folder in this repository.
5. Check the card for `open-canvas` and verify that its **ID** is:
   ```text
   oohcmdmlcoggkohklgnkcheofnnllnfe
   ```
6. Once the dev-only spike page is in place, open this URL in a Chrome tab to test the real Google Calendar OAuth and API flow:
   ```text
   chrome-extension://oohcmdmlcoggkohklgnkcheofnnllnfe/google-spike.html
   ```
