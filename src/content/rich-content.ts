import { onResolvedChange } from './theme-runtime';

export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

export type RichContentFix = 'light' | 'dark' | 'black' | 'white' | null;

export interface CandidateColors {
  light: Rgba;
  dark: Rgba;
}

export const RICH_CONTENT_CONTAINERS =
  '.user_content, .show-content, .syllabus_content, #course_syllabus, .ic-announcement-row__content, .ic-discussion-row__content';

/**
 * Self-contained factory for rich-content contrast scanning so production code, unit tests,
 * and Playwright visual harness execute the exact same implementation without duplication.
 */
export function createRichContentCore() {
  const MIN_RATIO = 4.5;
  const FIX_ATTR = 'data-oc-fix';
  const FIX_LINK_ATTR = 'data-oc-fix-link';
  const CONTAINER_SELECTOR =
    '.user_content, .show-content, .syllabus_content, #course_syllabus, .ic-announcement-row__content, .ic-discussion-row__content';

  const SKIP_TAGS = new Set([
    'SCRIPT',
    'STYLE',
    'NOSCRIPT',
    'TEMPLATE',
    'SVG',
    'IMG',
    'VIDEO',
    'PICTURE',
    'AUDIO',
    'CANVAS',
    'IFRAME',
    'OPTION',
  ]);

  const DEFAULT_TEXT_CANDIDATES: CandidateColors = {
    light: { r: 245, g: 247, b: 250, a: 1 }, // #f5f7fa
    dark: { r: 31, g: 35, b: 40, a: 1 }, // #1f2328
  };
  const DEFAULT_LINK_CANDIDATES: CandidateColors = {
    light: { r: 138, g: 180, b: 248, a: 1 }, // #8ab4f8
    dark: { r: 11, g: 92, b: 173, a: 1 }, // #0b5cad
  };

  function parseCssColor(value: string): Rgba | null {
    const trimmed = value.trim().toLowerCase();
    if (!trimmed) return null;
    if (trimmed === 'transparent') {
      return { r: 0, g: 0, b: 0, a: 0 };
    }

    const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(trimmed);
    if (hexMatch) {
      const hex = hexMatch[1]!;
      if (hex.length === 3) {
        return {
          r: Number.parseInt(hex[0]! + hex[0]!, 16),
          g: Number.parseInt(hex[1]! + hex[1]!, 16),
          b: Number.parseInt(hex[2]! + hex[2]!, 16),
          a: 1,
        };
      }
      return {
        r: Number.parseInt(hex.slice(0, 2), 16),
        g: Number.parseInt(hex.slice(2, 4), 16),
        b: Number.parseInt(hex.slice(4, 6), 16),
        a: 1,
      };
    }

    const rgbMatch = /^rgba?\(\s*([^)]+)\s*\)$/.exec(trimmed);
    if (rgbMatch) {
      const inner = rgbMatch[1]!.replace(/\s*\/\s*/, ' ');
      const parts = inner.split(/[\s,]+/).filter(Boolean);
      if (parts.length < 3) return null;
      const r = Number.parseFloat(parts[0]!);
      const g = Number.parseFloat(parts[1]!);
      const b = Number.parseFloat(parts[2]!);
      const a = parts[3] !== undefined ? Number.parseFloat(parts[3]) : 1;
      if ([r, g, b, a].some(Number.isNaN)) return null;
      return { r, g, b, a: Math.min(1, Math.max(0, a)) };
    }

    const srgbMatch = /^color\(\s*srgb\s+([^)]+)\s*\)$/.exec(trimmed);
    if (srgbMatch) {
      const inner = srgbMatch[1]!.replace(/\s*\/\s*/, ' ');
      const parts = inner.split(/[\s,]+/).filter(Boolean);
      if (parts.length < 3) return null;
      const r = Number.parseFloat(parts[0]!) * 255;
      const g = Number.parseFloat(parts[1]!) * 255;
      const b = Number.parseFloat(parts[2]!) * 255;
      const a = parts[3] !== undefined ? Number.parseFloat(parts[3]) : 1;
      if ([r, g, b, a].some(Number.isNaN)) return null;
      return { r, g, b, a: Math.min(1, Math.max(0, a)) };
    }

    return null;
  }

  function linearize(channel: number): number {
    const s = Math.min(255, Math.max(0, channel)) / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  }

  function relativeLuminance(r: number, g: number, b: number): number {
    return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
  }

  function contrastRatio(fg: Rgba, bg: Rgba): number {
    const l1 = relativeLuminance(fg.r, fg.g, fg.b);
    const l2 = relativeLuminance(bg.r, bg.g, bg.b);
    const lighter = Math.max(l1, l2);
    const darker = Math.min(l1, l2);
    return (lighter + 0.05) / (darker + 0.05);
  }

  function blendOver(top: Rgba, bottom: Rgba): Rgba {
    const a = top.a;
    return {
      r: top.r * a + bottom.r * (1 - a),
      g: top.g * a + bottom.g * (1 - a),
      b: top.b * a + bottom.b * (1 - a),
      a: 1,
    };
  }

  /**
   * Classifies whether text with `textRgb` over `bgRgbStack` (innermost-first non-transparent
   * background layers) fails WCAG 4.5:1 contrast, returning:
   * - `'light'` or `'dark'` — whichever candidate color achieves the higher contrast ratio
   *   against the effective background, when that candidate reaches 4.5:1
   * - `'black'` or `'white'` — when neither candidate reaches 4.5:1 (mid-grey backgrounds),
   *   whichever pure color has the higher ratio
   * - `null` when contrast already meets >= 4.5:1
   */
  function classify(
    textRgb: Rgba,
    bgRgbStack: readonly Rgba[],
    candidates: CandidateColors = DEFAULT_TEXT_CANDIDATES,
  ): RichContentFix {
    let effectiveBg: Rgba = { r: 255, g: 255, b: 255, a: 1 };
    for (let i = bgRgbStack.length - 1; i >= 0; i--) {
      const layer = bgRgbStack[i]!;
      if (layer.a <= 0) continue;
      effectiveBg =
        layer.a >= 0.999 ? { r: layer.r, g: layer.g, b: layer.b, a: 1 } : blendOver(layer, effectiveBg);
    }

    const effectiveFg = textRgb.a < 1 ? blendOver(textRgb, effectiveBg) : textRgb;
    if (contrastRatio(effectiveFg, effectiveBg) >= MIN_RATIO) {
      return null;
    }

    const lightRatio = contrastRatio(candidates.light, effectiveBg);
    const darkRatio = contrastRatio(candidates.dark, effectiveBg);
    if (Math.max(lightRatio, darkRatio) >= MIN_RATIO) {
      return lightRatio >= darkRatio ? 'light' : 'dark';
    }
    const whiteRatio = contrastRatio({ r: 255, g: 255, b: 255, a: 1 }, effectiveBg);
    const blackRatio = contrastRatio({ r: 0, g: 0, b: 0, a: 1 }, effectiveBg);
    return whiteRatio >= blackRatio ? 'white' : 'black';
  }

  function hasDirectNonEmptyText(el: Element): boolean {
    for (const child of el.childNodes) {
      if (child.nodeType === 3 && child.nodeValue && child.nodeValue.trim().length > 0) {
        return true;
      }
    }
    return false;
  }

  function clearRichContent(doc: Document): void {
    for (const el of doc.querySelectorAll(`[${FIX_ATTR}], [${FIX_LINK_ATTR}]`)) {
      el.removeAttribute(FIX_ATTR);
      el.removeAttribute(FIX_LINK_ATTR);
    }
  }

  function scanRichContent(doc: Document): void {
    const root = doc.documentElement;
    if (!root || !root.classList.contains('oc-themed')) {
      clearRichContent(doc);
      return;
    }

    const view = doc.defaultView;
    if (!view || typeof view.getComputedStyle !== 'function') return;

    const containers = Array.from(doc.querySelectorAll(CONTAINER_SELECTOR));
    if (containers.length === 0) return;

    // Clear existing markers before reading computed colors so previously-fixed elements
    // are measured against their natural/author colors after a theme change.
    clearRichContent(doc);

    const rootStyle = view.getComputedStyle(root);
    const readVarColor = (name: string, fallback: Rgba): Rgba => {
      if (typeof rootStyle.getPropertyValue !== 'function') return fallback;
      return parseCssColor(rootStyle.getPropertyValue(name)) ?? fallback;
    };
    const textCandidates: CandidateColors = {
      light: readVarColor('--oc-fix-light', DEFAULT_TEXT_CANDIDATES.light),
      dark: readVarColor('--oc-fix-dark', DEFAULT_TEXT_CANDIDATES.dark),
    };
    const linkCandidates: CandidateColors = {
      light: readVarColor('--oc-fix-link-light', DEFAULT_LINK_CANDIDATES.light),
      dark: readVarColor('--oc-fix-link-dark', DEFAULT_LINK_CANDIDATES.dark),
    };

    const visited = new Set<Element>();

    const inspect = (el: Element): void => {
      if (visited.has(el)) return;
      visited.add(el);

      if (SKIP_TAGS.has(el.tagName)) return;
      if (el.closest('svg')) return;
      if (!hasDirectNonEmptyText(el)) return;

      const cs = view.getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') {
        return;
      }

      const textRgb = parseCssColor(cs.color);
      if (!textRgb) return;

      const bgStack: Rgba[] = [];
      let node: Element | null = el;
      while (node) {
        const ncs = node === el ? cs : view.getComputedStyle(node);
        const bg = parseCssColor(ncs.backgroundColor);
        if (bg && bg.a > 0) {
          bgStack.push(bg);
          if (bg.a >= 0.999) break;
        }
        node = node.parentElement;
      }

      const isLink = el.tagName === 'A' || el.closest('a') !== null;
      const fix = classify(textRgb, bgStack, isLink ? linkCandidates : textCandidates);
      if (fix !== null) {
        // Apply immediately in document order so descendants see the inherited fix color
        // when their own getComputedStyle() is measured.
        el.setAttribute(isLink ? FIX_LINK_ATTR : FIX_ATTR, fix);
      }
    };

    for (const container of containers) {
      inspect(container);
      for (const el of container.querySelectorAll('*')) {
        inspect(el);
      }
    }
  }

  return {
    parseCssColor,
    linearize,
    relativeLuminance,
    contrastRatio,
    blendOver,
    classify,
    scanRichContent,
    clearRichContent,
  };
}

const core = createRichContentCore();

export const { parseCssColor, classify, scanRichContent, clearRichContent } = core;

function mutationAffectsRichContent(mutations: readonly MutationRecord[]): boolean {
  for (const m of mutations) {
    const targetEl =
      m.target.nodeType === 1 ? (m.target as Element) : m.target.parentElement;
    if (targetEl && targetEl.closest(RICH_CONTENT_CONTAINERS)) {
      return true;
    }
    for (const node of m.addedNodes) {
      if (node.nodeType === 1) {
        const el = node as Element;
        if (el.matches(RICH_CONTENT_CONTAINERS) || el.querySelector(RICH_CONTENT_CONTAINERS)) {
          return true;
        }
      }
    }
  }
  return false;
}

export function startRichContent(doc: Document): () => void {
  const view = doc.defaultView;
  let stopped = false;
  let rafId: number | null = null;
  let observer: MutationObserver | null = null;

  const runScan = (): void => {
    rafId = null;
    if (stopped) return;
    scanRichContent(doc);
  };

  const schedule = (): void => {
    if (stopped || rafId !== null) return;
    if (view && typeof view.requestAnimationFrame === 'function') {
      rafId = view.requestAnimationFrame(runScan);
    } else {
      runScan();
    }
  };

  const attachObserver = (): void => {
    if (stopped || observer || !doc.body || typeof MutationObserver === 'undefined') return;
    observer = new MutationObserver((mutations) => {
      if (mutationAffectsRichContent(mutations)) {
        schedule();
      }
    });
    // Observe childList and characterData only (never attributes) so our own
    // data-oc-fix / data-oc-fix-link writes can never trigger a feedback loop.
    observer.observe(doc.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  };

  const onDomReady = (): void => {
    attachObserver();
    schedule();
  };

  const unsubTheme = onResolvedChange(() => {
    schedule();
  });

  if (doc.readyState === 'loading') {
    doc.addEventListener('DOMContentLoaded', onDomReady, { once: true });
  } else {
    attachObserver();
    scanRichContent(doc);
  }

  return () => {
    stopped = true;
    unsubTheme();
    doc.removeEventListener('DOMContentLoaded', onDomReady);
    observer?.disconnect();
    observer = null;
    if (rafId !== null && view && typeof view.cancelAnimationFrame === 'function') {
      view.cancelAnimationFrame(rafId);
      rafId = null;
    }
  };
}
