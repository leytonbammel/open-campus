/** Scrambles letters to x/X preserving case and digits to 0; leaves all other characters intact. */
export function scrambleText(s: string): string {
  return s.replace(/[\p{L}\d]/gu, (ch) => {
    if (/\d/.test(ch)) return '0';
    if (/\p{Lu}/u.test(ch)) return 'X';
    return 'x';
  });
}

export interface CssSanitizeOptions {
  /** URL that relative url()s resolve against (the stylesheet's URL, or the page's). */
  baseUrl: string;
  /**
   * Allowlist mode, for CSS generated at runtime (`<style>` CSSOM, adoptedStyleSheets): keep only
   * small data: URLs and static-asset paths on the page origin or on a host that served a linked
   * stylesheet. Otherwise (fetched static bundles) any URL outside the user-content denylist is kept.
   */
  strict: boolean;
  pageOrigin: string;
  /** Origins (other than the page's) that served the page's linked stylesheets, e.g. the Canvas CDN. */
  stylesheetOrigins: ReadonlySet<string>;
}

/** Canvas paths that serve user-uploaded files, avatars and thumbnails. */
const USER_CONTENT_PATH_RE =
  /^\/(?:images\/(?:thumbnails|users)(?:\/|$)|users\/|files\/|(?:courses|groups|accounts)\/[^/]+\/files(?:\/|$))/i;
/** Paths that hold static assets in strict mode, on the page or a stylesheet origin (user-content subpaths are denied first). */
const STATIC_ASSET_PATH_RE = /^\/(?:dist|fonts|images)\//i;
/** In strict mode, data: URLs longer than this are treated as images rather than small icons. */
const MAX_DATA_URL_LENGTH = 2048;
/** Properties whose string values are rendered text and may carry names or labels. */
const TEXT_STRING_PROPS = new Set(['content', 'quotes', 'list-style-type', 'list-style']);
/** Functions whose direct string arguments are URLs. */
const URL_STRING_FUNCTIONS = new Set(['url', 'src', 'image-set', '-webkit-image-set']);
const URL_TOKEN_RE =
  /url\(\s*(?:"((?:[^"\\\n]|\\[\s\S])*)"|'((?:[^'\\\n]|\\[\s\S])*)'|((?:[^\s'"()\\]|\\[0-9a-fA-F]{1,6}[ \t\n\r\f]?|\\[\s\S])*))\s*\)/iy;
const CSS_ESCAPE_RE = /\\(?:([0-9a-fA-F]{1,6})[ \t\n\r\f]?|(\r\n|[\n\r\f])|([\s\S]))/g;
const SINGLE_ESCAPE_RE = /^\\(?:[0-9a-fA-F]{1,6}[ \t\n\r\f]?|[^\n\r\f0-9a-fA-F])$/;

function decodeCssEscapes(s: string): string {
  return s.replace(CSS_ESCAPE_RE, (_m, hex: string | undefined, newline: string | undefined, ch: string | undefined) => {
    if (hex) {
      const cp = parseInt(hex, 16);
      return cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff) ? '�' : String.fromCodePoint(cp);
    }
    if (newline) return '';
    return ch ?? '';
  });
}

function quoteCssString(s: string, quote: string): string {
  let body = '';
  for (const ch of s) {
    if (ch === '\\' || ch === quote) body += `\\${ch}`;
    else if (/[\0-\x1f\x7f]/.test(ch)) body += `\\${ch.codePointAt(0)!.toString(16)} `;
    else body += ch;
  }
  return quote + body + quote;
}

/** Decodes each valid %XX sequence on its own, so one malformed escape cannot hide the rest. */
function percentDecode(s: string): string {
  return s.replace(/%([0-9a-fA-F]{2})/g, (_m, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

/**
 * Classifies a url()/image-set()/@import reference (still CSS-escaped).
 * Returns 'keep' to leave the original text, 'none' to drop it, or the absolute URL to emit.
 */
function classifyUrl(raw: string, opts: CssSanitizeOptions): 'keep' | 'none' | string {
  const ref = decodeCssEscapes(raw).trim();
  if (!ref || ref.startsWith('#')) return 'keep';
  if (/^blob:/i.test(ref)) return 'none';
  if (/^data:/i.test(ref)) {
    return opts.strict && ref.length > MAX_DATA_URL_LENGTH ? 'none' : 'keep';
  }

  let url: URL;
  try {
    url = new URL(ref, opts.baseUrl);
  } catch {
    return 'none';
  }
  const path = percentDecode(url.pathname);
  if (USER_CONTENT_PATH_RE.test(path)) return 'none';
  if (opts.strict) {
    const allowed =
      STATIC_ASSET_PATH_RE.test(path) &&
      (url.origin === opts.pageOrigin || opts.stylesheetOrigins.has(url.origin));
    if (!allowed) return 'none';
  }
  return url.href;
}

/** Keeps empty, single-character and single-escape strings; otherwise decodes and scrambles. */
function scrambleCssStringBody(body: string, quote: string): string {
  if (body === '' || (Array.from(body).length === 1 && body !== '\\') || SINGLE_ESCAPE_RE.test(body)) {
    return quote + body + quote;
  }
  return quoteCssString(scrambleText(decodeCssEscapes(body)), quote);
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

function emitUrlToken(match: string, raw: string, quote: string, opts: CssSanitizeOptions): string {
  const result = classifyUrl(raw, opts);
  if (result === 'keep') return match;
  if (result === 'none') return 'none';
  if (!quote && !/[\s'"()\\\0-\x1f\x7f]/.test(result)) return `url(${result})`;
  return `url(${quoteCssString(result, quote || '"')})`;
}

/**
 * Privacy-scrubs captured CSS in one pass: drops comments; resolves url(), image-set() and
 * @import references, replacing disallowed ones with `none`; and decodes and scrambles string
 * values of text-bearing properties (`content`, `quotes`, `list-style(-type)`, custom properties).
 * Attribute-selector strings and other strings are left as they are.
 */
export function sanitizeCss(css: string, opts: CssSanitizeOptions): string {
  let out = '';
  let i = 0;
  const functionStack: string[] = [];
  // Raw text since the last `{`, `}` or `;` at paren depth 0: a selector, at-rule prelude or property name.
  let statement = '';
  // Lowercased property name while inside a declaration value.
  let property: string | null = null;

  while (i < css.length) {
    const ch = css[i]!;

    if (ch === '/' && css[i + 1] === '*') {
      const close = css.indexOf('*/', i + 2);
      i = close === -1 ? css.length : close + 2;
      continue;
    }

    if (ch === '\\') {
      const escape = css.slice(i, i + 2);
      out += escape;
      statement += escape;
      i += 2;
      continue;
    }

    if (ch === '"' || ch === "'") {
      const end = findStringEnd(css, i);
      const literal = css.slice(i, end);
      const closed = end - i >= 2 && css[end - 1] === ch;
      const body = closed ? literal.slice(1, -1) : literal.slice(1);
      const top = functionStack[functionStack.length - 1];
      const isUrl =
        (top !== undefined && URL_STRING_FUNCTIONS.has(top)) ||
        (functionStack.length === 0 && /^@import\b/i.test(statement.trimStart()));
      const isText =
        property !== null && (TEXT_STRING_PROPS.has(property) || property.startsWith('--'));

      if (isUrl) {
        const result = closed ? classifyUrl(body, opts) : 'none';
        out += result === 'keep' ? literal : result === 'none' ? 'none' : quoteCssString(result, ch);
      } else if (isText) {
        out += closed ? scrambleCssStringBody(body, ch) : scrambleText(literal);
      } else {
        out += literal;
      }
      statement += literal;
      i = end;
      continue;
    }

    if ((ch === 'u' || ch === 'U') && !/[-\w\\]/.test(css[i - 1] ?? '')) {
      URL_TOKEN_RE.lastIndex = i;
      const m = URL_TOKEN_RE.exec(css);
      if (m) {
        const quote = m[1] !== undefined ? '"' : m[2] !== undefined ? "'" : '';
        out += emitUrlToken(m[0], m[1] ?? m[2] ?? m[3] ?? '', quote, opts);
        i += m[0].length;
        continue;
      }
    }

    if (ch === '(') {
      functionStack.push((/[-\w]*$/.exec(css.slice(Math.max(0, i - 64), i))?.[0] ?? '').toLowerCase());
    } else if (ch === ')') {
      functionStack.pop();
    } else if (functionStack.length === 0) {
      if (ch === '{' || ch === '}' || ch === ';') {
        out += ch;
        statement = '';
        property = null;
        i++;
        continue;
      }
      if (ch === ':' && property === null) {
        const name = statement.trim();
        if (/^(?:--[\w-]*|[a-zA-Z-]+)$/.test(name)) property = name.toLowerCase();
      }
    }

    out += ch;
    statement += ch;
    i++;
  }
  return out;
}
