import type { PageType } from '../canvas/detect';

const GRAY_PIXEL_DATA_URI =
  'data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%221%22%20height%3D%221%22%3E%3Crect%20width%3D%221%22%20height%3D%221%22%20fill%3D%22%23888888%22%2F%3E%3C%2Fsvg%3E';

const SCRAMBLE_ATTRS = ['alt', 'title', 'aria-label', 'placeholder', 'value'] as const;

const REMOVE_SELECTOR = [
  'script',
  'noscript',
  'meta[name="csrf-token"]',
  'input[name="authenticity_token"]',
  '[data-oc-dev-capture]',
].join(', ');

const CSS_URL_RE = /url\(\s*(['"]?)([^'")]+?)\1\s*\)/gi;
const INLINE_STYLE_URL_RE = /url\(\s*(?:'[^']*'|"[^"]*"|[^)]*)\s*\)/gi;

/** Scrambles letters to x/X preserving case and digits to 0; leaves all other characters intact. */
export function scrambleText(s: string): string {
  return s.replace(/[\p{L}\d]/gu, (ch) => {
    if (/\d/.test(ch)) return '0';
    if (/\p{Lu}/u.test(ch)) return 'X';
    return 'x';
  });
}

function getDocumentBase(doc: Document): { baseUrl: string; origin: string } {
  const locOrigin = doc.location?.origin;
  if (locOrigin && locOrigin !== 'null') {
    return { baseUrl: doc.location.href, origin: locOrigin };
  }
  if (doc.baseURI) {
    try {
      const parsed = new URL(doc.baseURI);
      if (parsed.origin && parsed.origin !== 'null') {
        return { baseUrl: parsed.href, origin: parsed.origin };
      }
    } catch {
      // Fall through to fallback origin.
    }
  }
  return { baseUrl: 'https://canvas.invalid/', origin: 'https://canvas.invalid' };
}

function resolveUrl(href: string, baseUrl: string): string | null {
  try {
    return new URL(href, baseUrl).href;
  } catch {
    return null;
  }
}

function rewriteCssUrls(css: string, stylesheetUrl: string): string {
  return css.replace(CSS_URL_RE, (match, quote: string, rawUrl: string) => {
    const trimmed = rawUrl.trim();
    if (
      !trimmed ||
      trimmed.startsWith('#') ||
      /^(?:data|blob|about):/i.test(trimmed)
    ) {
      return match;
    }
    const resolved = resolveUrl(trimmed, stylesheetUrl);
    if (!resolved) {
      return match;
    }
    return `url(${quote}${resolved}${quote})`;
  });
}

function scrambleTextNodes(node: Node): void {
  if (node.nodeType === 3 /* TEXT_NODE */) {
    if (node.nodeValue) {
      node.nodeValue = scrambleText(node.nodeValue);
    }
    return;
  }
  if (node.nodeType === 1 /* ELEMENT_NODE */) {
    if ((node as Element).tagName.toUpperCase() === 'STYLE') {
      return;
    }
  }
  for (let child = node.firstChild; child !== null; child = child.nextSibling) {
    scrambleTextNodes(child);
  }
}

function sanitizeElementAttributes(el: Element): void {
  for (const attrName of SCRAMBLE_ATTRS) {
    const val = el.getAttribute(attrName);
    if (val !== null) {
      el.setAttribute(attrName, scrambleText(val));
    }
  }

  const toRemove: string[] = [];
  for (const attr of Array.from(el.attributes)) {
    if (attr.name.startsWith('data-')) {
      const trimmed = attr.value.trimStart();
      if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
        toRemove.push(attr.name);
      }
    }
  }
  for (const attrName of toRemove) {
    el.removeAttribute(attrName);
  }

  const style = el.getAttribute('style');
  if (style !== null && /url\(/i.test(style)) {
    el.setAttribute('style', style.replace(INLINE_STYLE_URL_RE, 'none'));
  }
}

/**
 * Returns a privacy-scrubbed HTML snapshot of `doc` without mutating `doc`.
 * Inlines fetched stylesheets from `cssByHref` keyed by absolute stylesheet URL.
 */
export function sanitizeDocument(
  doc: Document,
  cssByHref: Map<string, string>,
): string {
  const clone = doc.documentElement.cloneNode(true) as HTMLElement;
  const { baseUrl, origin } = getDocumentBase(doc);

  for (const el of Array.from(clone.querySelectorAll(REMOVE_SELECTOR))) {
    el.remove();
  }

  sanitizeElementAttributes(clone);
  for (const el of Array.from(clone.querySelectorAll('*'))) {
    sanitizeElementAttributes(el);
  }

  for (const img of Array.from(clone.querySelectorAll('img'))) {
    if (img.hasAttribute('src')) {
      img.setAttribute('src', GRAY_PIXEL_DATA_URI);
    }
    if (img.hasAttribute('srcset')) {
      img.setAttribute('srcset', GRAY_PIXEL_DATA_URI);
    }
  }
  for (const source of Array.from(clone.querySelectorAll('source[srcset]'))) {
    source.setAttribute('srcset', GRAY_PIXEL_DATA_URI);
  }

  for (const link of Array.from(clone.querySelectorAll('link[rel~="stylesheet"]'))) {
    const href = link.getAttribute('href');
    if (!href) continue;
    const absoluteHref = resolveUrl(href, baseUrl);
    if (!absoluteHref || !cssByHref.has(absoluteHref)) continue;

    const styleEl = doc.createElement('style');
    styleEl.textContent = rewriteCssUrls(cssByHref.get(absoluteHref)!, absoluteHref);
    link.replaceWith(styleEl);
  }

  let head = clone.querySelector('head');
  if (!head) {
    head = doc.createElement('head');
    clone.prepend(head);
  }
  for (const existingBase of Array.from(head.querySelectorAll('base'))) {
    existingBase.remove();
  }
  const baseEl = doc.createElement('base');
  baseEl.setAttribute('href', `${origin}/`);
  head.prepend(baseEl);

  scrambleTextNodes(clone);

  return `<!DOCTYPE html>\n${clone.outerHTML}`;
}

/** Formats the download filename for a captured Canvas page. */
export function captureFilename(type: PageType, trayOpen: boolean): string {
  return `canvas-${type}${trayOpen ? '-tray' : ''}.html`;
}
