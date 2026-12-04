export interface LowContrastEntry {
  selector: string;
  ratio: number;
  text: string;
}

/**
 * Runs inside the browser page via `page.evaluate(findLowContrastText, minRatio)`.
 * Must remain self-contained (all helpers declared inside) because Playwright
 * serializes only this function's source into the page context.
 */
export function findLowContrastText(minRatio: number): LowContrastEntry[] {
  interface Rgba {
    r: number;
    g: number;
    b: number;
    a: number;
  }

  const SKIP_TAGS = new Set([
    'SCRIPT',
    'STYLE',
    'NOSCRIPT',
    'TEMPLATE',
    'TITLE',
    'HEAD',
    'META',
    'LINK',
    'OPTION',
  ]);

  function parseCssColor(value: string): Rgba | null {
    const trimmed = value.trim().toLowerCase();
    if (!trimmed || trimmed === 'transparent') {
      return { r: 0, g: 0, b: 0, a: 0 };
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

  function isClippedScreenReaderOnly(el: Element, cs: CSSStyleDeclaration): boolean {
    if (cs.clip) {
      const clipMatch = /^rect\(\s*([-\d.]+)px,?\s*([-\d.]+)px,?\s*([-\d.]+)px,?\s*([-\d.]+)px\s*\)$/.exec(
        cs.clip.trim(),
      );
      if (clipMatch) {
        const top = Number.parseFloat(clipMatch[1]!);
        const right = Number.parseFloat(clipMatch[2]!);
        const bottom = Number.parseFloat(clipMatch[3]!);
        const left = Number.parseFloat(clipMatch[4]!);
        if (right - left <= 1 || bottom - top <= 1) return true;
      }
    }

    if (
      cs.clipPath &&
      (cs.clipPath.startsWith('inset(50%)') ||
        cs.clipPath.startsWith('inset(100%)') ||
        cs.clipPath.startsWith('polygon(0px 0'))
    ) {
      return true;
    }

    const overflowHidden = cs.overflow === 'hidden' || cs.overflowX === 'hidden';
    if (overflowHidden) {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 1 && rect.height <= 1) return true;
      const textIndent = Number.parseFloat(cs.textIndent);
      if (!Number.isNaN(textIndent) && Math.abs(textIndent) >= 999) return true;
    }

    return false;
  }

  function isVisible(el: Element): boolean {
    const selfRect = el.getBoundingClientRect();
    if (selfRect.width <= 0 || selfRect.height <= 0) return false;

    const selfStyle = window.getComputedStyle(el);
    if (Number.parseFloat(selfStyle.fontSize) <= 0) return false;

    let node: Element | null = el;
    while (node) {
      const cs = node === el ? selfStyle : window.getComputedStyle(node);
      if (cs.display === 'none') return false;
      if (cs.visibility === 'hidden' || cs.visibility === 'collapse') return false;
      if (Number.parseFloat(cs.opacity) === 0) return false;
      if (isClippedScreenReaderOnly(node, cs)) return false;
      node = node.parentElement;
    }

    return true;
  }

  function resolveBackground(el: Element): Rgba | 'skip-bg-image' {
    const layers: Rgba[] = [];
    let node: Element | null = el;

    while (node) {
      const cs = window.getComputedStyle(node);
      if (cs.backgroundImage && cs.backgroundImage !== 'none') {
        return 'skip-bg-image';
      }
      const bg = parseCssColor(cs.backgroundColor);
      if (bg && bg.a > 0) {
        layers.push(bg);
        if (bg.a >= 0.999) break;
      }
      node = node.parentElement;
    }

    let resolved: Rgba = { r: 255, g: 255, b: 255, a: 1 };
    for (let i = layers.length - 1; i >= 0; i--) {
      resolved = blendOver(layers[i]!, resolved);
    }
    return resolved;
  }

  function shortSelector(el: Element): string {
    const parts: string[] = [];
    let node: Element | null = el;
    while (node && node !== document.body && parts.length < 4) {
      const tag = node.tagName.toLowerCase();
      if (node.id) {
        parts.unshift(`${tag}#${node.id}`);
        break;
      }
      const classes = Array.from(node.classList).slice(0, 2);
      const cls = classes.length > 0 ? `.${classes.join('.')}` : '';
      parts.unshift(`${tag}${cls}`);
      node = node.parentElement;
    }
    return parts.join(' > ');
  }

  if (!document.body) return [];

  const failures: LowContrastEntry[] = [];
  const elements = document.body.querySelectorAll('*');

  for (const el of elements) {
    if (SKIP_TAGS.has(el.tagName)) continue;

    let directText = '';
    for (const child of el.childNodes) {
      if (child.nodeType === Node.TEXT_NODE && child.nodeValue) {
        directText += child.nodeValue;
      }
    }
    const trimmed = directText.replace(/\s+/g, ' ').trim();
    if (!trimmed) continue;

    if (!isVisible(el)) continue;

    const bg = resolveBackground(el);
    if (bg === 'skip-bg-image') continue;

    const fgRaw = parseCssColor(window.getComputedStyle(el).color);
    if (!fgRaw || fgRaw.a === 0) continue;

    const fg = fgRaw.a < 1 ? blendOver(fgRaw, bg) : fgRaw;
    const ratio = contrastRatio(fg, bg);

    if (ratio < minRatio) {
      failures.push({
        selector: shortSelector(el),
        ratio: Math.round(ratio * 100) / 100,
        text: trimmed.slice(0, 60),
      });
    }
  }

  return failures;
}
