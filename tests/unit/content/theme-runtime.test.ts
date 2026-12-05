import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  LAST_APPLIED_KEY,
  applyResolved,
  currentResolved,
  onResolvedChange,
  startThemeRuntime,
} from '../../../src/content/theme-runtime';
import { DEFAULT_SETTINGS, type Settings } from '../../../src/lib/storage/settings';
import { PRESETS } from '../../../src/lib/themes/presets';
import { themeToVars, varsToCss } from '../../../src/lib/themes/css-vars';
import { buildThemeCache, resolveTheme, type ResolvedTheme } from '../../../src/lib/themes/theme-cache';

const LIGHT_PRESET = PRESETS[0]!; // Paper (font: null, dark: false)
// Paper with a user-chosen font, for font-link tests.
const SERIF_LIGHT = { ...PRESETS[0]!, font: 'Source Serif 4' };
const DARK_PRESET = PRESETS[4]!; // Midnight (font: null, dark: true)
const PLUM_PRESET = PRESETS[7]!; // Plum (font: null, dark: true)
const HARBOR_PRESET = PRESETS[3]!; // Harbor (font: 'Inter', dark: false)

let activeStops: Array<() => void> = [];
let pendingStarts: Array<Promise<() => void>> = [];

function trackStart(p: Promise<() => void>): Promise<() => void> {
  pendingStarts.push(p);
  void p.then((stop) => {
    activeStops.push(stop);
  });
  return p;
}

async function seedCache(
  patch: Partial<Settings> = {},
  light = LIGHT_PRESET,
  dark = DARK_PRESET,
): Promise<void> {
  const settings: Settings = { ...DEFAULT_SETTINGS, ...patch };
  const cache = buildThemeCache(settings, light, dark);
  await fakeBrowser.storage.local.set({ themeCache: cache });
}

function confirmCanvasPage(): void {
  document.body.innerHTML = '<div id="application" class="ic-app"></div>';
  document.dispatchEvent(new Event('DOMContentLoaded'));
}

function createFakeMediaQueryList(initialMatches: boolean) {
  let matches = initialMatches;
  const listeners = new Set<(e: MediaQueryListEvent) => void>();
  const mql = {
    get matches() {
      return matches;
    },
    media: '(prefers-color-scheme: dark)',
    addEventListener: vi.fn((_type: string, cb: (e: MediaQueryListEvent) => void) => {
      listeners.add(cb);
    }),
    removeEventListener: vi.fn((_type: string, cb: (e: MediaQueryListEvent) => void) => {
      listeners.delete(cb);
    }),
    setMatches(next: boolean) {
      matches = next;
      const event = { matches: next, media: mql.media } as MediaQueryListEvent;
      for (const cb of [...listeners]) cb(event);
    },
    listenerCount() {
      return listeners.size;
    },
  };
  return mql;
}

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

beforeEach(() => {
  fakeBrowser.reset();
  localStorage.clear();
  document.documentElement.className = '';
  document.head.innerHTML = '';
  document.body.innerHTML = '';
  history.replaceState(null, '', '/');
  activeStops = [];
  pendingStarts = [];
});

afterEach(async () => {
  for (const p of pendingStarts) {
    try {
      const stop = await p;
      stop();
    } catch {
      // Ignore cleanup errors.
    }
  }
  for (const stop of activeStops) stop();
  applyResolved(document, null);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('theme-runtime', () => {
  test('applies synchronously from localStorage before storage resolves', () => {
    const resolved = resolveTheme(PRESETS[4]!);
    localStorage.setItem(LAST_APPLIED_KEY, JSON.stringify(resolved));
    void trackStart(startThemeRuntime(document, window)); // not awaited
    expect(document.documentElement.classList.contains('oc-themed')).toBe(true);
    expect(document.documentElement.classList.contains('oc-dark')).toBe(true);
    expect(document.getElementById('oc-vars')?.textContent).toBe(resolved.varsCss);
  });

  test('disabled theming removes everything', async () => {
    localStorage.setItem(LAST_APPLIED_KEY, JSON.stringify(resolveTheme(LIGHT_PRESET)));
    await seedCache({ themingEnabled: false });
    await trackStart(startThemeRuntime(document, window));
    confirmCanvasPage();
    expect(document.documentElement.classList.contains('oc-themed')).toBe(false);
    expect(document.documentElement.classList.contains('oc-dark')).toBe(false);
    expect(document.getElementById('oc-vars')).toBeNull();
    expect(document.getElementById('oc-font')).toBeNull();
    expect(localStorage.getItem(LAST_APPLIED_KEY)).toBe('null');
  });

  test('quiz page untouched', async () => {
    history.replaceState(null, '', '/courses/1/quizzes/2/take');
    localStorage.setItem(LAST_APPLIED_KEY, JSON.stringify(resolveTheme(DARK_PRESET)));
    await seedCache({ themingEnabled: true, darkMode: 'always' });
    await trackStart(startThemeRuntime(document, window));
    expect(document.documentElement.className).toBe('');
    expect(document.getElementById('oc-vars')).toBeNull();
  });

  test('LockDown Browser untouched', async () => {
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 Respondus LockDown Browser',
    );
    localStorage.setItem(LAST_APPLIED_KEY, JSON.stringify(resolveTheme(DARK_PRESET)));
    await seedCache({ themingEnabled: true, darkMode: 'always' });
    await trackStart(startThemeRuntime(document, window));
    expect(document.documentElement.className).toBe('');
    expect(document.getElementById('oc-vars')).toBeNull();
  });

  test('live update on cache change', async () => {
    await seedCache({ themingEnabled: true, darkMode: 'never' });
    await trackStart(startThemeRuntime(document, window));
    confirmCanvasPage();
    expect(document.documentElement.classList.contains('oc-themed')).toBe(true);
    expect(document.documentElement.classList.contains('oc-dark')).toBe(false);

    await seedCache({ themingEnabled: true, darkMode: 'always' });
    await vi.waitFor(() => {
      expect(document.documentElement.classList.contains('oc-dark')).toBe(true);
    });
    expect(document.getElementById('oc-vars')?.textContent).toBe(resolveTheme(DARK_PRESET).varsCss);
    expect(JSON.parse(localStorage.getItem(LAST_APPLIED_KEY)!)).toEqual(resolveTheme(DARK_PRESET));
  });

  test('preview then preview-end restores', async () => {
    await seedCache({ themingEnabled: true, darkMode: 'never' });
    await trackStart(startThemeRuntime(document, window));
    confirmCanvasPage();

    const cacheLight = resolveTheme(LIGHT_PRESET);
    const previewTheme = resolveTheme(PLUM_PRESET);

    await fakeBrowser.runtime.onMessage.trigger(
      {
        type: 'oc/preview',
        varsCss: previewTheme.varsCss,
        fontHref: previewTheme.fontHref,
        dark: previewTheme.dark,
        cardPalette: ['#123456', '#abcdef'],
        cardImages: ['https://cdn.example.com/card.png'],
      },
      {},
      () => {},
    );

    expect(document.documentElement.classList.contains('oc-themed')).toBe(true);
    expect(document.documentElement.classList.contains('oc-dark')).toBe(true);
    expect(document.getElementById('oc-vars')?.textContent).toBe(previewTheme.varsCss);
    expect(currentResolved()).toEqual({
      id: 'preview',
      dark: previewTheme.dark,
      varsCss: previewTheme.varsCss,
      fontHref: previewTheme.fontHref,
      cardPalette: ['#123456', '#abcdef'],
      cardImages: ['https://cdn.example.com/card.png'],
    });
    // Preview does not overwrite persisted last-applied theme.
    expect(JSON.parse(localStorage.getItem(LAST_APPLIED_KEY)!)).toEqual(cacheLight);

    await fakeBrowser.runtime.onMessage.trigger({ type: 'oc/preview-end' }, {}, () => {});

    expect(document.documentElement.classList.contains('oc-dark')).toBe(false);
    expect(document.getElementById('oc-vars')?.textContent).toBe(cacheLight.varsCss);
    expect(currentResolved()).toEqual(cacheLight);
  });

  test('non-Canvas page cleaned up at DOMContentLoaded', async () => {
    await seedCache({ themingEnabled: true, darkMode: 'never' });
    await trackStart(startThemeRuntime(document, window));
    expect(document.documentElement.classList.contains('oc-themed')).toBe(true);

    document.dispatchEvent(new Event('DOMContentLoaded'));

    expect(document.documentElement.classList.contains('oc-themed')).toBe(false);
    expect(document.getElementById('oc-vars')).toBeNull();
    expect(document.getElementById('oc-font')).toBeNull();
    expect(currentResolved()).toBeNull();

    // Runtime stopped: later cache changes should not re-apply.
    await seedCache({ themingEnabled: true, darkMode: 'always' });
    await new Promise((r) => setTimeout(r, 10));
    expect(document.documentElement.classList.contains('oc-themed')).toBe(false);
  });

  test('storage resolving before DOMContentLoaded on a non-Canvas page never writes oc:last', async () => {
    await seedCache({ themingEnabled: true, darkMode: 'never' });
    await trackStart(startThemeRuntime(document, window));
    // Storage resolved first: the theme is shown, but oc:last waits for the Canvas check.
    expect(document.documentElement.classList.contains('oc-themed')).toBe(true);
    expect(localStorage.getItem(LAST_APPLIED_KEY)).toBeNull();

    document.dispatchEvent(new Event('DOMContentLoaded'));
    expect(document.documentElement.classList.contains('oc-themed')).toBe(false);
    expect(localStorage.getItem(LAST_APPLIED_KEY)).toBeNull();
  });

  test('non-Canvas page removes a stale oc:last at DOMContentLoaded', async () => {
    localStorage.setItem(LAST_APPLIED_KEY, JSON.stringify(resolveTheme(DARK_PRESET)));
    await seedCache({ themingEnabled: true, darkMode: 'always' });
    await trackStart(startThemeRuntime(document, window));

    document.dispatchEvent(new Event('DOMContentLoaded'));
    expect(document.documentElement.classList.contains('oc-themed')).toBe(false);
    expect(localStorage.getItem(LAST_APPLIED_KEY)).toBeNull();
  });

  test('Canvas page writes oc:last once the Canvas check passes', async () => {
    document.body.innerHTML = '<div id="application" class="ic-app"></div>';
    await seedCache({ themingEnabled: true, darkMode: 'never' });
    await trackStart(startThemeRuntime(document, window));
    expect(localStorage.getItem(LAST_APPLIED_KEY)).toBeNull();

    document.dispatchEvent(new Event('DOMContentLoaded'));
    expect(JSON.parse(localStorage.getItem(LAST_APPLIED_KEY)!)).toEqual(resolveTheme(LIGHT_PRESET));

    // Later cache changes are persisted immediately.
    await seedCache({ themingEnabled: true, darkMode: 'always' });
    await vi.waitFor(() => {
      expect(JSON.parse(localStorage.getItem(LAST_APPLIED_KEY)!)).toEqual(resolveTheme(DARK_PRESET));
    });
  });

  test('Canvas check passing before storage resolves persists the loaded theme', async () => {
    document.body.innerHTML = '<div id="application" class="ic-app"></div>';
    await seedCache({ themingEnabled: true, darkMode: 'always' });
    const startPromise = trackStart(startThemeRuntime(document, window));
    document.dispatchEvent(new Event('DOMContentLoaded'));
    expect(localStorage.getItem(LAST_APPLIED_KEY)).toBeNull();
    await startPromise;
    expect(JSON.parse(localStorage.getItem(LAST_APPLIED_KEY)!)).toEqual(resolveTheme(DARK_PRESET));
  });

  test.each([
    ['non-hex palette color', { cardPalette: ['#123456', 'red;}'], cardImages: [] }],
    ['unsafe card image', { cardPalette: [], cardImages: ['http://evil.example/x.png'] }],
    ['missing card fields', {}],
    ['non-array palette', { cardPalette: '#123456', cardImages: [] }],
    ['too many palette colors', { cardPalette: Array.from({ length: 21 }, () => '#123456'), cardImages: [] }],
  ])('drops the whole preview when card fields are invalid (%s)', async (_label, cardFields) => {
    await seedCache({ themingEnabled: true, darkMode: 'never' });
    await trackStart(startThemeRuntime(document, window));
    const before = currentResolved();
    const previewTheme = resolveTheme(PLUM_PRESET);

    await fakeBrowser.runtime.onMessage.trigger(
      {
        type: 'oc/preview',
        varsCss: previewTheme.varsCss,
        fontHref: previewTheme.fontHref,
        dark: previewTheme.dark,
        ...cardFields,
      },
      {},
      () => {},
    );

    expect(currentResolved()).toEqual(before);
    expect(document.getElementById('oc-vars')?.textContent).toBe(resolveTheme(LIGHT_PRESET).varsCss);
  });

  test('preview-end without an active preview is ignored', async () => {
    const early = resolveTheme(DARK_PRESET);
    localStorage.setItem(LAST_APPLIED_KEY, JSON.stringify(early));
    await seedCache({ themingEnabled: true, darkMode: 'always' });
    const realGet = fakeBrowser.storage.local.get.bind(fakeBrowser.storage.local);
    let releaseGet: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      releaseGet = resolve;
    });
    vi.spyOn(fakeBrowser.storage.local, 'get').mockImplementation((async (keys: unknown) => {
      await gate;
      return realGet(keys as string);
    }) as typeof fakeBrowser.storage.local.get);
    const startPromise = trackStart(startThemeRuntime(document, window));
    try {
      expect(document.getElementById('oc-vars')?.textContent).toBe(early.varsCss);

      // Arrives before the cache has loaded: must not strip the early-applied theme.
      await fakeBrowser.runtime.onMessage.trigger({ type: 'oc/preview-end' }, {}, () => {});
      expect(document.documentElement.classList.contains('oc-themed')).toBe(true);
      expect(document.getElementById('oc-vars')?.textContent).toBe(early.varsCss);
    } finally {
      releaseGet();
      await startPromise;
    }
  });

  test('Canvas page stays themed after DOMContentLoaded', async () => {
    document.body.innerHTML = '<div id="application" class="ic-app"></div>';
    await seedCache({ themingEnabled: true, darkMode: 'never' });
    await trackStart(startThemeRuntime(document, window));

    document.dispatchEvent(new Event('DOMContentLoaded'));

    expect(document.documentElement.classList.contains('oc-themed')).toBe(true);
    expect(document.getElementById('oc-vars')?.textContent).toBe(resolveTheme(LIGHT_PRESET).varsCss);
  });

  test('upserts and removes font link element', async () => {
    await seedCache({ themingEnabled: true, darkMode: 'never' }, SERIF_LIGHT, DARK_PRESET);
    await trackStart(startThemeRuntime(document, window));

    const link = document.getElementById('oc-font') as HTMLLinkElement | null;
    expect(link).not.toBeNull();
    expect(link?.rel).toBe('stylesheet');
    expect(link?.getAttribute('href')).toBe(resolveTheme(SERIF_LIGHT).fontHref);

    // Switch to dark preset with font: null -> removes link.
    await seedCache({ themingEnabled: true, darkMode: 'always' }, SERIF_LIGHT, DARK_PRESET);
    await vi.waitFor(() => {
      expect(document.getElementById('oc-font')).toBeNull();
    });

    // Switch to light preset with different font -> upserts link.
    await seedCache({ themingEnabled: true, darkMode: 'never' }, HARBOR_PRESET, DARK_PRESET);
    await vi.waitFor(() => {
      expect(document.getElementById('oc-font')?.getAttribute('href')).toBe(
        resolveTheme(HARBOR_PRESET).fontHref,
      );
    });
  });

  test('toggles oc-has-font with the theme font and clears it when unthemed', () => {
    const root = document.documentElement;

    applyResolved(document, resolveTheme(SERIF_LIGHT)); // font: 'Source Serif 4'
    expect(root.classList.contains('oc-has-font')).toBe(true);

    applyResolved(document, resolveTheme(DARK_PRESET)); // font: null
    expect(root.classList.contains('oc-has-font')).toBe(false);
    expect(root.classList.contains('oc-themed')).toBe(true);

    applyResolved(document, resolveTheme(HARBOR_PRESET)); // font: 'Inter'
    expect(root.classList.contains('oc-has-font')).toBe(true);

    applyResolved(document, null);
    expect(root.classList.contains('oc-has-font')).toBe(false);
  });

  test('ignores corrupt localStorage and removes the key', async () => {
    localStorage.setItem(LAST_APPLIED_KEY, '{not valid json');
    await seedCache({ themingEnabled: false });
    const startPromise = trackStart(startThemeRuntime(document, window));
    expect(document.documentElement.classList.contains('oc-themed')).toBe(false);
    expect(localStorage.getItem(LAST_APPLIED_KEY)).toBeNull();
    await startPromise;
  });

  test('ignores malformed localStorage object lacking varsCss or dark and removes it', async () => {
    localStorage.setItem(LAST_APPLIED_KEY, JSON.stringify({ varsCss: 123, dark: 'yes' }));
    await seedCache({ themingEnabled: false });
    const startPromise = trackStart(startThemeRuntime(document, window));
    expect(document.documentElement.classList.contains('oc-themed')).toBe(false);
    expect(localStorage.getItem(LAST_APPLIED_KEY)).toBeNull();
    await startPromise;
  });

  test('continues gracefully when localStorage throws', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    await seedCache({ themingEnabled: true, darkMode: 'always' });
    await trackStart(startThemeRuntime(document, window));
    expect(document.documentElement.classList.contains('oc-themed')).toBe(true);
    expect(document.documentElement.classList.contains('oc-dark')).toBe(true);
  });

  test('re-applies on device color-scheme change', async () => {
    const mql = createFakeMediaQueryList(false);
    vi.spyOn(window, 'matchMedia').mockReturnValue(mql as unknown as MediaQueryList);

    await seedCache({ themingEnabled: true, darkMode: 'device' });
    const stop = await trackStart(startThemeRuntime(document, window));
    expect(document.documentElement.classList.contains('oc-dark')).toBe(false);

    mql.setMatches(true);
    expect(document.documentElement.classList.contains('oc-dark')).toBe(true);

    mql.setMatches(false);
    expect(document.documentElement.classList.contains('oc-dark')).toBe(false);

    stop();
    expect(mql.listenerCount()).toBe(0);
  });

  test('schedule timer switches theme and re-arms, and stop clears timer', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 15, 19, 59, 0));

    await seedCache({
      themingEnabled: true,
      darkMode: 'schedule',
      darkSchedule: { start: '20:00', end: '07:00' },
    });
    const stop = await trackStart(startThemeRuntime(document, window));
    expect(document.documentElement.classList.contains('oc-dark')).toBe(false);

    // Advance 1 minute to 20:00 -> switches to dark.
    vi.advanceTimersByTime(60 * 1000);
    expect(document.documentElement.classList.contains('oc-dark')).toBe(true);

    // Advance 11 hours to 07:00 -> re-armed timer switches back to light.
    vi.advanceTimersByTime(11 * 60 * 60 * 1000);
    expect(document.documentElement.classList.contains('oc-dark')).toBe(false);

    // After stop(), advancing 13 hours to 20:00 does nothing.
    stop();
    vi.advanceTimersByTime(13 * 60 * 60 * 1000);
    expect(document.documentElement.classList.contains('oc-dark')).toBe(false);
  });

  test('onResolvedChange notifies on changes and stops after unsubscribe', async () => {
    const seen: Array<ResolvedTheme | null> = [];
    const unsubscribe = onResolvedChange((r) => seen.push(r));

    await seedCache({ themingEnabled: true, darkMode: 'never' });
    await trackStart(startThemeRuntime(document, window));
    expect(seen).toHaveLength(1);
    expect(seen[0]?.id).toBe(LIGHT_PRESET.id);

    await fakeBrowser.runtime.onMessage.trigger(
      {
        type: 'oc/preview',
        varsCss: resolveTheme(PLUM_PRESET).varsCss,
        fontHref: null,
        dark: true,
        cardPalette: [],
        cardImages: [],
      },
      {},
      () => {},
    );
    expect(seen).toHaveLength(2);
    expect(seen[1]?.id).toBe('preview');

    unsubscribe();
    await fakeBrowser.runtime.onMessage.trigger({ type: 'oc/preview-end' }, {}, () => {});
    expect(seen).toHaveLength(2);
  });

  test('applyResolved works when document.head is null', () => {
    const doc = document.implementation.createHTMLDocument('');
    doc.head.remove();
    expect(doc.head).toBeNull();

    const resolved = resolveTheme(SERIF_LIGHT);
    applyResolved(doc, resolved);
    expect(doc.documentElement.classList.contains('oc-themed')).toBe(true);
    expect(doc.getElementById('oc-vars')?.textContent).toBe(resolved.varsCss);
    expect(doc.getElementById('oc-font')?.getAttribute('href')).toBe(resolved.fontHref);

    applyResolved(doc, null);
    expect(doc.documentElement.classList.contains('oc-themed')).toBe(false);
    expect(doc.getElementById('oc-vars')).toBeNull();
    expect(doc.getElementById('oc-font')).toBeNull();
  });

  test('caps schedule timeout at 24h across DST fall-back and re-arms without assuming flip', async () => {
    vi.useFakeTimers();
    // Oct 31, 2026 03:00 CDT; next boundary 02:59 CST on Nov 1 is 24h 59m away in America/Chicago.
    vi.setSystemTime(new Date(2026, 9, 31, 3, 0, 0));

    await seedCache({
      themingEnabled: true,
      darkMode: 'schedule',
      darkSchedule: { start: '03:00', end: '02:59' },
    });
    const setTimeoutSpy = vi.spyOn(window, 'setTimeout');
    await trackStart(startThemeRuntime(document, window));
    expect(document.documentElement.classList.contains('oc-dark')).toBe(true);
    expect(setTimeoutSpy).toHaveBeenCalledWith(expect.any(Function), 24 * 60 * 60 * 1000);

    // After 24h (Nov 1 02:00 CST), still inside dark window -> stays dark and re-arms for 59m.
    vi.advanceTimersByTime(24 * 60 * 60 * 1000);
    expect(document.documentElement.classList.contains('oc-dark')).toBe(true);

    // After remaining 59m (Nov 1 02:59 CST) -> switches to light.
    vi.advanceTimersByTime(59 * 60 * 1000);
    expect(document.documentElement.classList.contains('oc-dark')).toBe(false);
  });

  test('cache change during preview is restored on preview-end', async () => {
    await seedCache({ themingEnabled: true, darkMode: 'never' });
    await trackStart(startThemeRuntime(document, window));

    const previewTheme = resolveTheme(PLUM_PRESET);
    await fakeBrowser.runtime.onMessage.trigger(
      {
        type: 'oc/preview',
        varsCss: previewTheme.varsCss,
        fontHref: previewTheme.fontHref,
        dark: previewTheme.dark,
        cardPalette: previewTheme.cardPalette,
        cardImages: previewTheme.cardImages,
      },
      {},
      () => {},
    );
    expect(document.getElementById('oc-vars')?.textContent).toBe(previewTheme.varsCss);

    // Cache switches to dark while preview is active: preview stays visible.
    await seedCache({ themingEnabled: true, darkMode: 'always' });
    await new Promise((r) => setTimeout(r, 10));
    expect(document.getElementById('oc-vars')?.textContent).toBe(previewTheme.varsCss);

    // Ending preview restores the updated dark cache theme.
    await fakeBrowser.runtime.onMessage.trigger({ type: 'oc/preview-end' }, {}, () => {});
    expect(document.getElementById('oc-vars')?.textContent).toBe(resolveTheme(DARK_PRESET).varsCss);
    expect(document.documentElement.classList.contains('oc-dark')).toBe(true);
  });

  test('DOMContentLoaded on non-Canvas page before storage resolves prevents late apply', async () => {
    localStorage.setItem(LAST_APPLIED_KEY, JSON.stringify(resolveTheme(DARK_PRESET)));
    await seedCache({ themingEnabled: true, darkMode: 'always' });

    const startPromise = trackStart(startThemeRuntime(document, window));
    expect(document.documentElement.classList.contains('oc-themed')).toBe(true);

    // Fire DOMContentLoaded synchronously before storage.local.get resolves.
    document.dispatchEvent(new Event('DOMContentLoaded'));
    expect(document.documentElement.classList.contains('oc-themed')).toBe(false);

    await startPromise;
    expect(document.documentElement.classList.contains('oc-themed')).toBe(false);
    expect(document.getElementById('oc-vars')).toBeNull();
  });

  test.each([
    [
      '@import prefix',
      {
        ...resolveTheme(DARK_PRESET),
        varsCss: `@import url(https://evil.example/x.css);${resolveTheme(DARK_PRESET).varsCss}`,
      },
    ],
    [
      '@import inside value',
      {
        ...resolveTheme(DARK_PRESET),
        varsCss: ':root{--oc-bg-0:#000}@import url(https://evil.example/x.css);',
      },
    ],
    [
      'foreign fontHref',
      {
        ...resolveTheme(DARK_PRESET),
        fontHref: 'https://evil.example/steal.css',
      },
    ],
    [
      'unlisted Google Fonts fontHref',
      {
        ...resolveTheme(DARK_PRESET),
        fontHref: 'https://fonts.googleapis.com/css2?family=UnknownFont:wght@400;600;700&display=swap',
      },
    ],
    [
      'bad cardPalette entry',
      {
        ...resolveTheme(DARK_PRESET),
        cardPalette: ['#112233', 'not-a-hex'],
      },
    ],
    [
      'bad cardImages entry',
      {
        ...resolveTheme(DARK_PRESET),
        cardImages: ['http://insecure.example/card.png'],
      },
    ],
    [
      'extra unknown CSS variable',
      {
        ...resolveTheme(DARK_PRESET),
        varsCss: ':root{--oc-bg-0:#000000;--oc-unknown:#ffffff}',
      },
    ],
    [
      'url() in non-sidebar variable',
      {
        ...resolveTheme(DARK_PRESET),
        varsCss: ':root{--oc-bg-0:url("https://evil.example/track.png")}',
      },
    ],
    [
      'unsafe sidebar image URL',
      {
        ...resolveTheme(DARK_PRESET),
        varsCss: ':root{--oc-sidebar-bg:center / cover no-repeat url("http://evil.example/bg.png")}',
      },
    ],
    [
      'sidebar url() without exact generator form',
      {
        ...resolveTheme(DARK_PRESET),
        varsCss: ':root{--oc-sidebar-bg:url("https://cdn.example.com/bg.png")}',
      },
    ],
    [
      'forbidden angle bracket in value',
      {
        ...resolveTheme(DARK_PRESET),
        varsCss: ':root{--oc-bg-0:#000000</style><script>alert(1)</script>}',
      },
    ],
    [
      'forbidden backslash in value',
      {
        ...resolveTheme(DARK_PRESET),
        varsCss: ':root{--oc-bg-0:#000000\\20}',
      },
    ],
    [
      '-webkit-image-set in --oc-bg-0',
      {
        ...resolveTheme(DARK_PRESET),
        varsCss: varsToCss({
          ...themeToVars(DARK_PRESET),
          '--oc-bg-0': '-webkit-image-set("http://evil.example/t.png" 1x)',
        }),
      },
    ],
    [
      'image-set in --oc-bg-0',
      {
        ...resolveTheme(DARK_PRESET),
        varsCss: varsToCss({
          ...themeToVars(DARK_PRESET),
          '--oc-bg-0': 'image-set("https://evil.example/t.png" 1x)',
        }),
      },
    ],
    [
      'image-set in --oc-sidebar-bg',
      {
        ...resolveTheme(DARK_PRESET),
        varsCss: varsToCss({
          ...themeToVars(DARK_PRESET),
          '--oc-sidebar-bg': 'image-set("http://evil.example/t.png" 1x)',
        }),
      },
    ],
    [
      'arbitrary font-family list in --oc-font',
      {
        ...resolveTheme(DARK_PRESET),
        varsCss: varsToCss({
          ...themeToVars(DARK_PRESET),
          '--oc-font': '"Comic Sans MS", Arial, sans-serif',
        }),
      },
    ],
    [
      'unterminated comment /* in value',
      {
        ...resolveTheme(DARK_PRESET),
        varsCss: varsToCss({
          ...themeToVars(DARK_PRESET),
          '--oc-bg-0': '#0e131a /*',
        }),
      },
    ],
    [
      'partial CSS var set',
      {
        ...resolveTheme(DARK_PRESET),
        varsCss: ':root{--oc-bg-0:#0e131a}',
      },
    ],
    [
      'trailing semicolon in varsCss',
      {
        ...resolveTheme(DARK_PRESET),
        varsCss: `${resolveTheme(DARK_PRESET).varsCss.slice(0, -1)};}`,
      },
    ],
    [
      'out-of-order CSS vars',
      {
        ...resolveTheme(DARK_PRESET),
        varsCss: resolveTheme(DARK_PRESET).varsCss.replace(
          '--oc-bg-0:#0e131a;--oc-bg-1:#161d27',
          '--oc-bg-1:#161d27;--oc-bg-0:#0e131a',
        ),
      },
    ],
    [
      'gradient with wrong spacing in --oc-sidebar-bg',
      {
        ...resolveTheme(DARK_PRESET),
        varsCss: varsToCss({
          ...themeToVars(DARK_PRESET),
          '--oc-sidebar-bg': 'linear-gradient(#112233,#445566)',
        }),
      },
    ],
  ])('rejects tampered oc:last (%s) and removes key', async (_label, tampered) => {
    localStorage.setItem(LAST_APPLIED_KEY, JSON.stringify(tampered));
    await seedCache({ themingEnabled: false });

    const startPromise = trackStart(startThemeRuntime(document, window));
    expect(document.documentElement.classList.contains('oc-themed')).toBe(false);
    expect(document.getElementById('oc-vars')).toBeNull();
    expect(document.getElementById('oc-font')).toBeNull();
    expect(currentResolved()).toBeNull();
    expect(localStorage.getItem(LAST_APPLIED_KEY)).toBeNull();
    await startPromise;
  });

  test.each(PRESETS.map((preset) => [preset.id, preset] as const))(
    'accepts resolved preset %s synchronously from oc:last',
    (_id, preset) => {
      const resolved = resolveTheme(preset);
      localStorage.setItem(LAST_APPLIED_KEY, JSON.stringify(resolved));
      void trackStart(startThemeRuntime(document, window));

      expect(document.documentElement.classList.contains('oc-themed')).toBe(true);
      expect(document.documentElement.classList.contains('oc-dark')).toBe(resolved.dark);
      expect(document.getElementById('oc-vars')?.textContent).toBe(resolved.varsCss);
      expect(document.getElementById('oc-font')?.getAttribute('href') ?? null).toBe(
        resolved.fontHref,
      );
      expect(currentResolved()).toEqual(resolved);
    },
  );

  test('accepts resolved theme with gradient sidebar from oc:last', () => {
    const gradientTheme = {
      ...LIGHT_PRESET,
      id: 'user:22222222-2222-4222-8222-222222222222',
      sidebarStyle: { kind: 'gradient' as const, from: '#112233', to: '#445566' },
    };
    const resolved = resolveTheme(gradientTheme);
    localStorage.setItem(LAST_APPLIED_KEY, JSON.stringify(resolved));
    void trackStart(startThemeRuntime(document, window));

    expect(document.documentElement.classList.contains('oc-themed')).toBe(true);
    expect(document.getElementById('oc-vars')?.textContent).toBe(
      varsToCss(themeToVars(gradientTheme)),
    );
    expect(currentResolved()).toEqual(resolved);
  });

  test('accepts resolved theme with image sidebar and safe cardImages from oc:last', () => {
    const imageTheme = {
      ...LIGHT_PRESET,
      id: 'user:11111111-1111-4111-8111-111111111111',
      sidebarStyle: { kind: 'image' as const, url: 'https://cdn.example.com/sidebar.webp' },
      cardImages: ['https://cdn.example.com/card-1.png'],
    };
    const resolved = resolveTheme(imageTheme);
    localStorage.setItem(LAST_APPLIED_KEY, JSON.stringify(resolved));
    void trackStart(startThemeRuntime(document, window));

    expect(document.documentElement.classList.contains('oc-themed')).toBe(true);
    expect(document.getElementById('oc-vars')?.textContent).toBe(resolved.varsCss);
    expect(currentResolved()).toEqual(resolved);
  });
});
