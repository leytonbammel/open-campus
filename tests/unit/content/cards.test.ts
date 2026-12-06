import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { findCards } from '../../../src/content/cards/card-dom';
import {
  applyCardLook,
  applyDashboardLayout,
  computeCardLook,
} from '../../../src/content/cards/card-look';
import { startCards } from '../../../src/content/cards/start-cards';
import { resetTodoStoreForTest } from '../../../src/content/todo/todo-store';
import { applyResolved, startThemeRuntime } from '../../../src/content/theme-runtime';
import * as endpoints from '../../../src/lib/canvas/endpoints';
import {
  DEFAULT_CARD_SETTINGS,
  DEFAULT_SETTINGS,
  type CardSettings,
} from '../../../src/lib/storage/settings';
import { PRESETS } from '../../../src/lib/themes/presets';
import { buildThemeCache, resolveTheme, type ResolvedTheme } from '../../../src/lib/themes/theme-cache';

const FIXTURE_PATH = resolve(process.cwd(), 'tests/fixtures/dom/dashboard-cards.html');
const FIXTURE_HTML = readFileSync(FIXTURE_PATH, 'utf8');
const FIXTURE_IDS = ['101', '102', '103'];

const PRESET_0 = resolveTheme(PRESETS[0]!);
const PRESET_1 = resolveTheme(PRESETS[1]!);

let stops: Array<() => void> = [];

interface HappyDomWindow {
  happyDOM?: {
    settings: {
      handleDisabledFileLoadingAsSuccess: boolean;
    };
  };
}

let prevHandleDisabledFileLoading: boolean | undefined;

beforeAll(() => {
  const settings = (window as unknown as HappyDomWindow).happyDOM?.settings;
  if (settings) {
    prevHandleDisabledFileLoading = settings.handleDisabledFileLoadingAsSuccess;
    settings.handleDisabledFileLoadingAsSuccess = true;
  }
});

afterAll(() => {
  const settings = (window as unknown as HappyDomWindow).happyDOM?.settings;
  if (settings && prevHandleDisabledFileLoading !== undefined) {
    settings.handleDisabledFileLoadingAsSuccess = prevHandleDisabledFileLoading;
  }
});

function track(stop: () => void): () => void {
  stops.push(stop);
  return stop;
}

async function flushFrame(): Promise<void> {
  await new Promise<void>((r) => setTimeout(r, 0));
  await new Promise<void>((r) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => r());
    } else {
      setTimeout(r, 0);
    }
  });
  await new Promise<void>((r) => setTimeout(r, 0));
}

beforeEach(() => {
  fakeBrowser.reset();
  resetTodoStoreForTest();
  vi.spyOn(endpoints, 'getCourseScores').mockResolvedValue(new Map());
  vi.spyOn(endpoints, 'getActiveCourses').mockResolvedValue({ items: [], complete: true });
  vi.spyOn(endpoints, 'getCalendarPlannerItems').mockResolvedValue({ items: [], complete: true });
  vi.spyOn(endpoints, 'getMissingSubmissions').mockResolvedValue({ items: [], complete: true });
  document.documentElement.className = '';
  document.documentElement.removeAttribute('style');
  document.body.innerHTML = FIXTURE_HTML;
  applyResolved(document, null);
  stops = [];
});

afterEach(() => {
  for (const stop of stops) stop();
  stops = [];
  resetTodoStoreForTest();
  vi.restoreAllMocks();
  applyResolved(document, null);
  document.documentElement.className = '';
  document.body.innerHTML = '';
});

describe('findCards', () => {
  test('finds cards with course ids', () => {
    const cards = findCards(document);
    expect(cards.map((c) => c.courseId)).toEqual(FIXTURE_IDS);
    expect(cards.map((c) => c.index)).toEqual([0, 1, 2]);
  });

  test('ignores cards without a /courses/<id> link', () => {
    const extra = document.createElement('div');
    extra.className = 'ic-DashboardCard';
    extra.innerHTML = '<a href="/calendar" class="ic-DashboardCard__link">Calendar</a>';
    document.querySelector('.ic-DashboardCard__box__container')!.appendChild(extra);

    expect(findCards(document).map((c) => c.courseId)).toEqual(FIXTURE_IDS);
  });
});

describe('computeCardLook', () => {
  test('per-card color beats palette', () => {
    const [c0] = findCards(document);
    const look = computeCardLook(
      c0!,
      { ...DEFAULT_CARD_SETTINGS, perCardColors: { [c0!.courseId]: '#123456' } },
      PRESET_0,
    );
    expect(look.color).toBe('#123456');
  });

  test('palette wraps by index', () => {
    const [c0] = findCards(document);
    const palette = ['#111111', '#222222', '#333333', '#444444', '#555555', '#666666'];
    const theme: ResolvedTheme = { ...PRESET_0, cardPalette: palette };
    const look = computeCardLook({ ...c0!, index: 9 }, DEFAULT_CARD_SETTINGS, theme);
    expect(look.color).toBe(palette[3]);
  });

  test('returns null color when useThemePalette is false and no per-card override', () => {
    const [c0] = findCards(document);
    const look = computeCardLook(
      c0!,
      { ...DEFAULT_CARD_SETTINGS, useThemePalette: false },
      PRESET_0,
    );
    expect(look.color).toBeNull();
  });

  test('invalid per-card color is ignored and falls back to palette', () => {
    const [c0] = findCards(document);
    const look = computeCardLook(
      c0!,
      { ...DEFAULT_CARD_SETTINGS, perCardColors: { [c0!.courseId]: 'red; background: url(x)' } },
      PRESET_0,
    );
    expect(look.color).toBe(PRESET_0.cardPalette[0]);
  });

  test('unsafe stored image ignored', () => {
    const [c0] = findCards(document);
    const look = computeCardLook(
      c0!,
      { ...DEFAULT_CARD_SETTINGS, perCardImages: { [c0!.courseId]: 'javascript:x' } },
      PRESET_0,
    );
    expect(look.image).toBeNull();
  });

  test('per-card image beats theme cardImages and theme images wrap by index', () => {
    const [c0, c1] = findCards(document);
    const theme: ResolvedTheme = {
      ...PRESET_0,
      cardImages: ['https://example.com/a.png', 'https://example.com/b.png'],
    };

    const customLook = computeCardLook(
      c0!,
      { ...DEFAULT_CARD_SETTINGS, perCardImages: { [c0!.courseId]: 'https://example.com/custom.jpg' } },
      theme,
    );
    expect(customLook.image).toBe('https://example.com/custom.jpg');

    const wrappedLook = computeCardLook({ ...c1!, index: 5 }, DEFAULT_CARD_SETTINGS, theme);
    expect(wrappedLook.image).toBe('https://example.com/b.png');

    const disabledLook = computeCardLook(
      c1!,
      { ...DEFAULT_CARD_SETTINGS, useThemeImages: false },
      theme,
    );
    expect(disabledLook.image).toBeNull();
  });
});

describe('applyCardLook & applyDashboardLayout', () => {
  test('applying twice is idempotent', () => {
    const [c0] = findCards(document);
    const cs: CardSettings = {
      ...DEFAULT_CARD_SETTINGS,
      gradient: true,
      hideOverlay: true,
    };
    const look = { color: '#abcdef', image: 'https://example.com/bg.png' };

    applyCardLook(c0!, look, cs);
    const classesAfterFirst = [...c0!.el.classList].sort();
    const styleAfterFirst = c0!.el.getAttribute('style');

    applyCardLook(c0!, look, cs);
    expect([...c0!.el.classList].sort()).toEqual(classesAfterFirst);
    expect(c0!.el.getAttribute('style')).toBe(styleAfterFirst);
    expect(c0!.el.style.getPropertyValue('--oc-card-color')).toBe('#abcdef');
    expect(c0!.el.style.getPropertyValue('--oc-card-image')).toBe('url("https://example.com/bg.png")');
    expect(c0!.el.classList.contains('oc-card-colored')).toBe(true);
    expect(c0!.el.classList.contains('oc-card-has-image')).toBe(true);
    expect(c0!.el.classList.contains('oc-card-gradient')).toBe(true);
    expect(c0!.el.classList.contains('oc-card-no-overlay')).toBe(true);
  });

  test('removes all oc classes and custom properties when both color and image are null', () => {
    const [c0] = findCards(document);
    applyCardLook(
      c0!,
      { color: '#123456', image: 'https://example.com/bg.png' },
      { ...DEFAULT_CARD_SETTINGS, gradient: true, hideOverlay: true },
    );

    applyCardLook(
      c0!,
      { color: null, image: null },
      { ...DEFAULT_CARD_SETTINGS, gradient: true, hideOverlay: true },
    );

    expect(c0!.el.style.getPropertyValue('--oc-card-color')).toBe('');
    expect(c0!.el.style.getPropertyValue('--oc-card-image')).toBe('');
    expect(c0!.el.classList.contains('oc-card-colored')).toBe(false);
    expect(c0!.el.classList.contains('oc-card-has-image')).toBe(false);
    expect(c0!.el.classList.contains('oc-card-gradient')).toBe(false);
    expect(c0!.el.classList.contains('oc-card-no-overlay')).toBe(false);
  });

  test('applyCardLook refuses unsafe image URLs directly', () => {
    const [c0] = findCards(document);
    applyCardLook(
      c0!,
      { color: null, image: 'https://example.com/x") ; background: red' },
      DEFAULT_CARD_SETTINGS,
    );
    expect(c0!.el.style.getPropertyValue('--oc-card-image')).toBe('');
    expect(c0!.el.classList.contains('oc-card-has-image')).toBe(false);
  });

  test('card with Canvas header_image gets oc-card-colored without oc-card-has-image when only colored', () => {
    const [c0] = findCards(document);
    expect(c0!.el.querySelector('.ic-DashboardCard__header_image')).not.toBeNull();

    applyCardLook(c0!, { color: '#336699', image: null }, DEFAULT_CARD_SETTINGS);
    expect(c0!.el.classList.contains('oc-card-colored')).toBe(true);
    expect(c0!.el.classList.contains('oc-card-has-image')).toBe(false);
    expect(c0!.el.style.getPropertyValue('--oc-card-color')).toBe('#336699');

    applyCardLook(
      c0!,
      { color: '#336699', image: 'https://example.com/banner.jpg' },
      { ...DEFAULT_CARD_SETTINGS, hideOverlay: false },
    );
    expect(c0!.el.classList.contains('oc-card-colored')).toBe(true);
    expect(c0!.el.classList.contains('oc-card-has-image')).toBe(true);
    expect(c0!.el.classList.contains('oc-card-no-overlay')).toBe(false);

    applyCardLook(
      c0!,
      { color: '#336699', image: 'https://example.com/banner.jpg' },
      { ...DEFAULT_CARD_SETTINGS, hideOverlay: true },
    );
    expect(c0!.el.classList.contains('oc-card-no-overlay')).toBe(true);
  });

  test('applyDashboardLayout toggles html classes', () => {
    applyDashboardLayout(document, {
      ...DEFAULT_CARD_SETTINGS,
      condensed: true,
      fullWidth: true,
    });
    expect(document.documentElement.classList.contains('oc-cards-condensed')).toBe(true);
    expect(document.documentElement.classList.contains('oc-dashboard-full')).toBe(true);

    applyDashboardLayout(document, {
      ...DEFAULT_CARD_SETTINGS,
      condensed: false,
      fullWidth: false,
    });
    expect(document.documentElement.classList.contains('oc-cards-condensed')).toBe(false);
    expect(document.documentElement.classList.contains('oc-dashboard-full')).toBe(false);
  });
});

describe('startCards', () => {
  test('re-render picks up new cards', async () => {
    applyResolved(document, PRESET_0);
    await fakeBrowser.storage.sync.set({
      cardSettings: {
        ...DEFAULT_CARD_SETTINGS,
        perCardColors: { '201': '#ff00aa' },
      },
    });

    const onCards = vi.fn();
    track(startCards(document, onCards));
    await flushFrame();

    const [firstCard] = findCards(document);
    expect(firstCard!.el.style.getPropertyValue('--oc-card-color')).toBe(PRESET_0.cardPalette[0]);

    const container = document.querySelector('.ic-DashboardCard__box__container')!;
    container.innerHTML = `
      <div class="ic-DashboardCard">
        <div class="ic-DashboardCard__header">
          <div class="ic-DashboardCard__header_hero"></div>
          <a href="/courses/201" class="ic-DashboardCard__link">Course 201</a>
        </div>
      </div>
    `;

    await flushFrame();

    const newCards = findCards(document);
    expect(newCards.map((c) => c.courseId)).toEqual(['201']);
    expect(newCards[0]!.el.style.getPropertyValue('--oc-card-color')).toBe('#ff00aa');
    expect(onCards).toHaveBeenCalledWith(newCards);
  });

  test('re-applies on card settings change and theme change', async () => {
    applyResolved(document, PRESET_0);
    track(startCards(document));
    await flushFrame();

    const [c0] = findCards(document);
    expect(c0!.el.style.getPropertyValue('--oc-card-color')).toBe(PRESET_0.cardPalette[0]);

    // Theme change
    applyResolved(document, PRESET_1);
    await flushFrame();
    expect(c0!.el.style.getPropertyValue('--oc-card-color')).toBe(PRESET_1.cardPalette[0]);

    // Card settings change
    await fakeBrowser.storage.sync.set({
      cardSettings: {
        ...DEFAULT_CARD_SETTINGS,
        condensed: true,
        fullWidth: true,
        perCardColors: { '101': '#00cc88' },
      },
    });
    await flushFrame();

    expect(c0!.el.style.getPropertyValue('--oc-card-color')).toBe('#00cc88');
    expect(document.documentElement.classList.contains('oc-cards-condensed')).toBe(true);
    expect(document.documentElement.classList.contains('oc-dashboard-full')).toBe(true);
  });

  test('waits for dashboard container when inserted later', async () => {
    document.body.innerHTML = '<div id="app"></div>';
    applyResolved(document, PRESET_0);

    track(startCards(document));
    await flushFrame();
    expect(findCards(document)).toHaveLength(0);

    document.getElementById('app')!.innerHTML = FIXTURE_HTML;
    await flushFrame();

    const cards = findCards(document);
    expect(cards).toHaveLength(3);
    expect(cards[0]!.el.style.getPropertyValue('--oc-card-color')).toBe(PRESET_0.cardPalette[0]);
  });

  test('picks up cards when entire .ic-DashboardCard__box is removed and replaced', async () => {
    applyResolved(document, PRESET_0);
    await fakeBrowser.storage.sync.set({
      cardSettings: {
        ...DEFAULT_CARD_SETTINGS,
        perCardColors: { '301': '#22aa66' },
      },
    });

    track(startCards(document));
    await flushFrame();

    const oldBox = document.querySelector('.ic-DashboardCard__box')!;
    oldBox.remove();

    const freshBox = document.createElement('div');
    freshBox.className = 'ic-DashboardCard__box';
    freshBox.innerHTML = `
      <div class="ic-DashboardCard__box__container">
        <div class="ic-DashboardCard">
          <div class="ic-DashboardCard__header">
            <div class="ic-DashboardCard__header_hero"></div>
            <a href="/courses/301" class="ic-DashboardCard__link">Course 301</a>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(freshBox);

    await flushFrame();

    const newCards = findCards(document);
    expect(newCards.map((c) => c.courseId)).toEqual(['301']);
    expect(newCards[0]!.el.style.getPropertyValue('--oc-card-color')).toBe('#22aa66');
  });

  test('cards follow a live preview palette and images, then revert on preview-end', async () => {
    await fakeBrowser.storage.local.set({
      themeCache: buildThemeCache(
        { ...DEFAULT_SETTINGS, themingEnabled: true, darkMode: 'never' },
        PRESETS[0]!,
        PRESETS[4]!,
      ),
    });
    track(await startThemeRuntime(document, window));
    track(startCards(document));
    await flushFrame();

    const [c0, c1] = findCards(document);
    expect(c0!.el.style.getPropertyValue('--oc-card-color')).toBe(PRESET_0.cardPalette[0]);

    await fakeBrowser.runtime.onMessage.trigger(
      {
        type: 'oc/preview',
        varsCss: PRESET_0.varsCss,
        fontHref: PRESET_0.fontHref,
        dark: false,
        cardPalette: ['#123456', '#654321'],
        cardImages: ['https://cdn.example.com/preview.png'],
      },
      {},
      () => {},
    );
    await flushFrame();
    expect(c0!.el.style.getPropertyValue('--oc-card-color')).toBe('#123456');
    expect(c1!.el.style.getPropertyValue('--oc-card-color')).toBe('#654321');
    expect(c0!.el.style.getPropertyValue('--oc-card-image')).toBe('url("https://cdn.example.com/preview.png")');

    await fakeBrowser.runtime.onMessage.trigger({ type: 'oc/preview-end' }, {}, () => {});
    await flushFrame();
    expect(c0!.el.style.getPropertyValue('--oc-card-color')).toBe(PRESET_0.cardPalette[0]);
    expect(c0!.el.style.getPropertyValue('--oc-card-image')).toBe(
      PRESET_0.cardImages[0] ? `url("${PRESET_0.cardImages[0]}")` : '',
    );
  });

  test('stop() disconnects observer and listeners', async () => {
    applyResolved(document, PRESET_0);
    const stop = startCards(document);
    await flushFrame();

    stop();

    await fakeBrowser.storage.sync.set({
      cardSettings: {
        ...DEFAULT_CARD_SETTINGS,
        condensed: true,
        perCardColors: { '101': '#999999' },
      },
    });
    applyResolved(document, PRESET_1);
    await flushFrame();

    const [c0] = findCards(document);
    expect(c0!.el.style.getPropertyValue('--oc-card-color')).toBe(PRESET_0.cardPalette[0]);
    expect(document.documentElement.classList.contains('oc-cards-condensed')).toBe(false);
  });
});

describe('cards.css scoping', () => {
  test('all rules are scoped under html.oc-themed or exempt card-feature selectors', () => {
    const cssPath = resolve(process.cwd(), 'src/content/styles/cards.css');
    const css = readFileSync(cssPath, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const selectorBlocks = [...css.matchAll(/([^{}]+)\{/g)].map((m) => m[1]!.trim());
    expect(selectorBlocks.length).toBeGreaterThan(0);

    const allowedPrefix = /^(html\.oc-themed\b|\.oc-card-|html\.oc-cards-condensed\b|html\.oc-dashboard-full\b)/;
    for (const block of selectorBlocks) {
      for (const selector of block.split(',').map((s) => s.trim())) {
        expect(selector).toMatch(allowedPrefix);
      }
    }
  });

  test('colored cards without user image hide Canvas header image and show hero at full opacity', () => {
    const cssPath = resolve(process.cwd(), 'src/content/styles/cards.css');
    const css = readFileSync(cssPath, 'utf8');

    expect(css).toMatch(
      /\.oc-card-colored:not\(\.oc-card-has-image\)\s+\.ic-DashboardCard__header_image\s*\{[^}]*background-image:\s*none\s*!important;/,
    );
    expect(css).toMatch(
      /\.oc-card-colored:not\(\.oc-card-has-image\)\s+\.ic-DashboardCard__header_hero\s*\{[^}]*opacity:\s*1\s*!important;/,
    );
  });
});
