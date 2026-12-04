import type { PageType } from '../canvas/detect';

const GRAY_PIXEL_DATA_URI =
  'data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%221%22%20height%3D%221%22%3E%3Crect%20width%3D%221%22%20height%3D%221%22%20fill%3D%22%23888888%22%2F%3E%3C%2Fsvg%3E';

const REMOVE_SELECTOR = [
  'script',
  'noscript',
  'template',
  'input[name="authenticity_token"]',
  '[data-oc-dev-capture]',
].join(', ');

const ALLOWLISTED_ATTRS = new Set([
  // Structural HTML attributes
  'class',
  'id',
  'role',
  'type',
  'rel',
  'dir',
  'lang',
  'tabindex',
  'width',
  'height',
  'hidden',
  'disabled',
  'checked',
  'selected',
  'colspan',
  'rowspan',
  'for',
  'media',
  'data-testid',
  'span',
  'start',
  'reversed',
  'rows',
  'cols',
  'size',
  'target',
  'scope',
  'headers',
  'align',
  'valign',
  'nowrap',
  // Boolean / state ARIA attributes
  'aria-hidden',
  'aria-expanded',
  'aria-selected',
  'aria-current',
  'aria-disabled',
  'aria-checked',
  'aria-pressed',
  'aria-haspopup',
  'aria-controls',
  'aria-labelledby',
  'aria-describedby',
  'aria-live',
  'aria-modal',
  'aria-level',
  'aria-orientation',
  'aria-invalid',
  'aria-sort',
  'aria-busy',
  'aria-required',
  'aria-readonly',
  'aria-multiselectable',
  'aria-posinset',
  'aria-setsize',
  'aria-colcount',
  'aria-rowcount',
  'aria-colindex',
  'aria-rowindex',
  // SVG geometry / presentation attributes
  'd',
  'viewbox',
  'fill',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-miterlimit',
  'fill-opacity',
  'stroke-opacity',
  'stop-color',
  'stop-opacity',
  'offset',
  'gradientunits',
  'gradienttransform',
  'spreadmethod',
  'clip-path',
  'clippathunits',
  'mask',
  'filter',
  'font-size',
  'font-weight',
  'text-anchor',
  'dominant-baseline',
  'focusable',
  'version',
  'transform',
  'x',
  'y',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'points',
  'x1',
  'y1',
  'x2',
  'y2',
  'xmlns',
  'xmlns:xlink',
  'preserveaspectratio',
  'fill-rule',
  'clip-rule',
  'opacity',
]);

const FORM_FIELD_TAGS = new Set([
  'INPUT',
  'SELECT',
  'TEXTAREA',
  'BUTTON',
  'FIELDSET',
  'OUTPUT',
  'FORM',
]);

const MEDIA_EMBED_TAGS = new Set([
  'IFRAME',
  'VIDEO',
  'AUDIO',
  'SOURCE',
  'TRACK',
  'EMBED',
  'OBJECT',
]);

const CSS_URL_RE =
  /url\(\s*(?:"((?:[^"\\\n]|\\[\s\S])*)"|'((?:[^'\\\n]|\\[\s\S])*)'|([^\s'"()]*))\s*\)/gi;
/** Canvas paths that serve user-uploaded files, avatars and thumbnails. */
const USER_CONTENT_PATH_RE =
  /^\/(?:images\/(?:thumbnails|users)(?:\/|$)|users\/|files\/|(?:courses|groups|accounts)\/[^/]+\/files(?:\/|$))/i;
/** data: URLs longer than this are treated as images rather than small icons and dropped. */
const MAX_DATA_URL_LENGTH = 2048;
const CSS_CONTENT_PROP_RE = /(^|[{;\s])content\s*:/gi;
const CSS_ESCAPE_RE = /\\(?:[0-9a-fA-F]{1,6}[ \t\n]?|[\s\S])/g;
const INLINE_STYLE_URL_RE = /url\(\s*(?:'[^']*'|"[^"]*"|[^)]*)\s*\)/gi;
const IMAGE_SET_START_RE = /(?:-webkit-)?image-set\(/gi;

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
  return css.replace(
    CSS_URL_RE,
    (match, dq: string | undefined, sq: string | undefined, bare: string | undefined) => {
      const quote = dq !== undefined ? '"' : sq !== undefined ? "'" : '';
      const trimmed = (dq ?? sq ?? bare ?? '').trim();
      if (!trimmed || trimmed.startsWith('#') || /^about:/i.test(trimmed)) {
        return match;
      }
      if (/^blob:/i.test(trimmed)) {
        return 'none';
      }
      if (/^data:/i.test(trimmed)) {
        return trimmed.length > MAX_DATA_URL_LENGTH ? 'none' : match;
      }
      const resolved = resolveUrl(trimmed, stylesheetUrl);
      if (!resolved) {
        return match;
      }
      if (USER_CONTENT_PATH_RE.test(new URL(resolved).pathname)) {
        return 'none';
      }
      return `url(${quote}${resolved}${quote})`;
    },
  );
}

/** Removes CSS comments, leaving string contents untouched. */
function stripCssComments(css: string): string {
  let result = '';
  let i = 0;
  while (i < css.length) {
    const ch = css[i]!;
    if (ch === '"' || ch === "'") {
      const end = findStringEnd(css, i);
      result += css.slice(i, end);
      i = end;
    } else if (ch === '/' && css[i + 1] === '*') {
      const close = css.indexOf('*/', i + 2);
      i = close === -1 ? css.length : close + 2;
    } else {
      result += ch;
      i++;
    }
  }
  return result;
}

/** Returns the index just past the string literal that opens at `start`. */
function findStringEnd(css: string, start: number): number {
  const quote = css[start];
  let i = start + 1;
  while (i < css.length) {
    const ch = css[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    i++;
    if (ch === quote || ch === '\n') break;
  }
  return Math.min(i, css.length);
}

/** Scrambles a CSS string body, keeping empty, single-character and escape-only values. */
function scrambleCssString(body: string): string {
  if (Array.from(body).length <= 1) return body;
  let result = '';
  let cursor = 0;
  CSS_ESCAPE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = CSS_ESCAPE_RE.exec(body)) !== null) {
    result += scrambleText(body.slice(cursor, match.index)) + match[0];
    cursor = match.index + match[0].length;
  }
  return result + scrambleText(body.slice(cursor));
}

/** Scrambles text in string values of `content:` declarations so labels cannot leak. */
function scrambleContentStrings(css: string): string {
  let result = '';
  let cursor = 0;
  CSS_CONTENT_PROP_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = CSS_CONTENT_PROP_RE.exec(css)) !== null) {
    const valueStart = match.index + match[0].length;
    if (valueStart <= cursor) continue;

    let value = '';
    let i = valueStart;
    let isDeclaration = true;
    while (i < css.length) {
      const ch = css[i]!;
      if (ch === ';' || ch === '}') break;
      if (ch === '{') {
        isDeclaration = false;
        break;
      }
      if (ch === '"' || ch === "'") {
        const end = findStringEnd(css, i);
        const closed = css[end - 1] === ch && end - 1 > i;
        const body = css.slice(i + 1, closed ? end - 1 : end);
        value += ch + scrambleCssString(body) + (closed ? ch : '');
        i = end;
        continue;
      }
      value += ch;
      i++;
    }
    if (!isDeclaration) continue;

    result += css.slice(cursor, valueStart) + value;
    cursor = i;
    CSS_CONTENT_PROP_RE.lastIndex = i;
  }
  return result + css.slice(cursor);
}

/**
 * Privacy-scrubs captured CSS: drops comments, resolves url()s against `stylesheetUrl`
 * (replacing user-content and large data/blob URLs with `none`), and scrambles `content:` text.
 */
function sanitizeCss(css: string, stylesheetUrl: string): string {
  return scrambleContentStrings(rewriteCssUrls(stripCssComments(css), stylesheetUrl));
}

/** Serializes a stylesheet's CSSOM rules, or returns null when they cannot be read. */
function serializeSheet(sheet: CSSStyleSheet | null | undefined): string | null {
  if (!sheet) return null;
  try {
    return Array.from(sheet.cssRules, (rule) => rule.cssText).join('\n');
  } catch {
    return null;
  }
}

/** Absolute href → serialized CSSOM rules, for linked stylesheets with readable, non-empty rules. */
function collectLinkedSheetRules(doc: Document, baseUrl: string): Map<string, string> {
  const rulesByHref = new Map<string, string>();
  for (const link of Array.from(doc.querySelectorAll<HTMLLinkElement>('link[rel~="stylesheet"]'))) {
    const href = link.getAttribute('href');
    const absoluteHref = href ? resolveUrl(href, baseUrl) : null;
    if (!absoluteHref || rulesByHref.has(absoluteHref)) continue;
    const serialized = serializeSheet(link.sheet);
    if (serialized) {
      rulesByHref.set(absoluteHref, serialized);
    }
  }
  return rulesByHref;
}

function stripImageSet(style: string): string {
  let result = '';
  let cursor = 0;
  IMAGE_SET_START_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = IMAGE_SET_START_RE.exec(style)) !== null) {
    if (match.index < cursor) continue;
    result += style.slice(cursor, match.index);

    let i = match.index + match[0].length;
    let depth = 1;
    let quote: string | null = null;
    while (i < style.length && depth > 0) {
      const ch = style[i];
      if (quote) {
        if (ch === '\\') {
          i += 2;
          continue;
        }
        if (ch === quote) quote = null;
      } else if (ch === "'" || ch === '"') {
        quote = ch;
      } else if (ch === '(') {
        depth++;
      } else if (ch === ')') {
        depth--;
      }
      i++;
    }

    result += 'none';
    cursor = i;
    IMAGE_SET_START_RE.lastIndex = cursor;
  }

  return result + style.slice(cursor);
}

function sanitizeInlineStyle(style: string): string {
  return stripImageSet(style).replace(INLINE_STYLE_URL_RE, 'none');
}

const SAME_DOC_FRAGMENT_RE = /^#[A-Za-z][\w:.-]*$/;

function sanitizeHref(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (SAME_DOC_FRAGMENT_RE.test(trimmed)) {
    return trimmed;
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    if (!/^https?:/i.test(trimmed)) {
      return '#';
    }
    return trimmed.split(/[?#]/, 1)[0] ?? '#';
  }
  const stripped = trimmed.split(/[?#]/, 1)[0] ?? '';
  return stripped || '#';
}

function walkAndSanitizeNodes(node: Node): void {
  if (node.nodeType === 8 /* COMMENT_NODE */) {
    node.parentNode?.removeChild(node);
    return;
  }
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
  let child = node.firstChild;
  while (child !== null) {
    const next = child.nextSibling;
    walkAndSanitizeNodes(child);
    child = next;
  }
}

function isAllowedMeta(el: Element): boolean {
  return (
    el.hasAttribute('charset') ||
    el.getAttribute('name')?.toLowerCase() === 'viewport'
  );
}

function isStylesheetLink(el: Element): boolean {
  if (el.tagName.toUpperCase() !== 'LINK') return false;
  const relTokens = (el.getAttribute('rel') ?? '').toLowerCase().split(/\s+/);
  return relTokens.includes('stylesheet');
}

function sanitizeElementAttributes(el: Element, baseUrl: string): void {
  const tag = el.tagName.toUpperCase();
  const isViewportOrCharsetMeta = tag === 'META' && isAllowedMeta(el);
  const isKeptStylesheet = isStylesheetLink(el);

  for (const attr of Array.from(el.attributes)) {
    const name = attr.name;
    const lower = name.toLowerCase();

    if (lower === 'srcdoc') {
      el.removeAttribute(name);
      continue;
    }

    if (lower.startsWith('data-')) {
      const trimmed = attr.value.trimStart();
      if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
        el.removeAttribute(name);
        continue;
      }
    }

    if (isViewportOrCharsetMeta && (lower === 'charset' || lower === 'name' || lower === 'content')) {
      continue;
    }

    if (tag === 'IMG' && (lower === 'src' || lower === 'srcset')) {
      el.setAttribute(name, GRAY_PIXEL_DATA_URI);
      continue;
    }

    if ((tag === 'IMAGE' || tag === 'FEIMAGE') && (lower === 'href' || lower === 'xlink:href')) {
      el.setAttribute(name, GRAY_PIXEL_DATA_URI);
      continue;
    }

    if (tag === 'SOURCE' && lower === 'srcset') {
      el.setAttribute(name, GRAY_PIXEL_DATA_URI);
      continue;
    }

    if (MEDIA_EMBED_TAGS.has(tag) && (lower === 'src' || lower === 'poster' || lower === 'data')) {
      el.setAttribute(name, 'about:blank');
      continue;
    }

    if (isKeptStylesheet && lower === 'href') {
      const absolute = resolveUrl(attr.value, baseUrl);
      el.setAttribute(name, absolute ?? attr.value);
      continue;
    }

    if (lower === 'href' || lower === 'xlink:href') {
      el.setAttribute(name, sanitizeHref(attr.value));
      continue;
    }

    if (lower === 'style') {
      el.setAttribute(name, sanitizeInlineStyle(attr.value));
      continue;
    }

    if (lower === 'name' && FORM_FIELD_TAGS.has(tag)) {
      continue;
    }

    if (ALLOWLISTED_ATTRS.has(lower)) {
      continue;
    }

    el.setAttribute(name, scrambleText(attr.value));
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

  // Clone and source <style> elements correspond by document order until anything is removed.
  // CSS-in-JS libraries (Emotion) insert rules via the CSSOM, leaving textContent empty or stale.
  const sourceStyles = Array.from(doc.querySelectorAll('style'));
  const cloneStyles = Array.from(clone.querySelectorAll('style'));
  cloneStyles.forEach((cloneStyle, i) => {
    const source = sourceStyles.length === cloneStyles.length ? sourceStyles[i] : undefined;
    const text = cloneStyle.textContent ?? '';
    const serialized = source ? serializeSheet(source.sheet) : null;
    const css = serialized !== null && serialized !== text ? serialized : text;
    cloneStyle.textContent = sanitizeCss(css, baseUrl);
  });
  const linkedSheetRules = collectLinkedSheetRules(doc, baseUrl);

  for (const el of Array.from(clone.querySelectorAll(REMOVE_SELECTOR))) {
    el.remove();
  }

  for (const meta of Array.from(clone.querySelectorAll('meta'))) {
    if (!isAllowedMeta(meta)) {
      meta.remove();
    }
  }

  for (const link of Array.from(clone.querySelectorAll('link[rel~="stylesheet"]'))) {
    const relTokens = (link.getAttribute('rel') ?? '').toLowerCase().split(/\s+/);
    if (relTokens.includes('alternate') || link.hasAttribute('disabled')) {
      link.remove();
      continue;
    }

    const href = link.getAttribute('href');
    if (!href) continue;
    const absoluteHref = resolveUrl(href, baseUrl);
    if (!absoluteHref) continue;
    const css = cssByHref.get(absoluteHref) ?? linkedSheetRules.get(absoluteHref);
    if (css === undefined) continue;

    const styleEl = doc.createElement('style');
    const media = link.getAttribute('media');
    if (media) {
      styleEl.setAttribute('media', media);
    }
    styleEl.textContent = sanitizeCss(css, absoluteHref);
    link.replaceWith(styleEl);
  }

  sanitizeElementAttributes(clone, baseUrl);
  for (const el of Array.from(clone.querySelectorAll('*'))) {
    sanitizeElementAttributes(el, baseUrl);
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

  for (const sheet of doc.adoptedStyleSheets ?? []) {
    const serialized = serializeSheet(sheet);
    if (!serialized) continue;
    const styleEl = doc.createElement('style');
    const media = sheet.media?.mediaText;
    if (media) {
      styleEl.setAttribute('media', media);
    }
    styleEl.textContent = sanitizeCss(serialized, baseUrl);
    head.append(styleEl);
  }

  walkAndSanitizeNodes(clone);

  return `<!DOCTYPE html>\n${clone.outerHTML}`;
}

/** Formats the download filename for a captured Canvas page. */
export function captureFilename(type: PageType, trayOpen: boolean): string {
  return `canvas-${type}${trayOpen ? '-tray' : ''}.html`;
}
