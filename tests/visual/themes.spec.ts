import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';
import type { PageType } from '../../src/lib/canvas/detect';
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

const BUILT_CANVAS_CSS = locateBuiltCanvasCss();
mkdirSync(OUTPUT_DIR, { recursive: true });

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

        const resolved = resolveTheme(preset);
        await page.evaluate(
          ({ css, varsCss, isDark, isTrayPage }) => {
            const root = document.documentElement;
            root.classList.add('oc-themed');
            root.classList.toggle('oc-dark', isDark);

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
            isTrayPage: pageType.endsWith('-tray'),
          },
        );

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

        const screenshotPath = join(OUTPUT_DIR, `${pageType}-${presetSlug}.png`);
        await page.screenshot({ path: screenshotPath, fullPage: true });

        const lowContrast = await page.evaluate(findLowContrastText, 3);
        expect(
          lowContrast,
          `Low contrast text found on ${pageType} (${presetSlug})`,
        ).toEqual([]);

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
          const menuFocusCheck = await page.evaluate(() => {
            const menu = document.createElement('div');
            menu.setAttribute('role', 'menu');
            menu.setAttribute('data-oc-fixture', 'menu');
            menu.style.position = 'fixed';
            menu.style.top = '0';
            menu.style.left = '0';

            const item1 = document.createElement('div');
            item1.setAttribute('role', 'menuitem');
            item1.setAttribute('tabindex', '0');
            item1.textContent = 'Focused item';

            const item2 = document.createElement('div');
            item2.setAttribute('role', 'menuitem');
            item2.setAttribute('tabindex', '-1');
            item2.textContent = 'Idle item';

            menu.append(item1, item2);
            document.body.appendChild(menu);
            item1.focus();

            return {
              isFocused: document.activeElement === item1,
              menuBg: window.getComputedStyle(menu).backgroundColor,
              focusedBg: window.getComputedStyle(item1).backgroundColor,
            };
          });

          const fixtureLowContrast = await page.evaluate(findLowContrastText, 3);
          await page.evaluate(() => {
            document.querySelector('[data-oc-fixture="menu"]')?.remove();
          });

          expect(menuFocusCheck.isFocused, 'Fixture menuitem should receive focus').toBe(true);
          expect(
            normalizeRgb(menuFocusCheck.focusedBg),
            `Focused menuitem must have a non-transparent background on ${presetSlug}`,
          ).not.toBe('rgba(0, 0, 0, 0)');
          expect(
            normalizeRgb(menuFocusCheck.focusedBg),
            `Focused menuitem background must differ from menu background on ${presetSlug}`,
          ).not.toBe(normalizeRgb(menuFocusCheck.menuBg));
          expect(
            fixtureLowContrast,
            `Fixture menu contrast check failed on ${presetSlug}`,
          ).toEqual([]);
        }
      });
    }
  });
}
