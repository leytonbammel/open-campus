# open-canvas Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Dispatch implementers per the `dispatching-gemini-agents` skill (the author asked for Gemini agents to share the work).

**Goal:** A Chrome MV3 extension that themes Canvas LMS with unlimited user themes (plus light/dark scheduling), customizes dashboard cards (colors, images, grades, upcoming assignments), and provides a reusable same-origin Canvas data layer, with no servers or accounts.

**Architecture:** WXT builds three surfaces: a content script on Canvas pages (theme runtime, card features, data layer), a background service worker (keeps a resolved "theme cache" in storage, registers custom-site scripts), and two React UIs (toolbar popup for quick actions, side panel for full settings). Theming is a static override stylesheet whose rules all sit under `html.oc-themed` and read `--oc-*` CSS variables; switching themes only swaps the variable values.

**Tech Stack:** Node 22, pnpm, WXT 0.21, TypeScript, React 19, Tailwind 4 (`@tailwindcss/vite`, popup/side panel only), Vitest 5 + happy-dom + `wxt/testing` (fake browser), @testing-library/react, Playwright (visual checks).

**Spec:** `docs/superpowers/specs/2026-12-03-foundation-design.md`

## Global Constraints

- Manifest V3, Chrome only. Production permissions are exactly: `storage`, `sidePanel`, `scripting`, `activeTab`; `host_permissions: ["https://*.instructure.com/*"]`; `optional_host_permissions: ["https://*/*"]`. No `<all_urls>` and no `tabs` in production.
- Development builds (`--mode development`) may add `<all_urls>` to `host_permissions`, used only by the page-capture tool. The capture tool must not exist in production bundles.
- No network requests except: the user's Canvas origin, `https://fonts.googleapis.com` / `https://fonts.gstatic.com` (only when a font is chosen), and image URLs the user entered. No analytics.
- Do not copy anything from BetterCampus/BetterCanvas: code, CSS, images, preset themes, or names. Write everything fresh.
- Never theme or modify quiz-taking pages or LockDown Browser.
- All user-visible strings live in `src/lib/strings.ts`.
- `chrome.storage.sync` items must stay under 8,000 bytes each.
- Every rule in the override stylesheet is scoped under `html.oc-themed`, so the stylesheet does nothing when theming is off.
- Theme values reach CSS only after `validateTheme` passes (they're injected into a `<style>` tag).
- License: MIT. Copyright holder = the repo's `git config user.name`.
- Commit after every task. Commit messages are a subject line plus optional body only: no trailers, no Co-Authored-By, no AI attribution (the author's github-commits rule).

## Review Focus

1. **Malicious or broken imported theme** (a color like `red;}body{display:none`, a `javascript:` or quote-bearing image URL, a 5 MB file, `"v": 99`): import is refused with a readable error and nothing is applied. Owned by Task 4 and Task 6.
2. **Two Canvas accounts or two schools in one browser**: grades and assignments cached for one user are never shown to another. Owned by Task 10.
3. **Deleting the theme that's currently in use**: Canvas falls back to the default preset for that slot instead of going unstyled or breaking. Owned by Task 8.
4. **Courses with hidden totals, no grades yet, or letter-only grading**: the card badge shows the letter or nothing, never `null%`, `NaN%` or `undefined`. Owned by Task 13.
5. **Canvas re-rendering the dashboard** (late load, switching card/list view, returning to the page): each card gets exactly one badge and one assignment list, with no duplicates. Owned by Tasks 12 and 13.

---

## File Structure

```
package.json  wxt.config.ts  tsconfig.json  vitest.config.ts  LICENSE  README.md  .gitignore
src/
  entrypoints/
    background.ts                 # theme-cache upkeep, custom-site scripts, dev CSS fetch
    canvas.content/index.ts       # content script entry (Canvas pages)
    popup/{index.html,main.tsx,App.tsx}
    sidepanel/{index.html,main.tsx,App.tsx}
    sidepanel/sections/{Themes.tsx,ThemeEditor.tsx,DarkMode.tsx,Cards.tsx,Sites.tsx,About.tsx}
  lib/
    strings.ts                    # all UI text
    messages.ts                   # runtime message types
    color.ts                      # contrast math
    sites.ts                      # custom-domain permission + registration
    canvas/{detect.ts,api.ts,cache.ts,self.ts,endpoints.ts,types.ts}
    themes/{schema.ts,fonts.ts,css-vars.ts,presets.ts,share.ts,dark-mode.ts,theme-cache.ts}
    storage/{settings.ts,themes-store.ts}
    dev/sanitize.ts               # page-capture sanitizer (dev only)
  content/
    theme-runtime.ts
    dev-capture.ts                # dev-only capture button
    cards/{card-dom.ts,card-look.ts,card-extras.ts,format.ts,start-cards.ts}
    styles/{index.css,base.css,global-nav.css,dashboard.css,cards.css,course.css,
            modules.css,assignments.css,syllabus.css,grades.css,calendar.css,
            inbox.css,discussions.css,files.css,rich-content.css}
tests/
  unit/...                        # mirrors src/
  fixtures/canvas/*.json          # API response fixtures
  fixtures/dom/*.html             # small DOM fixtures cut from captured pages
  visual/{playwright.config.ts,themes.spec.ts,coverage.ts,contrast.ts}
  visual/pages/                   # author-captured pages (gitignored)
  visual/output/                  # screenshots (gitignored)
```

---

### Task 1: Project scaffold

**Files:**
- Create: `package.json`, `wxt.config.ts`, `tsconfig.json`, `vitest.config.ts`, `.gitignore`, `LICENSE`, `README.md`, `src/lib/strings.ts`, `src/lib/messages.ts`, `src/entrypoints/background.ts` (empty `defineBackground`), `src/entrypoints/popup/*` and `src/entrypoints/sidepanel/*` (placeholder "open-canvas" heading), `tests/unit/manifest.test.ts`

**Interfaces:**
- Produces: scripts `dev`, `build` (`wxt build`), `build:dev` (`wxt build --mode development`), `test` (`vitest run`), `typecheck` (`tsc --noEmit`), `test:visual` (Task 14). `t` export in `strings.ts` (a nested object of strings). `OcMessage` union in `messages.ts`:
  ```ts
  export type OcMessage =
    | { type: 'oc/preview'; varsCss: string; fontHref: string | null; dark: boolean }
    | { type: 'oc/preview-end' }
    | { type: 'oc/fetch-css'; urls: string[] }        // dev only; reply: { texts: (string | null)[] }
    | { type: 'oc/sites-changed' };
  ```
- `wxt.config.ts` exports a manifest function `({ mode }) => ({...})` applying the Global Constraints permissions, adding `<all_urls>` only when `mode === 'development'`. Name "open-canvas", description "Themes and dashboard upgrades for Canvas LMS. Free and open source." Vitest uses `WxtVitest()` from `wxt/testing` and `environment: 'happy-dom'`.
- `.gitignore`: `node_modules`, `.output`, `.wxt`, `tests/visual/pages/`, `tests/visual/output/`, `test-results`.

- [ ] **Step 1: Init pnpm project and install deps**: `wxt @wxt-dev/module-react react react-dom tailwindcss @tailwindcss/vite`, dev: `typescript vitest happy-dom @testing-library/react @testing-library/dom @playwright/test @types/react @types/react-dom @types/chrome`.
- [ ] **Step 2: Write the failing manifest test** in `tests/unit/manifest.test.ts`. It imports the manifest function from `wxt.config.ts` (export it as `buildManifest`) and asserts:
  ```ts
  const prod = buildManifest({ mode: 'production' } as any);
  expect(prod.permissions?.sort()).toEqual(['activeTab', 'scripting', 'sidePanel', 'storage']);
  expect(prod.host_permissions).toEqual(['https://*.instructure.com/*']);
  expect(prod.optional_host_permissions).toEqual(['https://*/*']);
  const dev = buildManifest({ mode: 'development' } as any);
  expect(dev.host_permissions).toContain('<all_urls>');
  ```
- [ ] **Step 3: Run** `pnpm test`. Expected: FAIL (`buildManifest` not exported).
- [ ] **Step 4: Implement** the config, entrypoints and files listed above.
- [ ] **Step 5: Verify** `pnpm test` passes, `pnpm typecheck` is clean, and `pnpm build` succeeds. The built `manifest.json` has no `<all_urls>` and has `side_panel.default_path`.
- [ ] **Step 6: Commit** `chore: scaffold WXT extension`.

---

### Task 2: Canvas page detection

**Files:**
- Create: `src/lib/canvas/detect.ts`
- Test: `tests/unit/canvas/detect.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type PageType = 'dashboard' | 'course-home' | 'modules' | 'assignments' | 'assignment'
    | 'grades' | 'calendar' | 'inbox' | 'discussions' | 'announcements' | 'files' | 'syllabus' | 'other';
  export function isCanvasDocument(doc: Document): boolean;   // Canvas app root present (`#application.ic-app`)
  export function isQuizTakingUrl(url: URL): boolean;
  export function isLockdownBrowser(userAgent: string): boolean;  // /LockDown|Respondus/i
  export function classifyPage(url: URL): PageType;
  ```

- [ ] **Step 1: Write failing tests**:
  ```ts
  test.each([
    ['/', 'dashboard'], ['/courses/12', 'course-home'], ['/courses/12/modules', 'modules'],
    ['/courses/12/assignments', 'assignments'], ['/courses/12/assignments/9', 'assignment'],
    ['/courses/12/grades', 'grades'], ['/calendar', 'calendar'], ['/conversations', 'inbox'],
    ['/courses/12/discussion_topics', 'discussions'], ['/courses/12/announcements', 'announcements'],
    ['/courses/12/files', 'files'], ['/courses/12/assignments/syllabus', 'syllabus'], ['/profile', 'other'],
  ])('classifyPage(%s) = %s', (path, type) => expect(classifyPage(new URL('https://x.instructure.com' + path))).toBe(type));
  test('quiz take pages', () => {
    expect(isQuizTakingUrl(new URL('https://x.instructure.com/courses/1/quizzes/5/take'))).toBe(true);
    expect(isQuizTakingUrl(new URL('https://x.instructure.com/courses/1/quizzes/5/take?user_id=3'))).toBe(true);
    expect(isQuizTakingUrl(new URL('https://x.instructure.com/courses/1/quizzes/5'))).toBe(false);
  });
  test('lockdown', () => expect(isLockdownBrowser('Mozilla/5.0 ... LockDown Browser')).toBe(true));
  test('canvas doc', () => {
    document.body.innerHTML = '<div id="application" class="ic-app"></div>';
    expect(isCanvasDocument(document)).toBe(true);
    document.body.innerHTML = '<div id="app"></div>';
    expect(isCanvasDocument(document)).toBe(false);
  });
  ```
- [ ] **Step 2: Run** `pnpm test tests/unit/canvas/detect.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `detect.ts`. Path regexes may tolerate trailing slashes and query strings.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat: detect Canvas pages, quiz pages and page types`.

---

### Task 3: Dev-only page capture tool

**Files:**
- Create: `src/lib/dev/sanitize.ts`, `src/content/dev-capture.ts`, `src/entrypoints/canvas.content/index.ts` (entry: `matches: ['https://*.instructure.com/*']`, `excludeGlobs: ['*://*quiz-lti*', '*://*canvadocs*']`, `runAt: 'document_start'`; for now it only mounts the capture button in development)
- Modify: `src/entrypoints/background.ts` (handle `oc/fetch-css` only when `import.meta.env.MODE === 'development'`: fetch each URL and reply with the texts, or `null` on failure)
- Test: `tests/unit/dev/sanitize.test.ts`

**Interfaces:**
- Consumes: `classifyPage` (Task 2), `OcMessage` (Task 1).
- Produces:
  ```ts
  export function scrambleText(s: string): string;   // letters→x/X by case, digits→0, everything else unchanged
  export function sanitizeDocument(doc: Document, cssByHref: Map<string, string>): string; // full HTML string
  export function captureFilename(type: PageType, trayOpen: boolean): string; // `canvas-${type}${trayOpen ? '-tray' : ''}.html`
  ```
  `sanitizeDocument` works on a clone. It removes every `<script>`, `<noscript>`, `meta[name=csrf-token]` and `input[name=authenticity_token]`. It scrambles every text node plus the `alt`, `title`, `aria-label`, `placeholder` and `value` attributes. It sets every `img[src]` (and `srcset`) to a 1×1 gray data URI and strips `style` background-image URLs. It replaces each `link[rel=stylesheet]` with a `<style>` holding `cssByHref.get(absoluteHref)` (relative `url()`s inside rewritten to absolute), and keeps the `<link>` if the text is missing. It adds `<base href="{origin}/">`.
- The capture button only exists when `import.meta.env.MODE === 'development'`. It's a small fixed button labelled "Save page for testing" in the bottom-left corner. Clicking it collects the stylesheet hrefs, asks the background for their CSS, sanitizes the page, and downloads it via an object-URL anchor. `trayOpen` = `#nav-tray-portal` has child elements.

- [ ] **Step 1: Write failing tests**:
  ```ts
  test('scrambleText', () => expect(scrambleText('Jane Doe 93.5%')).toBe('Xxxx Xxx 00.0%'));
  test('sanitizeDocument strips personal data', () => {
    document.documentElement.innerHTML = `<head><meta name="csrf-token" content="abc">
      <link rel="stylesheet" href="https://cdn.example/a.css"><script>ENV={}</script></head>
      <body><span title="Jane Doe">Jane Doe</span><img src="https://x/avatar.png" alt="Jane">
      <input name="authenticity_token" value="tok"></body>`;
    const html = sanitizeDocument(document, new Map([['https://cdn.example/a.css', 'body{color:red}']]));
    for (const leaked of ['Jane', 'abc', 'tok', 'avatar.png', 'ENV={}']) expect(html).not.toContain(leaked);
    expect(html).toContain('body{color:red}');
    expect(html).toContain('Xxxx Xxx');
  });
  test('captureFilename', () => expect(captureFilename('dashboard', true)).toBe('canvas-dashboard-tray.html'));
  ```
- [ ] **Step 2: Run** `pnpm test tests/unit/dev/sanitize.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `sanitize.ts`, `dev-capture.ts`, the content entry and the background handler.
- [ ] **Step 4: Run** the unit tests (PASS). Then run `pnpm build` and confirm the production bundle doesn't contain the button label: `grep -r "Save page for testing" .output/chrome-mv3/ ; echo $?` prints `1`.
- [ ] **Step 5: Run** `pnpm build:dev` and note the output folder it prints.
- [ ] **Step 6: Commit** `feat: dev-only sanitized page capture for style testing`.

### ⏸ Author checkpoint: capture Canvas pages

The orchestrator stops here and asks the author to do the following. Tasks 4–11 don't need the pages and can continue in the meantime. Tasks 12–17 wait for them.

1. In Chrome, go to `chrome://extensions`, turn on Developer mode, click "Load unpacked" and choose the `build:dev` output folder (reachable from Windows as `\\wsl$\<distro>\home\elby\files\work\extensions\open-canvas\.output\<folder>`).
2. On your Canvas, click "Save page for testing" once on each page type: dashboard (card view), dashboard with the Courses tray open, a course home, modules, assignments list, one assignment, grades, calendar, inbox, discussions list, announcements, files, and syllabus.
3. Tell Claude when you're done. Claude copies the files from your Windows Downloads folder into `tests/visual/pages/`, spot-checks that no names or grades survived, and continues.

---

### Task 4: Theme schema, validation and fonts

**Files:**
- Create: `src/lib/themes/schema.ts`, `src/lib/themes/fonts.ts`
- Test: `tests/unit/themes/schema.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export const THEME_VERSION = 1;
  export interface ThemeColors { bg0: string; bg1: string; bg2: string; text0: string; text1: string; text2: string;
    links: string; borders: string; sidebar: string; sidebarText: string }   // each #rrggbb
  export type SidebarStyle = { kind: 'solid' } | { kind: 'gradient'; from: string; to: string } | { kind: 'image'; url: string };
  export interface Theme { v: 1; id: string; name: string; dark: boolean; colors: ThemeColors;
    sidebarStyle: SidebarStyle; font: string | null; cardPalette: string[]; cardImages: string[] }
  export type ValidationResult = { ok: true; theme: Theme } | { ok: false; errors: string[] };
  export function validateTheme(input: unknown): ValidationResult;
  export function isHexColor(s: unknown): s is string;      // /^#[0-9a-fA-F]{6}$/
  export function isSafeImageUrl(s: unknown): s is string;  // https: only, ≤2048 chars, no whitespace/control chars, none of " ' ( ) \ < >
  // fonts.ts
  export interface FontOption { name: string; fallback: 'sans-serif' | 'serif' | 'monospace' | 'cursive' }
  export const FONTS: readonly FontOption[];               // ≥15 Google Fonts; the builder picks the list
  export function fontHref(name: string): string;          // https://fonts.googleapis.com/css2?family=<Name+With+Plus>:wght@400;600;700&display=swap
  export function fontFamilyCss(name: string): string;     // `"Name", <fallback>`
  ```
  Rules: `id` matches `/^(preset:[a-z0-9-]+|user:[0-9a-f-]{36})$/`; `name` is trimmed, 1–40 chars; `cardPalette` and `cardImages` have ≤20 entries each, each passing `isHexColor` / `isSafeImageUrl`; `font` is `null` or a `FONTS` name; unknown extra keys are dropped. `v !== 1` gives the error `unsupported-version`. Each error message names the field path (e.g. `colors.bg0`).

- [ ] **Step 1: Write failing tests**: a `validTheme()` helper plus:
  ```ts
  test('accepts a valid theme', () => expect(validateTheme(validTheme()).ok).toBe(true));
  test.each([
    ['colors.bg0', { colors: { ...validTheme().colors, bg0: 'red;}body{display:none' } }],
    ['sidebarStyle.url', { sidebarStyle: { kind: 'image', url: 'javascript:alert(1)' } }],
    ['sidebarStyle.url', { sidebarStyle: { kind: 'image', url: 'https://x/a.png")' } }],
    ['cardImages.0', { cardImages: ['http://insecure/a.png'] }],
    ['font', { font: 'Comic Sans; } *{' }],
    ['name', { name: '   ' }],
    ['cardPalette', { cardPalette: Array(21).fill('#000000') }],
  ])('rejects bad %s', (path, patch) => {
    const r = validateTheme({ ...validTheme(), ...patch });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join(' ')).toContain(path);
  });
  test('unsupported version', () => {
    const r = validateTheme({ ...validTheme(), v: 99 });
    expect(r.ok === false && r.errors).toEqual(['unsupported-version']);
  });
  test('drops unknown keys', () => {
    const r = validateTheme({ ...validTheme(), evil: 'x' });
    expect(r.ok && 'evil' in r.theme).toBe(false);
  });
  test('fontHref', () => expect(fontHref('Open Sans')).toBe('https://fonts.googleapis.com/css2?family=Open+Sans:wght@400;600;700&display=swap'));
  test('fonts list size', () => expect(FONTS.length).toBeGreaterThanOrEqual(15));
  ```
- [ ] **Step 2: Run** `pnpm test tests/unit/themes/schema.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `schema.ts` and `fonts.ts` (hand-written validator, no schema library).
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat: theme schema with strict validation`.

---

### Task 5: Contrast math, CSS variables and presets

**Files:**
- Create: `src/lib/color.ts`, `src/lib/themes/css-vars.ts`, `src/lib/themes/presets.ts`
- Test: `tests/unit/themes/css-vars.test.ts`, `tests/unit/themes/presets.test.ts`

**Interfaces:**
- Consumes: `Theme`, `validateTheme`, `fontFamilyCss` (Task 4).
- Produces:
  ```ts
  export function contrastRatio(a: string, b: string): number;  // WCAG 2.x, hex inputs
  export const CSS_VARS = ['--oc-bg-0','--oc-bg-1','--oc-bg-2','--oc-text-0','--oc-text-1','--oc-text-2',
    '--oc-link','--oc-border','--oc-sidebar-bg','--oc-sidebar-text','--oc-font'] as const;
  export type CssVarName = typeof CSS_VARS[number];
  export function themeToVars(theme: Theme): Record<CssVarName, string>;
  //   --oc-sidebar-bg: solid → colors.sidebar; gradient → `linear-gradient(<from>, <to>)`; image → `center / cover no-repeat url("<url>")`
  //   --oc-font: font ? fontFamilyCss(font) : 'inherit'
  export function varsToCss(vars: Record<CssVarName, string>): string;  // `:root{--oc-bg-0:#...;...}`
  export const PRESETS: readonly Theme[];   // 8 original themes
  export const DEFAULT_LIGHT_ID = 'preset:paper';
  export const DEFAULT_DARK_ID = 'preset:midnight';
  ```
  Preset ids/names: light `preset:paper` Paper, `preset:meadow` Meadow, `preset:dune` Dune, `preset:harbor` Harbor; dark `preset:midnight` Midnight, `preset:graphite` Graphite, `preset:pine` Pine, `preset:plum` Plum. The colors are the builder's choice and must pass the contrast tests. Each preset has a 6–8 color `cardPalette` and no `cardImages`.

- [ ] **Step 1: Write failing tests**:
  ```ts
  test('contrast', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 1);
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 1);
  });
  test('vars for image sidebar', () => {
    const v = themeToVars({ ...PRESETS[0], sidebarStyle: { kind: 'image', url: 'https://i.example/a.png' } });
    expect(v['--oc-sidebar-bg']).toBe('center / cover no-repeat url("https://i.example/a.png")');
  });
  test('varsToCss', () => expect(varsToCss(themeToVars(PRESETS[0]))).toMatch(/^:root\{--oc-bg-0:#[0-9a-f]{6};/i));
  test('8 presets, unique ids, 4 light + 4 dark', () => {
    expect(PRESETS).toHaveLength(8);
    expect(new Set(PRESETS.map(p => p.id)).size).toBe(8);
    expect(PRESETS.filter(p => p.dark)).toHaveLength(4);
  });
  test.each(PRESETS.map(p => [p.name, p]))('%s is valid and readable', (_n, p) => {
    expect(validateTheme(p).ok).toBe(true);
    for (const bg of [p.colors.bg0, p.colors.bg1, p.colors.bg2]) {
      expect(contrastRatio(p.colors.text0, bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.colors.text1, bg)).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(p.colors.links, bg)).toBeGreaterThanOrEqual(3);
    }
    expect(contrastRatio(p.colors.sidebarText, p.colors.sidebar)).toBeGreaterThanOrEqual(4.5);
  });
  ```
- [ ] **Step 2: Run** `pnpm test tests/unit/themes`. Expected: FAIL.
- [ ] **Step 3: Implement** `color.ts`, `css-vars.ts`, `presets.ts`.
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat: theme CSS variables and 8 original presets`.

---

### Task 6: Theme export and import

**Files:**
- Create: `src/lib/themes/share.ts`
- Test: `tests/unit/themes/share.test.ts`

**Interfaces:**
- Consumes: `Theme`, `validateTheme` (Task 4).
- Produces:
  ```ts
  export function exportThemeJson(theme: Theme): string;   // pretty JSON, 2-space indent
  export function exportThemeCode(theme: Theme): string;   // 'oc1:' + base64url(UTF-8 JSON)
  export type ImportResult = { ok: true; theme: Theme }
    | { ok: false; error: 'too-large' | 'unreadable' | 'invalid' | 'unsupported-version'; details?: string[] };
  export function importTheme(text: string, existingNames: string[]): ImportResult;
  ```
  Input over 20,000 characters gives `too-large`, checked before parsing. The input is accepted as a code (after trimming) or as JSON. An imported theme always gets a fresh id, `user:` + `crypto.randomUUID()`. If its name clashes (case-insensitive) with `existingNames`, append ` (2)`, ` (3)`, …

- [ ] **Step 1: Write failing tests**:
  ```ts
  test('code round trip keeps content, new id', () => {
    const r = importTheme(exportThemeCode(PRESETS[4]), []);
    expect(r.ok && { ...r.theme, id: 'x' }).toEqual({ ...PRESETS[4], id: 'x' });
    expect(r.ok && r.theme.id).toMatch(/^user:/);
  });
  test('json round trip', () => expect(importTheme(exportThemeJson(PRESETS[0]), []).ok).toBe(true));
  test('name clash', () => {
    const r = importTheme(exportThemeJson(PRESETS[0]), ['paper', 'Paper (2)']);
    expect(r.ok && r.theme.name).toBe('Paper (3)');
  });
  test('too large', () => expect(importTheme('x'.repeat(20001), [])).toEqual({ ok: false, error: 'too-large' }));
  test('garbage', () => expect(importTheme('oc1:!!!', [])).toMatchObject({ ok: false, error: 'unreadable' }));
  test('injection refused', () => {
    const bad = { ...PRESETS[0], colors: { ...PRESETS[0].colors, bg0: '#000;}*{display:none' } };
    expect(importTheme(JSON.stringify(bad), [])).toMatchObject({ ok: false, error: 'invalid' });
  });
  test('future version', () => expect(importTheme(JSON.stringify({ ...PRESETS[0], v: 2 }), [])).toMatchObject({ ok: false, error: 'unsupported-version' }));
  ```
- [ ] **Step 2: Run** `pnpm test tests/unit/themes/share.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `share.ts`.
- [ ] **Step 4: Run**. Expected: PASS.
- [ ] **Step 5: Commit** `feat: theme export/import as file or code`.

---

### Task 7: Dark-mode resolution and theme cache

**Files:**
- Create: `src/lib/themes/dark-mode.ts`, `src/lib/themes/theme-cache.ts`
- Test: `tests/unit/themes/dark-mode.test.ts`, `tests/unit/themes/theme-cache.test.ts`

**Interfaces:**
- Consumes: `Theme`, `themeToVars`, `varsToCss`, `fontHref` (Tasks 4–5). `Settings` type from Task 8: define `Settings` in `src/lib/storage/settings.ts` now (type and defaults only) so this task compiles. Task 8 adds the functions.
  ```ts
  export type DarkMode = 'always' | 'never' | 'device' | 'schedule';
  export interface Schedule { start: string; end: string }   // 'HH:MM', 24h, local time
  export interface Settings { themingEnabled: boolean; lightThemeId: string; darkThemeId: string;
    darkMode: DarkMode; darkSchedule: Schedule }
  export const DEFAULT_SETTINGS: Settings = { themingEnabled: false, lightThemeId: 'preset:paper',
    darkThemeId: 'preset:midnight', darkMode: 'device', darkSchedule: { start: '20:00', end: '07:00' } };
  ```
- Produces:
  ```ts
  export function resolveSlot(mode: DarkMode, schedule: Schedule, now: Date, prefersDark: boolean): 'light' | 'dark';
  export function nextScheduleChange(schedule: Schedule, now: Date): Date | null; // null when start === end
  export interface ResolvedTheme { id: string; dark: boolean; varsCss: string; fontHref: string | null;
    cardPalette: string[]; cardImages: string[] }
  export interface ThemeCache { enabled: boolean; mode: DarkMode; schedule: Schedule; light: ResolvedTheme; dark: ResolvedTheme }
  export function resolveTheme(theme: Theme): ResolvedTheme;
  export function buildThemeCache(settings: Settings, light: Theme, dark: Theme): ThemeCache;
  ```
  Schedule semantics: dark when `start <= now < end`, wrapping past midnight when `start > end`. `start === end` means never dark.

- [ ] **Step 1: Write failing tests**:
  ```ts
  const at = (hm: string) => { const [h, m] = hm.split(':').map(Number); return new Date(2026, 0, 15, h, m); };
  const night = { start: '20:00', end: '07:00' };
  test.each([['19:59', 'light'], ['20:00', 'dark'], ['02:00', 'dark'], ['06:59', 'dark'], ['07:00', 'light']])
    ('overnight schedule at %s → %s', (t, slot) => expect(resolveSlot('schedule', night, at(t), false)).toBe(slot));
  test('same-day schedule', () => expect(resolveSlot('schedule', { start: '09:00', end: '17:00' }, at('12:00'), false)).toBe('dark'));
  test('start == end never dark', () => expect(resolveSlot('schedule', { start: '08:00', end: '08:00' }, at('08:00'), true)).toBe('light'));
  test('device / always / never', () => {
    expect(resolveSlot('device', night, at('12:00'), true)).toBe('dark');
    expect(resolveSlot('always', night, at('12:00'), false)).toBe('dark');
    expect(resolveSlot('never', night, at('23:00'), true)).toBe('light');
  });
  test('next change', () => {
    expect(nextScheduleChange(night, at('12:00'))).toEqual(at('20:00'));
    expect(nextScheduleChange(night, at('23:00'))).toEqual(new Date(2026, 0, 16, 7, 0));
  });
  test('buildThemeCache', () => {
    const c = buildThemeCache({ ...DEFAULT_SETTINGS, themingEnabled: true }, PRESETS[0], PRESETS[4]);
    expect(c.enabled).toBe(true);
    expect(c.dark.id).toBe(PRESETS[4].id);
    expect(c.light.varsCss).toBe(varsToCss(themeToVars(PRESETS[0])));
    expect(c.light.fontHref).toBe(PRESETS[0].font ? fontHref(PRESETS[0].font) : null);
  });
  ```
- [ ] **Step 2: Run** `pnpm test tests/unit/themes`. Expected: new tests FAIL.
- [ ] **Step 3: Implement** `dark-mode.ts`, `theme-cache.ts`, and the `Settings` type/defaults.
- [ ] **Step 4: Run**. Expected: PASS.
- [ ] **Step 5: Commit** `feat: dark-mode scheduling and resolved theme cache`.

---

### Task 8: Settings and theme storage, background cache upkeep

**Files:**
- Modify: `src/lib/storage/settings.ts`, `src/entrypoints/background.ts`
- Create: `src/lib/storage/themes-store.ts`
- Test: `tests/unit/storage/settings.test.ts`, `tests/unit/storage/themes-store.test.ts`, `tests/unit/background.test.ts`

**Interfaces:**
- Consumes: Tasks 4–7.
- Produces (storage keys: sync `settings`, sync `cardSettings`; local `savedThemes` as `Record<id, Theme>`, local `themeCache`):
  ```ts
  // settings.ts (additions)
  export interface CardSettings { perCardColors: Record<string, string>; perCardImages: Record<string, string>;
    useThemePalette: boolean; useThemeImages: boolean; gradient: boolean; condensed: boolean; hideOverlay: boolean;
    showGrades: boolean; gradesOnHover: boolean; showAssignments: boolean; assignmentCount: number; showPastDue: boolean;
    fullWidth: boolean }
  export const DEFAULT_CARD_SETTINGS: CardSettings; // all false/empty except useThemePalette: true, useThemeImages: true, assignmentCount: 3
  export class SettingsTooLargeError extends Error {}
  export function getSettings(): Promise<Settings>;            // merged over defaults
  export function updateSettings(patch: Partial<Settings>): Promise<Settings>;
  export function getCardSettings(): Promise<CardSettings>;
  export function updateCardSettings(patch: Partial<CardSettings>): Promise<CardSettings>; // throws SettingsTooLargeError if JSON > 8000 bytes; clamps assignmentCount to 1–10; drops invalid colors/URLs
  export function watchSettings(cb: (s: Settings, c: CardSettings) => void): () => void;
  // themes-store.ts
  export function listThemes(): Promise<Theme[]>;               // PRESETS in order, then saved themes sorted by name
  export function getTheme(id: string): Promise<Theme | null>;
  export function saveTheme(theme: Theme): Promise<Theme>;      // validates; rejects preset ids
  export function deleteTheme(id: string): Promise<void>;       // rejects presets; resets any slot using it to its default
  export function duplicateTheme(id: string): Promise<Theme>;   // new user id, name `${name} copy` (deduped)
  export function applyTheme(id: string, now?: Date, prefersDark?: boolean): Promise<void>; // puts id in the currently active slot, sets themingEnabled true
  // background.ts
  export function refreshThemeCache(): Promise<ThemeCache>;     // reads settings + themes, missing ids fall back to DEFAULT_*_ID, writes local themeCache
  ```
  The background runs `refreshThemeCache` on install, on startup, and on any change to `settings`, `cardSettings` or `savedThemes`.

- [ ] **Step 1: Write failing tests** (use `fakeBrowser` from `wxt/testing`, `fakeBrowser.reset()` in `beforeEach`):
  ```ts
  test('defaults', async () => expect(await getSettings()).toEqual(DEFAULT_SETTINGS));
  test('card settings size guard', async () => {
    const huge = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [String(i), 'https://example.com/' + 'a'.repeat(60)]));
    await expect(updateCardSettings({ perCardImages: huge })).rejects.toBeInstanceOf(SettingsTooLargeError);
  });
  test('assignmentCount clamped', async () => expect((await updateCardSettings({ assignmentCount: 50 })).assignmentCount).toBe(10));
  test('presets are read-only', async () => {
    await expect(saveTheme(PRESETS[0])).rejects.toThrow();
    await expect(deleteTheme(PRESETS[0].id)).rejects.toThrow();
  });
  test('duplicate + list order', async () => {
    const copy = await duplicateTheme('preset:paper');
    expect(copy.name).toBe('Paper copy');
    expect((await listThemes()).map(t => t.id)).toEqual([...PRESETS.map(p => p.id), copy.id]);
  });
  test('deleting the active theme falls back to default', async () => {
    const copy = await duplicateTheme('preset:midnight');
    await updateSettings({ darkThemeId: copy.id, themingEnabled: true });
    await deleteTheme(copy.id);
    expect((await getSettings()).darkThemeId).toBe(DEFAULT_DARK_ID);
    expect((await refreshThemeCache()).dark.id).toBe(DEFAULT_DARK_ID);
  });
  test('applyTheme fills the active slot', async () => {
    await updateSettings({ darkMode: 'never' });
    await applyTheme('preset:meadow', new Date(), false);
    expect(await getSettings()).toMatchObject({ lightThemeId: 'preset:meadow', themingEnabled: true });
  });
  test('missing saved theme id falls back', async () => {
    await updateSettings({ lightThemeId: 'user:00000000-0000-0000-0000-000000000000' });
    expect((await refreshThemeCache()).light.id).toBe(DEFAULT_LIGHT_ID);
  });
  ```
- [ ] **Step 2: Run** `pnpm test tests/unit/storage tests/unit/background.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the stores and the background wiring.
- [ ] **Step 4: Run**. Expected: PASS.
- [ ] **Step 5: Commit** `feat: settings and theme storage with background theme cache`.

---

### Task 9: Theme runtime in the content script

**Files:**
- Create: `src/content/theme-runtime.ts`, `src/content/styles/index.css` (imports `base.css` and, as each later task adds them, the per-area files), `src/content/styles/base.css` (only `html.oc-themed body { background: var(--oc-bg-0); color: var(--oc-text-0); font-family: var(--oc-font); }` for now)
- Modify: `src/entrypoints/canvas.content/index.ts` (import `../../content/styles/index.css`; call `startThemeRuntime(document, window)` first, before anything else)
- Test: `tests/unit/content/theme-runtime.test.ts`

**Interfaces:**
- Consumes: `ThemeCache`, `ResolvedTheme`, `resolveSlot`, `nextScheduleChange` (Task 7); `isQuizTakingUrl`, `isLockdownBrowser`, `isCanvasDocument` (Task 2); `OcMessage` (Task 1).
- Produces:
  ```ts
  export const LAST_APPLIED_KEY = 'oc:last';   // page localStorage: JSON of ResolvedTheme | null
  export function startThemeRuntime(doc: Document, win: Window): Promise<() => void>; // returns stop()
  export function applyResolved(doc: Document, r: ResolvedTheme | null): void;
  export function currentResolved(): ResolvedTheme | null;  // what's applied now (later tasks read the card palette from it)
  export function onResolvedChange(cb: (r: ResolvedTheme | null) => void): () => void;
  ```
  `applyResolved(doc, r)` with non-null `r`: adds class `oc-themed` (plus `oc-dark` when `r.dark`) to `<html>`, upserts `<style id="oc-vars">` with `r.varsCss`, and upserts or removes `<link id="oc-font" rel="stylesheet">`. With `null` it removes all of them.
  Startup order:
  1. If it's a quiz-taking URL or LockDown Browser, return immediately and change nothing.
  2. **Synchronously** apply `localStorage[LAST_APPLIED_KEY]` if present (this prevents the white flash).
  3. Read `themeCache`, resolve the slot (`matchMedia('(prefers-color-scheme: dark)')`), apply it, and write it back to `LAST_APPLIED_KEY` (`null` when disabled).
  4. Re-apply on `themeCache` storage changes, on device color-scheme changes, and at `nextScheduleChange` (re-armed after each change).
  5. `oc/preview` overrides until `oc/preview-end`, which restores the cache-resolved theme.
  6. On `DOMContentLoaded`, if `!isCanvasDocument(doc)`, call `applyResolved(doc, null)` and stop.

- [ ] **Step 1: Write failing tests** (fakeBrowser + happy-dom; seed `themeCache` via `buildThemeCache`):
  ```ts
  test('applies synchronously from localStorage before storage resolves', () => {
    localStorage.setItem(LAST_APPLIED_KEY, JSON.stringify(resolveTheme(PRESETS[4])));
    void startThemeRuntime(document, window);   // not awaited
    expect(document.documentElement.classList.contains('oc-themed')).toBe(true);
    expect(document.getElementById('oc-vars')?.textContent).toBe(resolveTheme(PRESETS[4]).varsCss);
  });
  test('disabled theming removes everything', async () => {
    await seedCache({ themingEnabled: false });
    await startThemeRuntime(document, window);
    expect(document.documentElement.classList.contains('oc-themed')).toBe(false);
    expect(localStorage.getItem(LAST_APPLIED_KEY)).toBe('null');
  });
  test('quiz page untouched', async () => {
    history.replaceState(null, '', '/courses/1/quizzes/2/take');
    await seedCache({ themingEnabled: true });
    await startThemeRuntime(document, window);
    expect(document.documentElement.className).toBe('');
  });
  test('live update on cache change', async () => { /* seed light, start, then write cache with darkMode 'always'; expect oc-dark */ });
  test('preview then preview-end restores', async () => { /* send oc/preview with PRESETS[7] vars; expect vars; send oc/preview-end; expect cache theme */ });
  test('non-Canvas page cleaned up at DOMContentLoaded', async () => { /* body without #application.ic-app; dispatch DOMContentLoaded; expect no oc-themed */ });
  ```
  The builder writes the commented bodies. The comment states each assertion.
- [ ] **Step 2: Run** `pnpm test tests/unit/content/theme-runtime.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `theme-runtime.ts`, `base.css`, `index.css`, and the entry wiring.
- [ ] **Step 4: Run**. Expected: PASS. Then `pnpm build` and check that the built manifest's content script lists `content-scripts/canvas.css`.
- [ ] **Step 5: Commit** `feat: flash-free theme runtime with live updates and preview`.

---

### Task 10: Canvas API client, cache and current user

**Files:**
- Create: `src/lib/canvas/api.ts`, `src/lib/canvas/cache.ts`, `src/lib/canvas/self.ts`
- Test: `tests/unit/canvas/api.test.ts`, `tests/unit/canvas/cache.test.ts`, `tests/unit/canvas/self.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // api.ts. All requests: same origin, credentials 'same-origin', header Accept: application/json.
  export class CanvasApiError extends Error { constructor(public status: number, message: string) }
  export function parseLinkNext(link: string | null): string | null;
  export function canvasFetch<T>(path: string): Promise<{ data: T; next: string | null }>;
  export function canvasGetAll<T>(path: string, maxPages?: number /* default 10 */): Promise<T[]>;
  // cache.ts. Local storage key: `apiCache:${origin}|${userId}|${name}`, value { at: number; data: unknown }.
  export function cached<T>(name: string, ttlMs: number, load: () => Promise<T>, now?: () => number): Promise<T>;
  export function pruneCache(now?: number): Promise<void>;   // deletes entries older than 24h
  // self.ts
  export function getSelfId(): Promise<string>;     // GET /api/v1/users/self → id; memoized in sessionStorage 'oc:self' as JSON { origin, id }, reused only when origin matches
  export function clearSelfIfLoginPage(url: URL): void;  // removes 'oc:self' when path starts with /login
  ```
  Behavior:
  - Strip a leading `while(1);` before `JSON.parse`.
  - Rate limiting: if the `X-Rate-Limit-Remaining` header is under 50, the *next* request waits 1000 ms first. A 403 whose body contains `Rate Limit Exceeded` is retried after 2000 ms, up to 3 attempts, then throws `CanvasApiError(403)`. Any other non-2xx throws immediately.
  - `cached` uses `location.origin` and `getSelfId()` for the key, so different users and schools never share entries.

- [ ] **Step 1: Write failing tests** (stub `fetch` with `vi.fn`; `vi.useFakeTimers` for delays):
  ```ts
  test('parseLinkNext', () => expect(parseLinkNext('<https://x/api/v1/a?page=2>; rel="next", <https://x/api/v1/a?page=9>; rel="last"')).toBe('https://x/api/v1/a?page=2'));
  test('strips while(1);', async () => { stubFetch([{ body: 'while(1);[1]' }]); expect((await canvasFetch('/api/v1/a')).data).toEqual([1]); });
  test('follows pagination up to maxPages', async () => { /* 3 pages linked; maxPages 2 → 2 fetches, concatenated data */ });
  test('retries rate-limit 403 then gives up', async () => { /* 4 × 403 'Rate Limit Exceeded' → rejects CanvasApiError status 403 after exactly 3 fetches */ });
  test('slows down when remaining is low', async () => { /* first response header X-Rate-Limit-Remaining: 10; second call doesn't fetch until 1000ms advanced */ });
  test('cache is per user and origin', async () => {
    sessionStorage.setItem('oc:self', JSON.stringify({ origin: location.origin, id: '1' }));
    await cached('cards', 60_000, async () => 'user1-data');
    sessionStorage.setItem('oc:self', JSON.stringify({ origin: location.origin, id: '2' }));
    expect(await cached('cards', 60_000, async () => 'user2-data')).toBe('user2-data');
  });
  test('cache respects ttl', async () => { /* now=0 load A; now=59_999 returns A; now=60_001 reloads B */ });
  test('login page clears self', () => { sessionStorage.setItem('oc:self', '{}'); clearSelfIfLoginPage(new URL('https://x/login/canvas')); expect(sessionStorage.getItem('oc:self')).toBeNull(); });
  ```
- [ ] **Step 2: Run** `pnpm test tests/unit/canvas`. Expected: new tests FAIL.
- [ ] **Step 3: Implement** the three modules. Call `clearSelfIfLoginPage` and `pruneCache` from the content entry at startup.
- [ ] **Step 4: Run**. Expected: PASS.
- [ ] **Step 5: Commit** `feat: Canvas API client with pagination, rate limits and per-user cache`.

---

### Task 11: Canvas endpoints for cards, scores and upcoming work

**Files:**
- Create: `src/lib/canvas/types.ts`, `src/lib/canvas/endpoints.ts`, `tests/fixtures/canvas/dashboard_cards.json`, `tests/fixtures/canvas/courses_total_scores.json`, `tests/fixtures/canvas/planner_items.json`
- Test: `tests/unit/canvas/endpoints.test.ts`

**Interfaces:**
- Consumes: `canvasGetAll`, `cached` (Task 10).
- Produces:
  ```ts
  export interface DashboardCard { courseId: string; shortName: string; courseCode: string; href: string; image: string | null }
  export interface CourseScore { courseId: string; score: number | null; grade: string | null }
  export interface UpcomingItem { courseId: string | null; title: string; dueAt: string | null; url: string; done: boolean; missing: boolean }
  export function getDashboardCards(): Promise<DashboardCard[]>;   // GET /api/v1/dashboard/dashboard_cards, ttl 10 min
  export function getCourseScores(): Promise<Map<string, CourseScore>>; // GET /api/v1/courses?enrollment_state=active&include[]=total_scores&per_page=100, ttl 5 min
  export function getUpcomingItems(from: Date): Promise<UpcomingItem[]>; // GET /api/v1/planner/items?start_date=<ISO>&per_page=100, ttl 5 min, cache name includes the from-date day
  ```
  Mapping rules:
  - Scores come from the student enrollment's `computed_current_score` / `computed_current_grade`. If the course has `hide_final_grades: true` or there's no student enrollment, both are `null`.
  - `done` = `planner_override.marked_complete || submissions.submitted || submissions.graded`.
  - `missing` = `submissions.missing === true`.
  - `dueAt` = `plannable_date`.
  - The fixtures are hand-written from Canvas's public API docs. The builder includes: one hidden-totals course, one letter-only course (score `null`, grade `"P"`), one course with no enrollment grades, a submitted item, a missing item, and an announcement-type item (treated as `done: true` so it never shows as work).

- [ ] **Step 1: Write failing tests** asserting the mapped output of each fixture, including:
  ```ts
  expect(scores.get(HIDDEN_ID)).toEqual({ courseId: HIDDEN_ID, score: null, grade: null });
  expect(scores.get(LETTER_ID)).toEqual({ courseId: LETTER_ID, score: null, grade: 'P' });
  expect(items.find(i => i.title === 'Submitted essay')?.done).toBe(true);
  expect(items.find(i => i.title === 'Missing lab')?.missing).toBe(true);
  expect(items.find(i => i.title === 'Welcome announcement')?.done).toBe(true);
  ```
- [ ] **Step 2: Run** `pnpm test tests/unit/canvas/endpoints.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `types.ts` and `endpoints.ts`.
- [ ] **Step 4: Run**. Expected: PASS.
- [ ] **Step 5: Commit** `feat: Canvas endpoints for dashboard cards, scores and planner items`.

---

### Task 12: Dashboard card appearance

**Blocked on:** author checkpoint (the DOM fixture is cut from `tests/visual/pages/canvas-dashboard.html`).

**Files:**
- Create: `src/content/cards/card-dom.ts`, `src/content/cards/card-look.ts`, `src/content/cards/start-cards.ts`, `src/content/styles/cards.css`, `tests/fixtures/dom/dashboard-cards.html` (2–3 cards plus the container, cut from the captured page)
- Modify: `src/content/styles/index.css`, `src/entrypoints/canvas.content/index.ts` (call `startCards` when `classifyPage` is `dashboard`)
- Test: `tests/unit/content/cards.test.ts`

**Interfaces:**
- Consumes: `CardSettings`, `getCardSettings`, `watchSettings` (Task 8); `ResolvedTheme`; `currentResolved`, `onResolvedChange` (Task 9); `isSafeImageUrl`, `isHexColor` (Task 4).
- Produces:
  ```ts
  export interface CardRef { courseId: string; el: HTMLElement; index: number }
  export function findCards(root: ParentNode): CardRef[];   // from the dashboard card elements; courseId from the card's /courses/<id> link
  export interface CardLook { color: string | null; image: string | null }
  export function computeCardLook(card: CardRef, cs: CardSettings, theme: ResolvedTheme | null): CardLook;
  export function applyCardLook(card: CardRef, look: CardLook, cs: CardSettings): void;
  export function applyDashboardLayout(doc: Document, cs: CardSettings): void; // html classes oc-cards-condensed, oc-dashboard-full
  export function startCards(doc: Document, onCards?: (cards: CardRef[]) => void): () => void; // MutationObserver on the dashboard container; re-applies on settings/theme change
  ```
  Precedence:
  - Color: `perCardColors[courseId]` → (`useThemePalette` && palette[index % len]) → `null` (keep Canvas's color).
  - Image: `perCardImages[courseId]` → (`useThemeImages` && cardImages[index % len]) → `null`.
  - Invalid stored values are ignored.

  `applyCardLook` sets `--oc-card-color` / `--oc-card-image` custom properties on the card and toggles the classes `oc-card-gradient`, `oc-card-no-overlay` and `oc-card-has-image`. All visual rules live in `cards.css` under `html.oc-themed` plus an un-scoped `.oc-card-*` set, so card features work even when theming is off. (Card settings are independent of themes.)

- [ ] **Step 1: Write failing tests** against the DOM fixture:
  ```ts
  test('finds cards with course ids', () => expect(findCards(document).map(c => c.courseId)).toEqual(FIXTURE_IDS));
  test('per-card color beats palette', () => {
    const [c0] = findCards(document);
    const look = computeCardLook(c0, { ...DEFAULT_CARD_SETTINGS, perCardColors: { [c0.courseId]: '#123456' } }, resolveTheme(PRESETS[0]));
    expect(look.color).toBe('#123456');
  });
  test('palette wraps by index', () => { /* card index 9 with 6-color palette → palette[3] */ });
  test('unsafe stored image ignored', () => { /* perCardImages value 'javascript:x' → image null */ });
  test('applying twice is idempotent', () => { /* apply same look twice → one set of classes, same style attr */ });
  test('re-render picks up new cards', async () => { /* startCards, then replace the container's children; after a microtask, the new cards have --oc-card-color */ });
  ```
- [ ] **Step 2: Run** `pnpm test tests/unit/content/cards.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the modules and `cards.css`.
- [ ] **Step 4: Run**. Expected: PASS.
- [ ] **Step 5: Commit** `feat: dashboard card colors, images and layout options`.

---

### Task 13: Card grades and upcoming assignments

**Blocked on:** Task 12.

**Files:**
- Create: `src/content/cards/format.ts`, `src/content/cards/card-extras.ts`
- Modify: `src/content/cards/start-cards.ts` (when `showGrades || showAssignments`, fetch data once per page load via Task 11 and mount extras)
- Test: `tests/unit/content/format.test.ts`, `tests/unit/content/card-extras.test.ts`

**Interfaces:**
- Consumes: `CardRef` (Task 12); `CourseScore`, `UpcomingItem`, `getCourseScores`, `getUpcomingItems` (Task 11); `CardSettings`.
- Produces:
  ```ts
  export function formatScore(s: CourseScore | undefined): string | null; // 93.5 → '93.5%', 90 → '90%', grade-only → grade, else null
  export function formatDue(dueAt: string, now: Date): { text: string; overdue: boolean };
  export function pickItems(items: UpcomingItem[], courseId: string, cs: CardSettings, now: Date): UpcomingItem[];
  export function mountCardExtras(card: CardRef, score: CourseScore | undefined, items: UpcomingItem[], cs: CardSettings, now: Date): void;
  ```
  `formatDue` text (local time, `h:mm AM/PM`):
  - under 1 h: `due in 45 min`
  - same day: `due today 11:59 PM`
  - next day: `due tomorrow 9:00 AM`
  - within 7 days: `due Fri 11:59 PM`
  - later: `due Dec 14`
  - past: `overdue · Dec 2`, with `overdue: true`

  `pickItems` keeps items for the course that aren't `done` and have a `dueAt`. Past-due items are kept only if `cs.showPastDue`. Sorted by `dueAt` ascending, capped at `cs.assignmentCount`.

  `mountCardExtras` renders into a single shadow-root host `<oc-card-extras>` per card (created once, updated afterwards). The grade badge is omitted when `formatScore` is null, and gets the class `hover-only` when `gradesOnHover`. Each item is a link to its `url`. It's plain DOM with styles inside the shadow root. No React here, to keep the content script light.
  Data is fetched with `getUpcomingItems(from)` where `from` = now − 14 days if `showPastDue`, else now.

- [ ] **Step 1: Write failing tests**:
  ```ts
  const now = new Date(2026, 11, 3, 10, 0); // Thu Dec 3 2026 10:00
  test.each([
    [new Date(2026, 11, 3, 10, 45), 'due in 45 min', false],
    [new Date(2026, 11, 3, 23, 59), 'due today 11:59 PM', false],
    [new Date(2026, 11, 4, 9, 0), 'due tomorrow 9:00 AM', false],
    [new Date(2026, 11, 8, 23, 59), 'due Tue 11:59 PM', false],
    [new Date(2026, 11, 14, 12, 0), 'due Dec 14', false],
    [new Date(2026, 11, 2, 23, 59), 'overdue · Dec 2', true],
  ])('formatDue %s', (d, text, overdue) => expect(formatDue(d.toISOString(), now)).toEqual({ text, overdue }));
  test.each([
    [{ courseId: '1', score: 93.5, grade: 'A' }, '93.5%'], [{ courseId: '1', score: 90, grade: null }, '90%'],
    [{ courseId: '1', score: null, grade: 'P' }, 'P'], [{ courseId: '1', score: null, grade: null }, null], [undefined, null],
  ])('formatScore', (s, out) => expect(formatScore(s as any)).toBe(out));
  test('pickItems filters, sorts, caps', () => { /* mixed items → only course 1, not done, future, sorted, length = assignmentCount */ });
  test('mount twice → one host, updated content', () => {
    mountCardExtras(card, { courseId: card.courseId, score: 80, grade: null }, [], cs, now);
    mountCardExtras(card, { courseId: card.courseId, score: 81, grade: null }, [], cs, now);
    expect(card.el.querySelectorAll('oc-card-extras')).toHaveLength(1);
    expect(card.el.querySelector('oc-card-extras')!.shadowRoot!.textContent).toContain('81%');
  });
  test('no badge when score hidden', () => { /* score null/null → shadowRoot has no .grade element; text never contains 'null' or 'NaN' */ });
  ```
- [ ] **Step 2: Run** `pnpm test tests/unit/content`. Expected: new tests FAIL.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run**. Expected: PASS.
- [ ] **Step 5: Commit** `feat: grades and upcoming assignments on dashboard cards`.

---

### Task 14: Visual check harness + base, global nav and dashboard styles

**Blocked on:** author checkpoint.

**Files:**
- Create: `tests/visual/playwright.config.ts`, `tests/visual/themes.spec.ts`, `tests/visual/contrast.ts`, `tests/visual/coverage.ts`, `src/content/styles/global-nav.css`, `src/content/styles/dashboard.css`
- Modify: `src/content/styles/base.css`, `src/content/styles/index.css`, `package.json` (`"test:visual": "pnpm build && playwright test -c tests/visual"`)

**Interfaces:**
- Consumes: built `content-scripts/canvas.css`; `PRESETS`, `resolveTheme` (Tasks 5, 7); `PageType`.
- Produces:
  ```ts
  // coverage.ts: selectors whose background must come from the theme (one of bg0/bg1/bg2) on each page type
  export const COVERAGE: Partial<Record<PageType | 'dashboard-tray', string[]>>;
  // contrast.ts: runs inside the page via page.evaluate
  export function findLowContrastText(minRatio: number): { selector: string; ratio: number; text: string }[];
  ```
  `themes.spec.ts` does the following for every `tests/visual/pages/canvas-*.html` and every preset:
  1. Opens the file, injects the built `canvas.css` and `<style id="oc-vars">`, and adds the classes `oc-themed` (and `oc-dark`).
  2. Saves a screenshot to `tests/visual/output/<page>-<preset>.png`.
  3. Asserts `findLowContrastText(3)` is empty. It considers visible text elements, resolves the background by walking ancestors to the first non-transparent background, and skips text over background images.
  4. Asserts every `COVERAGE[type]` selector that exists on the page has a computed background color equal to one of the theme's `bg0`/`bg1`/`bg2`.

  Pages without a snapshot are skipped with the message `no snapshot for <type>: author capture needed`. Every test in this task and in Tasks 15–17 runs with `pnpm test:visual --grep <type>`.

- [ ] **Step 1: Install the browser:** `pnpm exec playwright install chromium`.
- [ ] **Step 2: Write the harness** and the `COVERAGE` entries for `dashboard` and `dashboard-tray`: main content area, right sidebar (to-do), global nav, nav tray, dashboard header. Read the selectors from the captured pages.
- [ ] **Step 3: Run** `pnpm test:visual --grep dashboard`. Expected: FAIL (coverage and contrast failures under dark presets).
- [ ] **Step 4: Write** `base.css` (page chrome: body, headers, buttons, inputs, tables, links, borders, menus/popovers), `global-nav.css` (left nav and tray using `--oc-sidebar-bg` / `--oc-sidebar-text`) and `dashboard.css`. Every rule is under `html.oc-themed`.
- [ ] **Step 5: Run** the same. Expected: PASS for all 8 presets. Open 2 screenshots (one light, one dark) and check for anything unreadable or broken that the checks missed.
- [ ] **Step 6: Commit** `feat: base, global nav and dashboard theming with visual checks`.

---

### Task 15: Course, modules, assignments and syllabus styles

**Blocked on:** Task 14.

**Files:**
- Create: `src/content/styles/course.css`, `modules.css`, `assignments.css`, `syllabus.css`
- Modify: `src/content/styles/index.css`, `tests/visual/coverage.ts` (entries for `course-home`, `modules`, `assignments`, `assignment`, `syllabus`)

- [ ] **Step 1: Add the `COVERAGE` entries** for these page types from the captured pages.
- [ ] **Step 2: Run** `pnpm test:visual --grep "course-home|modules|assignments|assignment|syllabus"`. Expected: FAIL.
- [ ] **Step 3: Write** the four stylesheets.
- [ ] **Step 4: Run** the same. Expected: PASS. Then run the full `pnpm test:visual` to confirm the dashboard still passes, and review one light and one dark screenshot per page.
- [ ] **Step 5: Commit** `feat: theme course, modules, assignments and syllabus pages`.

---

### Task 16: Grades, calendar and inbox styles

**Blocked on:** Task 14. Same steps as Task 15, for page types `grades`, `calendar` and `inbox`, with files `grades.css`, `calendar.css` and `inbox.css`. Calendar events keep their course colors. Only the grid, headers and backgrounds take theme colors. Commit `feat: theme grades, calendar and inbox`.

---

### Task 17: Discussions, announcements, files and user-written content

**Blocked on:** Task 14. Same steps as Task 15, for page types `discussions`, `announcements` and `files`, with files `discussions.css`, `files.css` and `rich-content.css`. Rich content (`.user_content` and similar teacher-written HTML) under `html.oc-dark` must stay readable:
- Inline text colors that fail contrast against the theme background get overridden to `--oc-text-0`.
- Inline background colors on teacher content are kept, and their text is left alone.
- Images are never filtered or inverted.

The contrast check enforces this. Commit `feat: theme discussions, files and user content`.

---

### Task 18: Toolbar popup

**Files:**
- Modify: `src/entrypoints/popup/App.tsx`, `src/entrypoints/popup/main.tsx`, `src/lib/strings.ts`
- Test: `tests/unit/popup/App.test.tsx`

**Interfaces:**
- Consumes: `getSettings`, `updateSettings`, `watchSettings` (Task 8); `listThemes`, `applyTheme` (Task 8); `addSite`, `originPattern` (Task 22, so render the "Use on this site" button only once Task 22 lands; until then the popup omits it).
- Produces: a popup (~320 px wide) with:
  - a theming on/off switch;
  - a grid of theme swatches (all themes, the current one marked) where clicking applies it;
  - a dark-mode selector (Always / Never / Match device / Schedule);
  - an "All settings" button that calls `chrome.sidePanel.open({ windowId })` and closes the popup.

- [ ] **Step 1: Write failing tests** (React Testing Library + fakeBrowser):
  ```ts
  test('clicking a swatch applies that theme', async () => { render(<App />); await user.click(await screen.findByRole('button', { name: /Meadow/ }));
    expect(await getSettings()).toMatchObject({ lightThemeId: 'preset:meadow', themingEnabled: true }); });
  test('switch turns theming off', async () => { /* toggle → themingEnabled false */ });
  test('dark mode selector writes darkMode', async () => { /* choose Always → darkMode 'always' */ });
  ```
- [ ] **Step 2: Run** `pnpm test tests/unit/popup`. Expected: FAIL.
- [ ] **Step 3: Implement** with Tailwind.
- [ ] **Step 4: Run**. Expected: PASS. Then `pnpm build`.
- [ ] **Step 5: Commit** `feat: toolbar popup quick actions`.

---

### Task 19: Side panel shell and theme library

**Files:**
- Modify: `src/entrypoints/sidepanel/App.tsx`
- Create: `src/entrypoints/sidepanel/sections/Themes.tsx`, `About.tsx`
- Test: `tests/unit/sidepanel/Themes.test.tsx`

**Interfaces:**
- Consumes: Tasks 6 and 8 (`listThemes`, `applyTheme`, `deleteTheme`, `duplicateTheme`, `saveTheme`, `exportThemeJson`, `exportThemeCode`, `importTheme`).
- Produces:
  - Side panel navigation: Themes, Dark mode, Cards, Sites, About. The last three are placeholder components until Tasks 21–22.
  - The Themes section lists all themes with Apply, Duplicate, Edit (user themes only; opens `ThemeEditor` from Task 20), Delete (user themes only, with a confirm), Export file (downloads `<name>.json`) and Copy code.
  - "Import" accepts a file picker or pasted text. Errors are shown with the `strings.ts` message for each `ImportResult.error`, and nothing is saved on error.
  - The About section shows the version, the MIT license, a link to the repo, and the privacy statement "open-canvas never sends your data anywhere."

- [ ] **Step 1: Write failing tests**:
  ```ts
  test('import bad text shows error and saves nothing', async () => { /* paste 'oc1:!!!' → alert text from strings.importErrors.unreadable; listThemes length unchanged */ });
  test('import valid code adds and lists theme', async () => { /* paste exportThemeCode(PRESETS[5]) → new 'Graphite (2)' item */ });
  test('presets have no Delete button', async () => { /* within Paper row: queryByRole('button',{name:/delete/i}) null */ });
  test('delete asks to confirm', async () => { /* user theme Delete → confirm dialog → confirm → gone */ });
  ```
- [ ] **Step 2: Run** `pnpm test tests/unit/sidepanel`. Expected: FAIL.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run**. Expected: PASS.
- [ ] **Step 5: Commit** `feat: side panel theme library with import/export`.

---

### Task 20: Theme editor with live preview

**Files:**
- Create: `src/entrypoints/sidepanel/sections/ThemeEditor.tsx`, `src/lib/preview.ts`
- Test: `tests/unit/sidepanel/ThemeEditor.test.tsx`

**Interfaces:**
- Consumes: `Theme`, `validateTheme`, `FONTS` (Task 4); `resolveTheme` (Task 7); `saveTheme` (Task 8); `OcMessage`.
- Produces:
  ```ts
  // preview.ts
  export function sendPreview(theme: Theme): Promise<void>;  // to the active tab: { type: 'oc/preview', ...resolveTheme(theme) fields }
  export function endPreview(): Promise<void>;               // { type: 'oc/preview-end' }
  ```
  The editor edits a draft `Theme` with fields for:
  - the 10 color pickers;
  - the light/dark toggle;
  - sidebar style (solid / gradient with 2 colors / image URL);
  - font (from `FONTS`, or none);
  - the card palette (add, remove, reorder colors);
  - card image URLs (add, remove).

  Each valid change sends a preview (debounced 150 ms). Invalid fields show inline errors and send no preview. "Save" stores the theme and ends the preview. "Cancel", closing the panel, or navigating away ends the preview. "New theme" starts from a copy of the current active theme.

- [ ] **Step 1: Write failing tests**:
  ```ts
  test('valid edit sends one debounced preview', async () => { /* change bg0 3× quickly → 1 tabs.sendMessage with oc/preview whose varsCss contains new color */ });
  test('invalid url shows error, no preview', async () => { /* type 'javascript:x' → error text; no sendMessage */ });
  test('save persists and ends preview', async () => { /* Save → getTheme(id) equals draft; last message oc/preview-end */ });
  test('cancel ends preview without saving', async () => { /* Cancel → oc/preview-end; theme unchanged */ });
  ```
- [ ] **Step 2: Run** `pnpm test tests/unit/sidepanel/ThemeEditor.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run**. Expected: PASS.
- [ ] **Step 5: Commit** `feat: theme editor with live preview`.

---

### Task 21: Side panel dark mode and cards sections

**Files:**
- Create: `src/entrypoints/sidepanel/sections/DarkMode.tsx`, `Cards.tsx`
- Test: `tests/unit/sidepanel/DarkMode.test.tsx`, `tests/unit/sidepanel/Cards.test.tsx`

**Interfaces:**
- Consumes: `getSettings`, `updateSettings`, `getCardSettings`, `updateCardSettings`, `SettingsTooLargeError`, `listThemes` (Task 8); `getDashboardCards` isn't callable from the side panel (the data layer runs in the content script). Per-card rows therefore list the course ids/names that the content script stores in local `knownCourses` (`{ [origin]: { id: string; name: string }[] }`), written by `startCards` on each dashboard load. Add that write to `start-cards.ts` in this task.
- Produces:
  - **Dark mode section:** choose the light theme and the dark theme (from all themes), the mode, and the schedule start/end (`HH:MM` inputs).
  - **Cards section:** a toggle for every `CardSettings` boolean, an assignment count from 1 to 10, and a per-course list with a color picker, an image URL field and a reset button. Invalid URLs show an inline error and aren't saved. `SettingsTooLargeError` shows `strings.cards.tooLarge`.

- [ ] **Step 1: Write failing tests**:
  ```ts
  test('schedule inputs save', async () => { /* set 21:30 / 06:15 → darkSchedule matches */ });
  test('per-card color saves for that course', async () => { /* seed knownCourses; pick #abcdef for course 7 → perCardColors['7'] */ });
  test('too-large error shown', async () => { /* updateCardSettings mocked to throw → message visible */ });
  ```
- [ ] **Step 2: Run** `pnpm test tests/unit/sidepanel`. Expected: new tests FAIL.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run**. Expected: PASS.
- [ ] **Step 5: Commit** `feat: side panel dark mode and card settings`.

---

### Task 22: Custom school domains

**Files:**
- Create: `src/lib/sites.ts`, `src/entrypoints/sidepanel/sections/Sites.tsx`
- Modify: `src/entrypoints/background.ts` (call `syncSiteScripts` on startup, on install, on `oc/sites-changed` and on `permissions.onRemoved`), `src/entrypoints/popup/App.tsx` (add the "Use on this site" button)
- Test: `tests/unit/sites.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export function originPattern(url: string): string | null;  // 'https://canvas.school.edu/x' → 'https://canvas.school.edu/*'; non-https or *.instructure.com → null
  export function listCustomSites(): Promise<string[]>;        // granted origins from permissions.getAll() minus manifest host_permissions
  export function addSite(url: string): Promise<boolean>;      // permissions.request (must run in a click handler), then sends oc/sites-changed
  export function removeSite(pattern: string): Promise<void>;  // permissions.remove, then oc/sites-changed
  export function syncSiteScripts(): Promise<void>;            // one registration id 'oc-custom-sites': matches = listCustomSites(), js ['content-scripts/canvas.js'], css ['content-scripts/canvas.css'], runAt 'document_start'; unregister when empty
  ```
  The popup shows "Use on this site" only when the active tab's `originPattern` is non-null and not already granted. After it's granted, it reloads the tab.

- [ ] **Step 1: Write failing tests** (mock `chrome.permissions` and `chrome.scripting` with `vi.fn`):
  ```ts
  test.each([
    ['https://canvas.school.edu/courses/1', 'https://canvas.school.edu/*'],
    ['http://canvas.school.edu/', null], ['https://baylor.instructure.com/', null], ['chrome://extensions', null],
  ])('originPattern(%s)', (u, p) => expect(originPattern(u)).toBe(p));
  test('sync registers granted sites', async () => { /* getAll origins [instructure, school] → registerContentScripts called with matches ['https://canvas.school.edu/*'] */ });
  test('sync unregisters when none', async () => { /* no custom → unregisterContentScripts({ ids: ['oc-custom-sites'] }) */ });
  test('remove revokes and resyncs', async () => { /* removeSite → permissions.remove + message sent */ });
  ```
- [ ] **Step 2: Run** `pnpm test tests/unit/sites.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `sites.ts`, the background wiring, the Sites section (list with Remove buttons, plus help text) and the popup button.
- [ ] **Step 4: Run**. Expected: PASS. Then run `pnpm build` and confirm the manifest still matches the Global Constraints (`pnpm test tests/unit/manifest.test.ts`).
- [ ] **Step 5: Commit** `feat: opt-in support for custom-domain Canvas sites`.

---

### Task 23: Final verification with the author

**Files:**
- Modify: `README.md` (what it does, install from source, privacy statement, how to capture pages for style work, license)

- [ ] **Step 1: Run** `pnpm typecheck && pnpm test && pnpm test:visual`. Expected: all pass.
- [ ] **Step 2: Run** `pnpm build` and `grep -rl "Save page for testing\|<all_urls>" .output/chrome-mv3/`. Expected: no output.
- [ ] **Step 3: Write the README.**
- [ ] **Step 4: ⏸ Author check.** The author loads the production build unpacked and confirms on their Canvas:
  - (a) Turning a theme on shows no white flash on page loads.
  - (b) Swapping themes from the popup updates open tabs instantly.
  - (c) The editor previews live in the tab next to it.
  - (d) Dark mode follows the device setting and a schedule set 1 minute ahead.
  - (e) Card colors, images, grades and assignments appear, and grades-on-hover works.
  - (f) A quiz "take" page is untouched.
  - (g) Exporting a theme code and importing it into a fresh profile works.

  Fix anything reported before finishing.
- [ ] **Step 5: Commit** `docs: README for open-canvas foundation`.
