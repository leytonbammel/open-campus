import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { CARD_EXTRAS_CSS } from '../../src/content/cards/card-extras';
import { GRADE_CALC_CSS } from '../../src/content/grades/grade-panel';
import { createRichContentCore } from '../../src/content/rich-content';
import { TODO_PANEL_CSS } from '../../src/content/todo/todo-panel';
import type { PageType } from '../../src/lib/canvas/detect';
import { fontFamilyCss } from '../../src/lib/themes/fonts';
import { PRESETS } from '../../src/lib/themes/presets';
import type { Theme } from '../../src/lib/themes/schema';
import { resolveTheme } from '../../src/lib/themes/theme-cache';
import { findLowContrastText } from './contrast';
import {
  COVERAGE,
  type CoverageEntry,
  type CoverageSurface,
  type CoverageTarget,
} from './coverage';

const VISUAL_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(VISUAL_DIR, '../..');
const PAGES_DIR = join(VISUAL_DIR, 'pages');
const OUTPUT_DIR = join(VISUAL_DIR, 'output');
const CONTENT_SCRIPTS_DIR = join(REPO_ROOT, '.output/chrome-mv3/content-scripts');
const BASE_CSS_PATH = join(REPO_ROOT, 'src/content/styles/base.css');
const BUILD_SPECIFIC_START = '==== Canvas-build-specific selectors';
const BUILD_SPECIFIC_END = '==== End Canvas-build-specific selectors';

const KNOWN_PAGE_TYPES: readonly (Exclude<PageType, 'other'> | 'dashboard-tray')[] = [
  'dashboard',
  'dashboard-tray',
  'course-home',
  'modules',
  'assignments',
  'assignment',
  'grades',
  'calendar',
  'inbox',
  'discussions',
  'announcements',
  'files',
  'syllabus',
];

function locateBuiltCanvasCss(): string {
  const expectedPath = join(CONTENT_SCRIPTS_DIR, 'canvas.css');
  if (existsSync(expectedPath)) {
    return readFileSync(expectedPath, 'utf8');
  }

  if (existsSync(CONTENT_SCRIPTS_DIR)) {
    const cssFiles = readdirSync(CONTENT_SCRIPTS_DIR).filter((name) => name.endsWith('.css'));
    if (cssFiles.length === 1) {
      return readFileSync(join(CONTENT_SCRIPTS_DIR, cssFiles[0]!), 'utf8');
    }
  }

  throw new Error(
    `Built content-script CSS not found at ${expectedPath}. Run "pnpm build" before running visual tests.`,
  );
}

function discoverPageTypes(): string[] {
  const types = new Set<string>(KNOWN_PAGE_TYPES);
  if (existsSync(PAGES_DIR)) {
    for (const file of readdirSync(PAGES_DIR)) {
      if (file.startsWith('canvas-') && file.endsWith('.html')) {
        types.add(file.slice('canvas-'.length, -'.html'.length));
      }
    }
  }
  return Array.from(types);
}

function hexToRgb(hex: string): string {
  const clean = hex.replace(/^#/, '');
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return `rgb(${r}, ${g}, ${b})`;
}

function normalizeRgb(value: string): string {
  return value.trim().replace(/\s*,\s*/g, ', ').replace(/\s+/g, ' ');
}

function normalizeCoverageEntry(entry: CoverageEntry): CoverageTarget {
  return typeof entry === 'string' ? { selector: entry, surface: 'bg' } : entry;
}

function matchesThemeBackground(
  backgroundColor: string,
  backgroundImage: string,
  surface: CoverageSurface,
  theme: Theme,
): boolean {
  if (surface === 'sidebar') {
    if (theme.sidebarStyle.kind === 'gradient') {
      const expected = `linear-gradient(${hexToRgb(theme.sidebarStyle.from)}, ${hexToRgb(theme.sidebarStyle.to)})`;
      return normalizeRgb(backgroundImage) === expected;
    }
    if (theme.sidebarStyle.kind === 'solid') {
      return normalizeRgb(backgroundColor) === hexToRgb(theme.colors.sidebar);
    }
    return false;
  }

  const allowedBg = new Set([
    hexToRgb(theme.colors.bg0),
    hexToRgb(theme.colors.bg1),
    hexToRgb(theme.colors.bg2),
  ]);
  return allowedBg.has(normalizeRgb(backgroundColor));
}

/** Emotion hash class names listed in base.css's Canvas-build-specific selector block. */
function buildSpecificHashClasses(): string[] {
  const css = readFileSync(BASE_CSS_PATH, 'utf8');
  const start = css.indexOf(BUILD_SPECIFIC_START);
  const end = css.indexOf(BUILD_SPECIFIC_END);
  if (start < 0 || end < start) {
    throw new Error(`Canvas-build-specific selector block not found in ${BASE_CSS_PATH}`);
  }
  const block = css.slice(start, end).replace(/\/\*[\s\S]*?\*\//g, '');
  return Array.from(new Set(Array.from(block.matchAll(/\.(css-[a-z0-9]+-[\w-]+)/g), (m) => m[1]!)));
}

function snapshotFiles(): string[] {
  if (!existsSync(PAGES_DIR)) return [];
  return readdirSync(PAGES_DIR)
    .filter((file) => file.startsWith('canvas-') && file.endsWith('.html'))
    .sort();
}

/**
 * Status colors (InstUI pills, success text, card overdue labels) must reach 4.5:1 on dark
 * presets, where Canvas's own tones were tuned for white.
 */
const DARK_SEMANTIC_SELECTOR =
  '[class*="pill__text"], [data-testid="submission-workflow-tracker-subtitle"]';

/** InstUI Pill fixtures for statuses the snapshots don't show (danger/missing, success). */
async function injectPillFixtures(page: Page): Promise<void> {
  await page.evaluate(() => {
    const style = document.createElement('style');
    style.textContent = `
      .css-ocfx01-pill, .css-ocfx02-pill {
        display: inline-flex; padding: 0 0.5rem; border: 0.0625rem solid; border-radius: 999rem;
        background: rgb(255, 255, 255); font-size: 0.875rem; line-height: 1.375rem;
      }
      .css-ocfx01-pill { color: rgb(224, 6, 31); border-color: rgb(224, 6, 31); }
      .css-ocfx02-pill { color: rgb(2, 118, 52); border-color: rgb(2, 118, 52); }
    `;
    document.head.appendChild(style);
    const cell = document.querySelector('td.status') ?? document.body;
    for (const [wrapper, pill, label] of [
      ['submission-missing-pill', 'css-ocfx01-pill', 'missing'],
      ['oc-fixture-success-pill', 'css-ocfx02-pill', 'complete'],
    ] as const) {
      const outer = document.createElement('span');
      outer.className = wrapper;
      outer.setAttribute('data-oc-fixture', 'pill');
      outer.innerHTML = `<span class="css-agi0q3-view--inlineBlock"><div class="${pill}"><div class="css-ocfx00-pill__text">${label}</div></div></span>`;
      cell.appendChild(outer);
    }
  });
}

/** Themes the loaded page the way theme-runtime does: classes, vars and the built stylesheet. */
async function injectTheme(page: Page, preset: Theme, pageType: string): Promise<void> {
  const resolved = resolveTheme(preset);
  await page.evaluate(
    ({ css, varsCss, isDark, hasFont, isTrayPage }) => {
      const root = document.documentElement;
      root.classList.add('oc-themed');
      root.classList.toggle('oc-dark', isDark);
      // Mirrors theme-runtime: oc-has-font iff the theme picks a font (fontHref !== null).
      root.classList.toggle('oc-has-font', hasFont);

      // In `*-tray` snapshots, clicking the floating capture button outside the tray
      // triggers Canvas's outside-click dismiss handler (`transition--slide-left-exiting`)
      // mid-capture, sliding the tray off-screen. Restore Canvas's own `entered` class
      // in the test harness so the tray renders on-screen as an overlay for inspection
      // without modifying production CSS.
      if (isTrayPage) {
        const exiting = document.querySelectorAll(
          '#nav-tray-portal .transition--slide-left-exiting',
        );
        for (const el of exiting) {
          el.classList.remove(
            'transition--slide-left-exiting',
            'transition--slide-left-transitioning',
          );
          el.classList.add('transition--slide-left-entered');
          el.removeAttribute('aria-hidden');
        }
      }

      const parent = document.head ?? root;

      let varsStyle = document.getElementById('oc-vars');
      if (!varsStyle || varsStyle.tagName.toLowerCase() !== 'style') {
        varsStyle?.remove();
        varsStyle = document.createElement('style');
        varsStyle.id = 'oc-vars';
        parent.appendChild(varsStyle);
      }
      varsStyle.textContent = varsCss;

      const canvasStyle = document.createElement('style');
      canvasStyle.setAttribute('data-oc-visual-css', 'true');
      canvasStyle.textContent = css;
      parent.appendChild(canvasStyle);
    },
    {
      css: BUILT_CANVAS_CSS,
      varsCss: resolved.varsCss,
      isDark: preset.dark,
      hasFont: resolved.fontHref !== null,
      isTrayPage: pageType.endsWith('-tray'),
    },
  );
}

const BUILT_CANVAS_CSS = locateBuiltCanvasCss();
mkdirSync(OUTPUT_DIR, { recursive: true });

test('every Canvas-build-specific hash in base.css matches a snapshot element', async ({ page }) => {
  const files = snapshotFiles();
  test.skip(files.length === 0, 'no snapshots: author capture needed');

  const hashes = buildSpecificHashClasses();
  expect(hashes.length, 'Canvas-build-specific block lists no hash classes').toBeGreaterThan(0);

  await page.route('**/*', (route) =>
    route.request().url().startsWith('file:') ? route.continue() : route.abort(),
  );
  const counts = new Map<string, number>(hashes.map((h) => [h, 0]));
  for (const file of files) {
    await page.goto(pathToFileURL(join(PAGES_DIR, file)).href, { waitUntil: 'domcontentloaded' });
    const found = await page.evaluate(
      (names) => names.map((name) => document.getElementsByClassName(name).length),
      hashes,
    );
    hashes.forEach((h, i) => counts.set(h, counts.get(h)! + found[i]!));
  }

  const stale = hashes.filter((h) => counts.get(h) === 0);
  expect(
    stale,
    'hash classes in base.css match no snapshot element (Canvas re-hashed? refresh the block)',
  ).toEqual([]);
});

for (const presetSlug of ['midnight', 'plum', 'paper'] as const) {
  test(`rich-content fixtures keep readable contrast (>= 4.5) and preserve passing colors (${presetSlug})`, async ({
    page,
  }) => {
    const preset = PRESETS.find((p) => p.id === `preset:${presetSlug}`)!;
    const resolved = resolveTheme(preset);

    await page.setContent(`
      <!doctype html>
      <html class="oc-themed${preset.dark ? ' oc-dark' : ''}">
        <head>
          <style id="oc-vars">${resolved.varsCss}</style>
          <style>${BUILT_CANVAS_CSS}</style>
        </head>
        <body>
          <div class="user_content">
            <span id="yellow-highlight" style="background-color:#ffff00">Highlighted text</span>
            <div id="callout" style="background-color:#fff3cd">
              <p id="callout-p">Callout paragraph text</p>
              <a id="callout-link" href="#x">Callout link text</a>
            </div>
            <table>
              <tbody>
                <tr>
                  <td id="light-td" style="background-color:#ced4d9">Light table cell text</td>
                </tr>
              </tbody>
            </table>
            <span id="transparent-bg-dark" style="color:#000000;background-color:transparent">Google Docs pasted black text</span>
            <span id="passing-coral" style="color:#ff6b6b">Passing coral text</span>
            <font id="legacy-font" color="#000">Legacy font tag text</font>
            <p id="nested-p" style="color:#000000">Dark parent text <span id="nested-p-hl" style="background-color:#ffff00">yellow child</span></p>
            <p id="nested-rce" style="color:#000000">RCE outer <span>nested <span id="nested-rce-hl" style="background-color:#ffff00">rce yellow</span></span></p>
            <font id="nested-font" color="#000">Font parent <span id="nested-font-hl" style="background-color:#ffff00">font yellow</span></font>
            <table>
              <tbody>
                <tr>
                  <td id="nested-td" style="color:#000">Cell parent <span id="nested-td-hl" style="background:#d9ead3">cell green</span></td>
                </tr>
              </tbody>
            </table>
            <span id="mid-orange" style="background-color:#ff9900">Mid orange highlight</span>
            <span id="mid-gray" style="background-color:#999999">Mid gray highlight</span>
            <span id="mid-darkgray" style="background-color:darkgray">Mid darkgray highlight</span>
            <span id="mid-808080" style="background-color:#808080">Mid grey 808080 highlight</span>
            <span id="mid-777" style="background-color:#777777">Mid grey 777 highlight</span>
            <span id="mid-666" style="background-color:#666666;color:#464646">Mid grey 666 highlight</span>
            <a id="mid-808080-link" href="#x" style="background-color:#808080">Mid grey link</a>
            <div id="black-box" style="background-color:#000000">
              <p id="black-box-p">Plain text on black</p>
              <a id="black-box-link" href="#x">Link on black</a>
            </div>
            <img id="rc-img" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" width="10" height="10" alt="sample" />
          </div>
        </body>
      </html>
    `);

    await page.addScriptTag({
      content: `window.__ocRichContent = (${createRichContentCore.toString()})();`,
    });
    await page.evaluate(() => {
      (window as unknown as { __ocRichContent: ReturnType<typeof createRichContentCore> }).__ocRichContent.scanRichContent(
        document,
      );
    });

    const result = await page.evaluate(() => {
      const cs = (id: string) => window.getComputedStyle(document.getElementById(id)!);
      return {
        yellowBg: cs('yellow-highlight').backgroundColor,
        calloutBg: cs('callout').backgroundColor,
        tdBg: cs('light-td').backgroundColor,
        passingCoralColor: cs('passing-coral').color,
        imgFilter: cs('rc-img').filter,
      };
    });

    expect(normalizeRgb(result.yellowBg)).toBe('rgb(255, 255, 0)');
    expect(normalizeRgb(result.calloutBg)).toBe('rgb(255, 243, 205)');
    expect(normalizeRgb(result.tdBg)).toBe('rgb(206, 212, 217)');
    if (presetSlug === 'midnight') {
      expect(normalizeRgb(result.passingCoralColor)).toBe('rgb(255, 107, 107)');
    }
    expect(result.imgFilter).toBe('none');

    const lowContrast = await page.evaluate(findLowContrastText, 4.5);
    expect(lowContrast, `Rich-content fixtures failed 4.5:1 contrast on ${presetSlug}`).toEqual([]);
  });
}

const DASHBOARD_SNAPSHOT = join(PAGES_DIR, 'canvas-dashboard.html');
const GRADES_SNAPSHOT = join(PAGES_DIR, 'canvas-grades.html');

for (const preset of PRESETS) {
  const presetSlug = preset.id.replace(/^preset:/, '');

  test(`dashboard card features keep card titles and overdue labels >= 4.5 (${presetSlug})`, async ({
    page,
  }) => {
    test.skip(!existsSync(DASHBOARD_SNAPSHOT), 'no dashboard snapshot: author capture needed');
    await page.route('**/*', (route) =>
      route.request().url().startsWith('file:') ? route.continue() : route.abort(),
    );
    await page.goto(pathToFileURL(DASHBOARD_SNAPSHOT).href, { waitUntil: 'domcontentloaded' });
    await injectTheme(page, preset, 'dashboard');

    // Mirror card-look.ts with useThemePalette on (one card per palette color, cloning as
    // needed) and card-extras.ts with an overdue assignment in each card's shadow root.
    const cardCount = await page.evaluate(
      ({ palette, extrasCss }) => {
        const cards = Array.from(document.querySelectorAll<HTMLElement>('.ic-DashboardCard'));
        const first = cards[0];
        if (!first) return 0;
        while (cards.length < palette.length) {
          const clone = first.cloneNode(true) as HTMLElement;
          first.parentElement!.appendChild(clone);
          cards.push(clone);
        }
        cards.forEach((card, i) => {
          card.style.setProperty('--oc-card-color', palette[i % palette.length]!);
          card.classList.add('oc-card-colored', 'oc-card-extras-host');
          const host = document.createElement('oc-card-extras');
          const shadow = host.attachShadow({ mode: 'open' });
          shadow.innerHTML = `<style>${extrasCss}</style><div class="extras"><ul class="assignments"><li><a class="assignment-link" href="#x"><span class="assignment-title">Fixture assignment</span><span class="assignment-due overdue">overdue</span></a></li></ul></div>`;
          card.appendChild(host);
        });
        return cards.length;
      },
      { palette: preset.cardPalette, extrasCss: CARD_EXTRAS_CSS },
    );
    expect(cardCount).toBeGreaterThanOrEqual(preset.cardPalette.length);

    await page.screenshot({
      path: join(OUTPUT_DIR, `dashboard-cards-${presetSlug}.png`),
      fullPage: true,
    });

    const titleColors = await page.evaluate(() =>
      Array.from(document.querySelectorAll('.ic-DashboardCard__header-title span'), (el) =>
        window.getComputedStyle(el).color,
      ),
    );
    expect(titleColors.length).toBeGreaterThanOrEqual(preset.cardPalette.length);

    const lowContrast = await page.evaluate(findLowContrastText, {
      minRatio: 4.5,
      only: '.ic-DashboardCard__header-title, oc-card-extras',
    });
    expect(
      lowContrast,
      `Card titles or overdue labels below 4.5 with card features on ${presetSlug}`,
    ).toEqual([]);
  });

  test(`dashboard to-do column sits beside cards and keeps >= 4.5 contrast (${presetSlug})`, async ({
    page,
  }) => {
    test.skip(!existsSync(DASHBOARD_SNAPSHOT), 'no dashboard snapshot: author capture needed');
    await page.route('**/*', (route) =>
      route.request().url().startsWith('file:') ? route.continue() : route.abort(),
    );
    await page.goto(pathToFileURL(DASHBOARD_SNAPSHOT).href, { waitUntil: 'domcontentloaded' });
    await injectTheme(page, preset, 'dashboard');

    await page.evaluate(
      ({ todoCss, extrasCss }) => {
        document.documentElement.classList.add('oc-todo-active', 'oc-todo-column');

        const rightSide = document.getElementById('right-side');
        if (!rightSide) throw new Error('missing #right-side in dashboard snapshot');

        const todoHost = document.createElement('oc-todo-panel');
        const todoShadow = todoHost.attachShadow({ mode: 'open' });
        const todoStyle = document.createElement('style');
        todoStyle.textContent = todoCss;
        const panel = document.createElement('section');
        panel.className = 'panel';
        panel.innerHTML = `
          <div class="header">
            <h2 class="heading">To do</h2>
            <button type="button" class="btn">Refresh</button>
          </div>
          <div class="window-bar">
            <div class="window-row">
              <label class="window-label" for="vis-win">Time window</label>
              <select id="vis-win" class="window-select">
                <option value="day">Day</option>
                <option value="week">Week</option>
                <option value="month">Month</option>
                <option value="semester">Semester</option>
                <option value="custom" selected>Custom</option>
              </select>
            </div>
            <div class="custom-window-row">
              <div class="custom-window-field">
                <label class="custom-window-label" for="vis-past">Past (d)</label>
                <input id="vis-past" type="number" class="window-num-input" value="7" />
              </div>
              <div class="custom-window-field">
                <label class="custom-window-label" for="vis-next">Next (d)</label>
                <input id="vis-next" type="number" class="window-num-input" value="14" />
              </div>
            </div>
          </div>
          <div class="progress-block" role="region" aria-label="Course progress">
            <div class="progress-header">
              <div class="progress-title">Course progress</div>
            </div>
            <ul class="progress-list">
              <li class="progress-row">
                <div class="progress-row-head">
                  <span class="progress-course">CS 101</span>
                  <span class="progress-stat">3/4 · 75%</span>
                </div>
                <div class="progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="75">
                  <div class="progress-fill" style="width: 75%"></div>
                </div>
              </li>
            </ul>
          </div>
          <div class="tablist" role="tablist" aria-label="Sidebar views">
            <button type="button" class="tab" role="tab" aria-selected="true">To-do</button>
            <button type="button" class="tab" role="tab" aria-selected="false">Announcements</button>
            <button type="button" class="tab" role="tab" aria-selected="false">Completed</button>
          </div>
          <div class="write-error" role="alert">Couldn't mark that done in Canvas. Try again.</div>
          <div class="section">
            <h3 class="section-heading missing">Missing (1)</h3>
            <ul class="list">
              <li class="row">
                <input type="checkbox" class="checkbox" aria-label="Lab Report" />
                <div class="row-body">
                  <div class="row-meta-top">
                    <span class="course">BIO 101</span>
                    <span class="unread-badge">New</span>
                  </div>
                  <a class="title" href="#m1">Lab Report</a>
                  <span class="due missing">missing · Dec 2</span>
                </div>
              </li>
            </ul>
          </div>
          <div class="section">
            <h3 class="section-heading">Upcoming (2)</h3>
            <ul class="list">
              <li class="row">
                <input type="checkbox" class="checkbox" aria-label="Problem Set 4" />
                <div class="row-body">
                  <div class="row-meta-top">
                    <span class="course">CS 101</span>
                    <span class="score-badge">19/20 · 95%</span>
                  </div>
                  <a class="title" href="#u1">Problem Set 4</a>
                  <p class="snippet">Review chapters 4 and 5 before submitting.</p>
                  <span class="due">due tomorrow 11:59 PM</span>
                </div>
              </li>
              <li class="row checked">
                <input type="checkbox" class="checkbox" checked aria-label="Quiz 3" />
                <div class="row-body">
                  <span class="course">MATH 202</span>
                  <a class="title" href="#u2">Quiz 3</a>
                  <span class="due">due Fri 5:00 PM</span>
                </div>
              </li>
            </ul>
            <button type="button" class="btn show-more">Show 2 more</button>
          </div>
        `;
        todoShadow.append(todoStyle, panel);
        rightSide.prepend(todoHost);

        const firstCard = document.querySelector<HTMLElement>('.ic-DashboardCard');
        if (firstCard) {
          firstCard.classList.add('oc-card-extras-host');
          const cardHost = document.createElement('oc-card-extras');
          const cardShadow = cardHost.attachShadow({ mode: 'open' });
          cardShadow.innerHTML = `<style>${extrasCss}</style><div class="extras"><div class="counts"><span>3 upcoming</span><span aria-hidden="true">·</span><span class="counts-missing">1 missing</span></div><ul class="assignments"><li><a class="assignment-link" href="#x"><span class="assignment-title">Lab Report</span><span class="assignment-due overdue">missing · Dec 2</span></a></li></ul></div>`;
          firstCard.appendChild(cardHost);
        }
      },
      { todoCss: TODO_PANEL_CSS, extrasCss: CARD_EXTRAS_CSS },
    );

    const boxes = await page.evaluate(() => {
      const content = document.getElementById('content-wrapper')?.getBoundingClientRect();
      const right = document.getElementById('right-side-wrapper')?.getBoundingClientRect();
      return {
        content: content
          ? { x: content.x, y: content.y, width: content.width, height: content.height }
          : null,
        right: right
          ? { x: right.x, y: right.y, width: right.width, height: right.height }
          : null,
      };
    });

    expect(boxes.content).not.toBeNull();
    expect(boxes.right).not.toBeNull();
    expect(boxes.right!.width).toBeGreaterThanOrEqual(260);
    expect(boxes.right!.width).toBeLessThanOrEqual(320);
    expect(boxes.right!.height).toBeGreaterThan(0);
    expect(boxes.right!.x).toBeGreaterThanOrEqual(boxes.content!.x + boxes.content!.width - 4);

    await page.screenshot({
      path: join(OUTPUT_DIR, `dashboard-todo-${presetSlug}.png`),
      fullPage: true,
    });

    const lowContrast = await page.evaluate(findLowContrastText, {
      minRatio: 4.5,
      only: 'oc-todo-panel, oc-card-extras',
    });
    expect(
      lowContrast,
      `To-do panel or card counts below 4.5 contrast on ${presetSlug}`,
    ).toEqual([]);
  });

  test(`grades calculator keeps >= 4.5 contrast (${presetSlug})`, async ({ page }) => {
    test.skip(!existsSync(GRADES_SNAPSHOT), 'no grades snapshot: author capture needed');
    await page.route('**/*', (route) =>
      route.request().url().startsWith('file:') ? route.continue() : route.abort(),
    );
    await page.goto(pathToFileURL(GRADES_SNAPSHOT).href, { waitUntil: 'domcontentloaded' });
    await injectTheme(page, preset, 'grades');

    await page.evaluate(
      ({ calcCss }) => {
        const rightContent = document.getElementById('student-grades-right-content');
        if (!rightContent) throw new Error('missing #student-grades-right-content in grades snapshot');
        const host = document.createElement('oc-grade-calculator');
        const shadow = host.attachShadow({ mode: 'open' });
        const style = document.createElement('style');
        style.textContent = calcCss;
        const panel = document.createElement('section');
        panel.className = 'panel';
        panel.innerHTML = `
          <div class="header">
            <h2 class="heading">Grade calculator</h2>
            <button type="button" class="btn">Refresh</button>
          </div>
          <p class="notice">Total grades are hidden by the instructor; estimates use visible assignment scores.</p>
          <div class="current-row">
            <span class="current-label">Current</span>
            <span class="current-value">91.5% (A-)</span>
          </div>
          <div class="target-row">
            <label class="target-label" for="t-in">Target grade (%)</label>
            <input id="t-in" type="number" class="target-input" value="90" />
          </div>
          <div class="presets">
            <button type="button" class="preset-btn" aria-pressed="false">A 93%</button>
            <button type="button" class="preset-btn" aria-pressed="true">A- 90%</button>
            <button type="button" class="preset-btn" aria-pressed="false">B+ 87%</button>
          </div>
          <div class="result-box">
            <p class="result-primary">86.4% average needed on remaining work</p>
            <p class="result-sub">Min at 0%: 62% · Max at 100%: 95.2%</p>
          </div>
          <div class="result-box">
            <p class="result-primary secured">Target already secured even with 0% on remaining work</p>
            <p class="result-primary warning">104.2% average needed (requires extra credit)</p>
          </div>
          <div class="section">
            <div class="section-head"><h3 class="section-heading">Category weights</h3></div>
            <ul class="groups-list">
              <li class="group-row">
                <span class="group-name">Exams (60%)</span>
                <span class="group-meta">88% · 1 left</span>
              </li>
            </ul>
          </div>
          <div class="section">
            <div class="section-head">
              <h3 class="section-heading">Upcoming &amp; ungraded (2)</h3>
              <button type="button" class="btn">Clear pinned</button>
            </div>
            <ul class="items-list">
              <li class="item-row">
                <a class="item-title" href="#hw2">Homework 5</a>
                <span class="item-meta">Homework · due Fri 11:59 PM</span>
                <div class="item-calc-row">
                  <span class="needed-text pinned">Pinned: 45/50 (90%)</span>
                  <div class="pin-controls">
                    <input type="number" class="pin-input" value="45" aria-label="Hypothetical score for Homework 5" />
                    <span class="pin-denom">/50</span>
                    <button type="button" class="btn">Clear</button>
                  </div>
                </div>
              </li>
              <li class="item-row">
                <a class="item-title" href="#final">Final Exam</a>
                <span class="item-meta">Exams · due Dec 15</span>
                <div class="item-calc-row">
                  <span class="needed-text">Need 86.4/100 (86.4%)</span>
                  <div class="pin-controls">
                    <input type="number" class="pin-input" placeholder="Pin" aria-label="Hypothetical score for Final Exam" />
                    <span class="pin-denom">/100</span>
                  </div>
                </div>
              </li>
            </ul>
          </div>
        `;
        shadow.append(style, panel);
        const finalGrade = rightContent.querySelector(':scope > .final_grade');
        if (finalGrade) finalGrade.insertAdjacentElement('afterend', host);
        else rightContent.prepend(host);
      },
      { calcCss: GRADE_CALC_CSS },
    );

    const box = await page.evaluate(() => {
      const rect = document.querySelector('oc-grade-calculator')?.getBoundingClientRect();
      return rect ? { width: rect.width, height: rect.height } : null;
    });
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThanOrEqual(200);
    expect(box!.height).toBeGreaterThan(0);

    await page.screenshot({
      path: join(OUTPUT_DIR, `grades-calc-${presetSlug}.png`),
      fullPage: true,
    });

    const lowContrast = await page.evaluate(findLowContrastText, {
      minRatio: 4.5,
      only: 'oc-grade-calculator',
    });
    expect(
      lowContrast,
      `Grade calculator below 4.5 contrast on ${presetSlug}`,
    ).toEqual([]);
  });
}

test('contrast checker flags low-contrast form control values and placeholders', async ({
  page,
}) => {
  await page.setContent(`
    <!doctype html>
    <html>
      <body style="background-color: #1f2937;">
        <input id="low-val" type="text" value="Invisible value" style="background-color: transparent; color: #273540;" />
        <input id="low-ph" type="text" placeholder="Invisible placeholder" style="background-color: transparent; color: #f8fafc;" />
        <style>#low-ph::placeholder { color: #273540; opacity: 1; }</style>
        <select id="low-sel" style="background-color: #1f2937; color: #273540;"><option selected>Invisible option</option></select>
      </body>
    </html>
  `);

  const lowContrast = await page.evaluate(findLowContrastText, 3);
  const selectors = lowContrast.map((e) => e.selector);
  expect(selectors).toContain('input#low-val');
  expect(selectors).toContain('input#low-ph');
  expect(selectors).toContain('select#low-sel');
});

for (const pageType of discoverPageTypes()) {
  const snapshotPath = join(PAGES_DIR, `canvas-${pageType}.html`);

  test.describe(pageType, () => {
    if (!existsSync(snapshotPath)) {
      test(`${pageType} (missing snapshot)`, () => {
        test.skip(true, `no snapshot for ${pageType}: author capture needed`);
      });
      return;
    }

    const coverageTargets = (COVERAGE[pageType as keyof typeof COVERAGE] ?? []).map(
      normalizeCoverageEntry,
    );

    for (const preset of PRESETS) {
      const presetSlug = preset.id.replace(/^preset:/, '');

      test(`${pageType} — ${presetSlug}`, async ({ page }) => {
        await page.route('**/*', (route) => {
          const url = route.request().url();
          if (url.startsWith('file:')) {
            return route.continue();
          }
          return route.abort();
        });

        await page.goto(pathToFileURL(snapshotPath).href, { waitUntil: 'domcontentloaded' });

        // Canvas's own font stacks, recorded before theming, for the no-font check below.
        await page.evaluate(() => {
          const fonts = new Map<Element, string>();
          for (const el of document.querySelectorAll('*')) {
            fonts.set(el, window.getComputedStyle(el).fontFamily);
          }
          (window as unknown as { __ocFontsBefore: Map<Element, string> }).__ocFontsBefore = fonts;
        });

        const resolved = resolveTheme(preset);
        await injectTheme(page, preset, pageType);

        await page.addScriptTag({
          content: `window.__ocRichContent = (${createRichContentCore.toString()})();`,
        });
        await page.evaluate(() => {
          (window as unknown as { __ocRichContent: ReturnType<typeof createRichContentCore> }).__ocRichContent.scanRichContent(
            document,
          );
        });

        await page.evaluate(
          () =>
            new Promise<void>((r) =>
              requestAnimationFrame(() => {
                for (const anim of document.getAnimations()) {
                  anim.finish();
                }
                requestAnimationFrame(() => r());
              }),
            ),
        );

        if (pageType === 'grades') {
          await injectPillFixtures(page);
        }

        const screenshotPath = join(OUTPUT_DIR, `${pageType}-${presetSlug}.png`);
        await page.screenshot({ path: screenshotPath, fullPage: true });

        if (resolved.fontHref === null) {
          const fontCheck = await page.evaluate(() => {
            const before = (window as unknown as { __ocFontsBefore: Map<Element, string> })
              .__ocFontsBefore;
            const describe = (el: Element) =>
              `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}.${String(el.className).split(' ')[0]}`;
            const changed: { element: string; before: string; after: string }[] = [];
            for (const [el, ff] of before) {
              const after = window.getComputedStyle(el).fontFamily;
              if (after !== ff) changed.push({ element: describe(el), before: ff, after });
            }
            const instuiInputs = Array.from(
              document.querySelectorAll('input[class*="textInput"]'),
              (el) => ({
                element: describe(el),
                before: before.get(el) ?? '',
                after: window.getComputedStyle(el).fontFamily,
              }),
            );
            return { changed: changed.slice(0, 10), changedCount: changed.length, instuiInputs };
          });

          for (const input of fontCheck.instuiInputs) {
            expect(
              input.after,
              `InstUI text input ${input.element} fell back to a serif default on ${presetSlug}`,
            ).not.toMatch(/^("?Times New Roman"?|Times|serif)\b/);
            expect(
              input.after,
              `InstUI text input ${input.element} must keep Canvas's font on ${presetSlug}`,
            ).toBe(input.before);
          }
          expect(
            fontCheck.changed,
            `No-font preset ${presetSlug} changed font-family on ${fontCheck.changedCount} element(s)`,
          ).toEqual([]);
        }

        if (preset.font) {
          // With a theme font, InstUI text inputs and Canvas headings (e.g. dashboard card titles,
          // whose family Canvas sets directly) must take it.
          const expectedFamily = fontFamilyCss(preset.font);
          const fontTargets = await page.evaluate(() =>
            Array.from(
              document.querySelectorAll('input[class*="textInput"], h1, h2, h3, h4, h5, h6'),
              (el) => ({
                element: `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]}`,
                fontFamily: window.getComputedStyle(el).fontFamily,
              }),
            ),
          );
          // Chromium serialises single-word family names unquoted (`Inter`), so compare unquoted.
          const unquote = (family: string) => family.replace(/"/g, '');
          for (const target of fontTargets) {
            expect(
              unquote(target.fontFamily),
              `${target.element} must use the theme font on ${presetSlug}`,
            ).toBe(unquote(expectedFamily));
          }
        }

        const lowContrast = await page.evaluate(findLowContrastText, 3);
        expect(
          lowContrast,
          `Low contrast text found on ${pageType} (${presetSlug})`,
        ).toEqual([]);

        if (pageType === 'calendar') {
          // Month-grid overlay cells must not keep Canvas's light grey vertical borders.
          const borderColors = await page.evaluate(() =>
            Array.from(
              document.querySelectorAll('#calendar-app .fc-content-skeleton td, #calendar-app .fc-day-top'),
              (el) => {
                const cs = window.getComputedStyle(el);
                return [cs.borderLeftColor, cs.borderRightColor];
              },
            ).flat(),
          );
          expect(borderColors.length, 'calendar month grid cells in snapshot').toBeGreaterThan(0);
          const expectedBorder = hexToRgb(preset.colors.borders);
          for (const color of new Set(borderColors.map(normalizeRgb))) {
            expect(color, `calendar grid cell border on ${presetSlug}`).toBe(expectedBorder);
          }
        }

        if (preset.dark) {
          const semanticLowContrast = await page.evaluate(findLowContrastText, {
            minRatio: 4.5,
            only: DARK_SEMANTIC_SELECTOR,
          });
          expect(
            semanticLowContrast,
            `Status pill/success text below 4.5 on ${pageType} (${presetSlug})`,
          ).toEqual([]);
        }

        if (coverageTargets.length > 0) {
          const evaluated = await page.evaluate((targets) => {
            function isRendered(el: Element): boolean {
              const rect = el.getBoundingClientRect();
              if (rect.width <= 0 || rect.height <= 0 || rect.right <= 0 || rect.bottom <= 0) {
                return false;
              }
              let node: Element | null = el;
              while (node) {
                const cs = window.getComputedStyle(node);
                if (
                  cs.display === 'none' ||
                  cs.visibility === 'hidden' ||
                  cs.visibility === 'collapse'
                ) {
                  return false;
                }
                node = node.parentElement;
              }
              return true;
            }

            return targets.map((target) => {
              const matches = Array.from(document.querySelectorAll(target.selector));
              const rendered = matches
                .filter(isRendered)
                .map((el) => {
                  const cs = window.getComputedStyle(el);
                  return {
                    backgroundColor: cs.backgroundColor,
                    backgroundImage: cs.backgroundImage,
                  };
                });
              return {
                selector: target.selector,
                surface: target.surface,
                totalMatches: matches.length,
                rendered,
              };
            });
          }, coverageTargets);

          const coverageFailures: {
            selector: string;
            surface: CoverageSurface;
            reason: string;
            backgroundColor?: string;
            backgroundImage?: string;
          }[] = [];

          for (const entry of evaluated) {
            if (entry.totalMatches === 0) {
              coverageFailures.push({
                selector: entry.selector,
                surface: entry.surface,
                reason: 'selector matched 0 elements in snapshot',
              });
              continue;
            }
            if (entry.rendered.length === 0) {
              coverageFailures.push({
                selector: entry.selector,
                surface: entry.surface,
                reason: `all ${entry.totalMatches} matching element(s) are hidden or have a 0x0 box`,
              });
              continue;
            }
            for (const match of entry.rendered) {
              if (
                !matchesThemeBackground(
                  match.backgroundColor,
                  match.backgroundImage,
                  entry.surface,
                  preset,
                )
              ) {
                coverageFailures.push({
                  selector: entry.selector,
                  surface: entry.surface,
                  reason: `background does not match theme ${entry.surface} surface`,
                  backgroundColor: match.backgroundColor,
                  backgroundImage: match.backgroundImage,
                });
              }
            }
          }

          expect(
            coverageFailures,
            `Coverage check failed on ${pageType} (${presetSlug})`,
          ).toEqual([]);
        }

        if (pageType === 'dashboard') {
          if (presetSlug === 'paper' || presetSlug === 'midnight') {
            const actionColors = await page.evaluate(() =>
              Array.from(document.querySelectorAll('.ic-DashboardCard__action'), (el) =>
                window.getComputedStyle(el).color,
              ),
            );
            expect(
              actionColors.length,
              'Expected at least one .ic-DashboardCard__action on dashboard snapshot',
            ).toBeGreaterThan(0);
            const expectedText1 = hexToRgb(preset.colors.text1);
            for (const color of actionColors) {
              expect(
                normalizeRgb(color),
                `Dashboard card action icon color must equal --oc-text-1 on ${presetSlug}`,
              ).toBe(expectedText1);
            }
          }

          // Injected menu and listbox fixtures: the focused/selected entry must stand out from
          // its container, aria-current="false" must not highlight, and text must stay legible.
          const fixtureCheck = await page.evaluate(() => {
            const bg = (el: Element) => window.getComputedStyle(el).backgroundColor;
            const mount = (role: string, items: { role: string; attrs: Record<string, string> }[]) => {
              const container = document.createElement('div');
              container.setAttribute('role', role);
              container.setAttribute('data-oc-fixture', role);
              container.style.position = 'fixed';
              container.style.top = '0';
              container.style.left = role === 'menu' ? '0' : '240px';
              const children = items.map((item, i) => {
                const child = document.createElement('div');
                child.setAttribute('role', item.role);
                for (const [k, v] of Object.entries(item.attrs)) child.setAttribute(k, v);
                child.textContent = `Fixture ${item.role} ${i + 1}`;
                container.appendChild(child);
                return child;
              });
              document.body.appendChild(container);
              return { container, children };
            };

            const menu = mount('menu', [
              { role: 'menuitem', attrs: { tabindex: '0' } },
              { role: 'menuitem', attrs: { tabindex: '-1', 'aria-current': 'false' } },
            ]);
            const listbox = mount('listbox', [
              { role: 'option', attrs: { tabindex: '-1', 'aria-selected': 'true' } },
              { role: 'option', attrs: { tabindex: '0', 'aria-selected': 'false' } },
              { role: 'option', attrs: { tabindex: '-1', 'aria-selected': 'false' } },
            ]);

            const [menuFocused, menuCurrentFalse] = menu.children as [HTMLDivElement, HTMLDivElement];
            menuFocused.focus();
            const menuResult = {
              isFocused: document.activeElement === menuFocused,
              containerBg: bg(menu.container),
              focusedBg: bg(menuFocused),
              currentFalseBg: bg(menuCurrentFalse),
            };

            const [selected, focused] = listbox.children as [HTMLDivElement, HTMLDivElement];
            focused.focus();
            const listboxResult = {
              isFocused: document.activeElement === focused,
              containerBg: bg(listbox.container),
              focusedBg: bg(focused),
              selectedBg: bg(selected),
            };
            return { menu: menuResult, listbox: listboxResult };
          });

          const fixtureLowContrast = await page.evaluate(findLowContrastText, 3);
          await page.evaluate(() => {
            for (const el of document.querySelectorAll('[data-oc-fixture]')) el.remove();
          });

          const transparent = 'rgba(0, 0, 0, 0)';
          const { menu, listbox } = fixtureCheck;
          expect(menu.isFocused, 'Fixture menuitem should receive focus').toBe(true);
          expect(listbox.isFocused, 'Fixture option should receive focus').toBe(true);
          for (const [label, itemBg, containerBg] of [
            ['Focused menuitem', menu.focusedBg, menu.containerBg],
            ['Focused option', listbox.focusedBg, listbox.containerBg],
            ['Selected option', listbox.selectedBg, listbox.containerBg],
          ] as const) {
            expect(
              normalizeRgb(itemBg),
              `${label} must have a non-transparent background on ${presetSlug}`,
            ).not.toBe(transparent);
            expect(
              normalizeRgb(itemBg),
              `${label} background must differ from its container on ${presetSlug}`,
            ).not.toBe(normalizeRgb(containerBg));
          }
          expect(
            normalizeRgb(menu.currentFalseBg),
            `aria-current="false" menuitem must not be highlighted on ${presetSlug}`,
          ).toBe(transparent);
          expect(
            fixtureLowContrast,
            `Fixture menu/listbox contrast check failed on ${presetSlug}`,
          ).toEqual([]);
        }
      });
    }
  });
}
