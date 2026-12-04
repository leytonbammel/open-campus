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

  type BackgroundResult =
    | { kind: 'color'; color: Rgba }
    | { kind: 'skip-bg-image' }
    | { kind: 'parse-error'; raw: string };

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

  let canvasCtx: CanvasRenderingContext2D | null | undefined;

  function getColorCanvasContext(): CanvasRenderingContext2D | null {
    if (canvasCtx !== undefined) return canvasCtx;
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    canvasCtx = canvas.getContext('2d', { willReadFrequently: true });
    return canvasCtx;
  }

  function parseCssColor(value: string): Rgba | null {
    const trimmed = value.trim().toLowerCase();
    if (!trimmed) return null;
    if (trimmed === 'transparent') {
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

    // Fallback: normalize any other valid CSS color (e.g. oklch, lab, display-p3, color-mix)
    // through a 1x1 2D canvas after verifying validity with CSS.supports so invalid strings
    // never silently fall through.
    if (typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('color', value)) {
      const ctx = getColorCanvasContext();
      if (ctx) {
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = value;
        ctx.fillRect(0, 0, 1, 1);
        const data = ctx.getImageData(0, 0, 1, 1).data;
        return {
          r: data[0]!,
          g: data[1]!,
          b: data[2]!,
          a: data[3]! / 255,
        };
      }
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

  function isZeroAreaPolygon(clipPath: string): boolean {
    const match = /^polygon\(\s*([^)]+)\s*\)$/i.exec(clipPath.trim());
    if (!match) return false;
    const rawParts = match[1]!.split(',').map((p) => p.trim()).filter(Boolean);
    if (rawParts.length === 0) return false;
    const vertices =
      rawParts[0] === 'nonzero' || rawParts[0] === 'evenodd' ? rawParts.slice(1) : rawParts;
    if (vertices.length === 0) return false;
    // Only skip degenerate zero-point polygons like MediaElement's `.mejs-offscreen`
    // (`polygon(0px 0px, 0px 0px, 0px 0px, 0px 0px)`), never visible polygons that merely
    // start at the origin.
    return vertices.every((v) => /^0(?:px|%|em|rem)?\s+0(?:px|%|em|rem)?$/i.test(v));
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
        isZeroAreaPolygon(cs.clipPath))
    ) {
      return true;
    }

    const overflowHidden = cs.overflow === 'hidden' || cs.overflowX === 'hidden';
    if (overflowHidden) {
      // Standard 1x1 visually-hidden / screenreader-only box (e.g. `.screenreader-only`).
      const rect = el.getBoundingClientRect();
      if (rect.width <= 1 && rect.height <= 1) return true;

      // Off-screen text-indent image-replacement / screenreader hiding pattern
      // (e.g. Canvas `.hide-text`, which sets `text-indent: -119988px; overflow: hidden`).
      const textIndent = Number.parseFloat(cs.textIndent);
      if (!Number.isNaN(textIndent) && Math.abs(textIndent) >= 999) return true;
    }

    return false;
  }

  function isVisible(el: Element): boolean {
    const selfRect = el.getBoundingClientRect();
    if (selfRect.width <= 0 || selfRect.height <= 0) return false;

    const selfStyle = window.getComputedStyle(el);
    // Skip zero-pixel text (rendered at 0px height/width for whitespace or icon-only controls).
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

  function resolveBackground(el: Element): BackgroundResult {
    const layers: Rgba[] = [];
    let node: Element | null = el;

    while (node) {
      const cs = window.getComputedStyle(node);
      if (cs.backgroundImage && cs.backgroundImage !== 'none') {
        return { kind: 'skip-bg-image' };
      }
      const bg = parseCssColor(cs.backgroundColor);
      if (!bg) {
        return { kind: 'parse-error', raw: cs.backgroundColor };
      }
      if (bg.a > 0) {
        layers.push(bg);
        if (bg.a >= 0.999) break;
      }
      node = node.parentElement;
    }

    let resolved: Rgba = { r: 255, g: 255, b: 255, a: 1 };
    for (let i = layers.length - 1; i >= 0; i--) {
      resolved = blendOver(layers[i]!, resolved);
    }
    return { kind: 'color', color: resolved };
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

    const bgResult = resolveBackground(el);
    if (bgResult.kind === 'skip-bg-image') continue;
    if (bgResult.kind === 'parse-error') {
      failures.push({
        selector: shortSelector(el),
        ratio: 0,
        text: `[unparseable background color: ${bgResult.raw}] ${trimmed.slice(0, 40)}`,
      });
      continue;
    }

    const fgColorStr = window.getComputedStyle(el).color;
    const fgRaw = parseCssColor(fgColorStr);
    if (!fgRaw) {
      failures.push({
        selector: shortSelector(el),
        ratio: 0,
        text: `[unparseable text color: ${fgColorStr}] ${trimmed.slice(0, 40)}`,
      });
      continue;
    }

    const fg = fgRaw.a < 1 ? blendOver(fgRaw, bgResult.color) : fgRaw;
    const ratio = contrastRatio(fg, bgResult.color);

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
