import { FONTS, fontHref } from '../lib/themes/fonts';

export const CARDS_FONT_LINK_ID = 'oc-cards-font';
export const TODO_FONT_LINK_ID = 'oc-todo-font';
export const GRADES_FONT_LINK_ID = 'oc-grades-font';

const ALLOWED_WIDGET_FONT_HREFS: ReadonlySet<string> = new Set(
  FONTS.map((f) => fontHref(f.name)),
);

/**
 * Ensures a dedicated Google Fonts `<link>` element in `doc.head` for a widget slot,
 * or removes it when `href` is null or not in the allowlist.
 */
export function syncWidgetFontLink(
  doc: Document,
  linkId: string,
  href: string | null,
): void {
  if (href === null || !ALLOWED_WIDGET_FONT_HREFS.has(href)) {
    doc.getElementById(linkId)?.remove();
    return;
  }

  const parent = doc.head ?? doc.documentElement;
  if (!parent) return;

  let link = doc.getElementById(linkId);
  if (!link || link.tagName.toLowerCase() !== 'link') {
    link?.remove();
    link = doc.createElement('link');
    link.id = linkId;
    link.setAttribute('rel', 'stylesheet');
    link.setAttribute('href', href);
    parent.appendChild(link);
  } else if (link.getAttribute('href') !== href) {
    link.setAttribute('href', href);
  }
}
