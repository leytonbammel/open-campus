import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';
import type { PageType } from '../../src/lib/canvas/detect';
import { PRESETS } from '../../src/lib/themes/presets';
import type { Theme } from '../../src/lib/themes/schema';
import { resolveTheme } from '../../src/lib/themes/theme-cache';
import { findLowContrastText } from './contrast';
import { COVERAGE } from './coverage';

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

function matchesThemeBackground(
  backgroundColor: string,
  backgroundImage: string,
  theme: Theme,
): boolean {
  const allowedColors = new Set([
    hexToRgb(theme.colors.bg0),
    hexToRgb(theme.colors.bg1),
    hexToRgb(theme.colors.bg2),
    hexToRgb(theme.colors.sidebar),
  ]);

  if (allowedColors.has(normalizeRgb(backgroundColor))) {
    return true;
  }

  if (theme.sidebarStyle.kind === 'gradient') {
    const fromRgb = hexToRgb(theme.sidebarStyle.from);
    const toRgb = hexToRgb(theme.sidebarStyle.to);
    const normalizedImage = normalizeRgb(backgroundImage);
    if (
      normalizedImage.includes('linear-gradient(') &&
      normalizedImage.includes(fromRgb) &&
      normalizedImage.includes(toRgb)
    ) {
      return true;
    }
  }

  return false;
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

    const coverageSelectors = COVERAGE[pageType as keyof typeof COVERAGE] ?? [];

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
          ({ css, varsCss, isDark }) => {
            const root = document.documentElement;
            root.classList.add('oc-themed');
            root.classList.toggle('oc-dark', isDark);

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
          { css: BUILT_CANVAS_CSS, varsCss: resolved.varsCss, isDark: preset.dark },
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

        if (coverageSelectors.length > 0) {
          const actualBackgrounds = await page.evaluate((selectors) => {
            const results: {
              selector: string;
              backgroundColor: string;
              backgroundImage: string;
            }[] = [];
            for (const selector of selectors) {
              const matches = document.querySelectorAll(selector);
              for (const el of matches) {
                const cs = window.getComputedStyle(el);
                results.push({
                  selector,
                  backgroundColor: cs.backgroundColor,
                  backgroundImage: cs.backgroundImage,
                });
              }
            }
            return results;
          }, coverageSelectors);

          const coverageFailures = actualBackgrounds.filter(
            (entry) => !matchesThemeBackground(entry.backgroundColor, entry.backgroundImage, preset),
          );

          expect(
            coverageFailures,
            `Unthemed coverage elements on ${pageType} (${presetSlug})`,
          ).toEqual([]);
        }
      });
    }
  });
}
