// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  classify,
  clearRichContent,
  scanRichContent,
  startRichContent,
  type Rgba,
} from '../../../src/content/rich-content';
import { applyResolved } from '../../../src/content/theme-runtime';
import { PRESETS } from '../../../src/lib/themes/presets';
import { resolveTheme } from '../../../src/lib/themes/theme-cache';

const rgb = (r: number, g: number, b: number, a = 1): Rgba => ({ r, g, b, a });

afterEach(() => {
  vi.restoreAllMocks();
  document.documentElement.className = '';
  document.body.innerHTML = '';
  applyResolved(document, null);
});

describe('classify (pure WCAG 4.5:1 rich-content classifier)', () => {
  const midnightBg = rgb(13, 17, 23); // #0d1117
  const paperBg = rgb(250, 248, 245); // #faf8f5

  test('returns "light" for dark text on dark background', () => {
    expect(classify(rgb(0, 0, 0), [midnightBg])).toBe('light');
    expect(classify(rgb(21, 71, 52), [midnightBg])).toBe('light'); // #154734
  });

  test('returns "dark" for light text on light highlight/callout/cell background', () => {
    expect(classify(rgb(230, 237, 243), [rgb(255, 255, 0)])).toBe('dark'); // #ffff00
    expect(classify(rgb(230, 237, 243), [rgb(255, 243, 205)])).toBe('dark'); // #fff3cd
    expect(classify(rgb(230, 237, 243), [rgb(206, 212, 217)])).toBe('dark'); // #ced4d9
    expect(classify(rgb(104, 176, 255), [rgb(255, 243, 205)])).toBe('dark'); // light blue link on #fff3cd
  });

  test('returns null when contrast already meets >= 4.5:1', () => {
    expect(classify(rgb(255, 107, 107), [midnightBg])).toBeNull(); // #ff6b6b on midnight (~6.75:1)
    expect(classify(rgb(230, 237, 243), [midnightBg])).toBeNull(); // light text on midnight
    expect(classify(rgb(31, 35, 40), [paperBg])).toBeNull(); // dark text on paper
    expect(classify(rgb(51, 51, 51), [rgb(255, 243, 205)])).toBeNull(); // dark text on callout
  });

  test('ignores transparent (alpha 0) layers in bgRgbStack', () => {
    expect(classify(rgb(0, 0, 0), [rgb(0, 0, 0, 0), midnightBg])).toBe('light');
    expect(classify(rgb(0, 0, 0), [rgb(0, 0, 0, 0), paperBg])).toBeNull();
  });

  test('composites semi-transparent background layers over outer layers', () => {
    // 25% white over black = rgb(64, 64, 64) -> dark composite, light candidate wins
    expect(classify(rgb(40, 40, 40), [rgb(255, 255, 255, 0.25), rgb(0, 0, 0)])).toBe('light');
    // 75% white over black = rgb(191, 191, 191) -> light composite, dark candidate wins
    expect(classify(rgb(230, 237, 243), [rgb(255, 255, 255, 0.75), rgb(0, 0, 0)])).toBe('dark');
  });

  test('picks higher-contrast candidate on mid-tone backgrounds (#ff9900, #999999, darkgray)', () => {
    const lightText = rgb(230, 237, 243);
    expect(classify(lightText, [rgb(255, 153, 0)])).toBe('dark'); // #ff9900
    expect(classify(lightText, [rgb(153, 153, 153)])).toBe('dark'); // #999999
    expect(classify(lightText, [rgb(169, 169, 169)])).toBe('dark'); // darkgray
  });

  test('falls back to pure black or white when neither candidate reaches 4.5 (#808080, #777)', () => {
    // Dark-preset candidates: light = Midnight text-0, dark = #1f2328.
    const candidates = { light: rgb(238, 242, 247), dark: rgb(31, 35, 40) };
    const lightText = rgb(230, 237, 243);
    expect(classify(lightText, [rgb(128, 128, 128)], candidates)).toBe('black'); // #808080
    expect(classify(lightText, [rgb(119, 119, 119)], candidates)).toBe('black'); // #777
    // White wins on a darker grey where black falls short (weak custom light candidate).
    const weak = { light: rgb(200, 200, 200), dark: rgb(31, 35, 40) };
    expect(classify(rgb(70, 70, 70), [rgb(110, 110, 110)], weak)).toBe('white'); // #6e6e6e
  });

  test('defaults to white background when bgRgbStack is empty', () => {
    expect(classify(rgb(240, 240, 240), [])).toBe('dark');
    expect(classify(rgb(0, 0, 0), [])).toBeNull();
  });
});

describe('scanRichContent and startRichContent (DOM pass)', () => {
  function stubComputedStyle(styles: Map<Element, { color?: string; backgroundColor?: string; display?: string }>) {
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element) => {
      const entry = styles.get(el) ?? {};
      return {
        color: entry.color ?? 'rgb(230, 237, 243)',
        backgroundColor: entry.backgroundColor ?? 'rgba(0, 0, 0, 0)',
        display: entry.display ?? 'block',
        visibility: 'visible',
      } as CSSStyleDeclaration;
    });
  }

  test('marks failing text and links, leaves passing colors untouched, and skips transparent backgrounds', () => {
    document.documentElement.classList.add('oc-themed', 'oc-dark');
    document.body.innerHTML = `
      <div class="user_content">
        <span id="transparent-dark">Black text with transparent bg</span>
        <span id="passing-red">Passing red</span>
        <div id="callout">
          <p id="callout-p">Callout text</p>
          <a id="callout-a" href="#x">Callout link</a>
        </div>
        <img id="img" alt="pic" />
      </div>
      <div id="outside">Outside container</div>
    `;

    const transparentDark = document.getElementById('transparent-dark')!;
    const passingRed = document.getElementById('passing-red')!;
    const callout = document.getElementById('callout')!;
    const calloutP = document.getElementById('callout-p')!;
    const calloutA = document.getElementById('callout-a')!;
    const outside = document.getElementById('outside')!;

    stubComputedStyle(
      new Map([
        [document.body, { backgroundColor: 'rgb(13, 17, 23)' }],
        [transparentDark, { color: 'rgb(0, 0, 0)', backgroundColor: 'rgba(0, 0, 0, 0)' }],
        [passingRed, { color: 'rgb(255, 107, 107)', backgroundColor: 'rgba(0, 0, 0, 0)' }],
        [callout, { backgroundColor: 'rgb(255, 243, 205)' }],
        [calloutP, { color: 'rgb(230, 237, 243)' }],
        [calloutA, { color: 'rgb(104, 176, 255)' }],
        [outside, { color: 'rgb(0, 0, 0)', backgroundColor: 'rgb(13, 17, 23)' }],
      ]),
    );

    scanRichContent(document);

    expect(transparentDark.getAttribute('data-oc-fix')).toBe('light');
    expect(passingRed.hasAttribute('data-oc-fix')).toBe(false);
    expect(calloutP.getAttribute('data-oc-fix')).toBe('dark');
    expect(calloutA.getAttribute('data-oc-fix-link')).toBe('dark');
    expect(calloutA.hasAttribute('data-oc-fix')).toBe(false);
    expect(outside.hasAttribute('data-oc-fix')).toBe(false);

    // Turning theming off clears all markers.
    document.documentElement.classList.remove('oc-themed');
    scanRichContent(document);
    expect(document.querySelectorAll('[data-oc-fix], [data-oc-fix-link]').length).toBe(0);
  });

  test('applies ancestor marker before measuring descendants so inherited color is re-classified', () => {
    document.documentElement.classList.add('oc-themed', 'oc-dark');
    document.body.innerHTML = `
      <div class="user_content">
        <p id="parent">Dark parent <span id="child">Yellow highlight</span></p>
      </div>
    `;
    const parent = document.getElementById('parent')!;
    const child = document.getElementById('child')!;

    vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element) => {
      if (el === document.body) {
        return { color: 'rgb(230, 237, 243)', backgroundColor: 'rgb(13, 17, 23)', display: 'block', visibility: 'visible' } as CSSStyleDeclaration;
      }
      if (el === parent) {
        return { color: 'rgb(0, 0, 0)', backgroundColor: 'rgba(0, 0, 0, 0)', display: 'block', visibility: 'visible' } as CSSStyleDeclaration;
      }
      if (el === child) {
        // Simulates browser inheritance: once parent gets data-oc-fix="light", child inherits light text.
        const inherited = parent.getAttribute('data-oc-fix') === 'light' ? 'rgb(230, 237, 243)' : 'rgb(0, 0, 0)';
        return { color: inherited, backgroundColor: 'rgb(255, 255, 0)', display: 'inline', visibility: 'visible' } as CSSStyleDeclaration;
      }
      return { color: 'rgb(230, 237, 243)', backgroundColor: 'rgba(0, 0, 0, 0)', display: 'block', visibility: 'visible' } as CSSStyleDeclaration;
    });

    scanRichContent(document);

    expect(parent.getAttribute('data-oc-fix')).toBe('light');
    expect(child.getAttribute('data-oc-fix')).toBe('dark');
  });

  test('startRichContent re-runs on theme changes and container mutations without looping', async () => {
    const midnight = resolveTheme(PRESETS.find((p) => p.id === 'preset:midnight')!);
    applyResolved(document, midnight);

    document.body.innerHTML = `<div class="user_content"><p id="p1">Hello</p></div>`;
    const p1 = document.getElementById('p1')!;
    const styleMap = new Map<Element, { color?: string; backgroundColor?: string }>([
      [document.body, { backgroundColor: 'rgb(13, 17, 23)' }],
      [p1, { color: 'rgb(0, 0, 0)' }],
    ]);
    stubComputedStyle(styleMap);

    let rafCallbacks: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

    const stop = startRichContent(document);
    expect(p1.getAttribute('data-oc-fix')).toBe('light');

    // Adding a new element inside .user_content schedules a single rAF scan.
    const p2 = document.createElement('p');
    p2.textContent = 'Injected dark text';
    styleMap.set(p2, { color: 'rgb(0, 0, 0)' });
    document.querySelector('.user_content')!.appendChild(p2);

    await Promise.resolve();
    expect(rafCallbacks.length).toBe(1);
    const run = rafCallbacks.shift()!;
    run(0);
    expect(p2.getAttribute('data-oc-fix')).toBe('light');

    // Setting data-oc-fix must not trigger another MutationObserver cycle.
    await Promise.resolve();
    expect(rafCallbacks.length).toBe(0);

    // Turning off theme via runtime clears markers on next rAF.
    applyResolved(document, null);
    expect(rafCallbacks.length).toBe(1);
    rafCallbacks.shift()!(0);
    expect(p1.hasAttribute('data-oc-fix')).toBe(false);
    expect(p2.hasAttribute('data-oc-fix')).toBe(false);

    stop();
    clearRichContent(document);
  });
});
