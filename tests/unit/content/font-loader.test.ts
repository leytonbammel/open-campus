import { afterEach, describe, expect, test } from 'vitest';
import {
  CARDS_FONT_LINK_ID,
  TODO_FONT_LINK_ID,
  syncWidgetFontLink,
} from '../../../src/content/font-loader';
import {
  SYSTEM_FONTS,
  fontHref,
  isValidWidgetFont,
  resolveWidgetFont,
} from '../../../src/lib/themes/fonts';

afterEach(() => {
  document.getElementById(CARDS_FONT_LINK_ID)?.remove();
  document.getElementById(TODO_FONT_LINK_ID)?.remove();
});

describe('widget font helpers', () => {
  test('isValidWidgetFont accepts null, system fonts, and known Google fonts only', () => {
    expect(isValidWidgetFont(null)).toBe(true);
    expect(isValidWidgetFont('system-sans')).toBe(true);
    expect(isValidWidgetFont('system-serif')).toBe(true);
    expect(isValidWidgetFont('system-mono')).toBe(true);
    expect(isValidWidgetFont('Inter')).toBe(true);
    expect(isValidWidgetFont('JetBrains Mono')).toBe(true);
    expect(isValidWidgetFont('')).toBe(false);
    expect(isValidWidgetFont('Comic Sans MS')).toBe(false);
    expect(isValidWidgetFont(123)).toBe(false);
  });

  test('resolveWidgetFont maps null, system fonts, Google fonts, and unknown values safely', () => {
    expect(resolveWidgetFont(null)).toEqual({
      familyCss: 'var(--oc-font, inherit)',
      googleFontHref: null,
    });
    expect(resolveWidgetFont('system-mono')).toEqual({
      familyCss: SYSTEM_FONTS[2]!.css,
      googleFontHref: null,
    });
    expect(resolveWidgetFont('Lora')).toEqual({
      familyCss: '"Lora", serif',
      googleFontHref: fontHref('Lora'),
    });
    expect(resolveWidgetFont('UnknownFont')).toEqual({
      familyCss: 'var(--oc-font, inherit)',
      googleFontHref: null,
    });
  });
});

describe('syncWidgetFontLink', () => {
  test('injects, updates, rejects unallowed hrefs, and removes link on null', () => {
    const interHref = fontHref('Inter');
    const loraHref = fontHref('Lora');

    syncWidgetFontLink(document, TODO_FONT_LINK_ID, interHref);
    const link = document.getElementById(TODO_FONT_LINK_ID);
    expect(link?.tagName.toLowerCase()).toBe('link');
    expect(link?.getAttribute('rel')).toBe('stylesheet');
    expect(link?.getAttribute('href')).toBe(interHref);

    // Updating to another allowed font reuses the element
    syncWidgetFontLink(document, TODO_FONT_LINK_ID, loraHref);
    expect(document.getElementById(TODO_FONT_LINK_ID)).toBe(link);
    expect(link?.getAttribute('href')).toBe(loraHref);

    // Disallowed URL removes the link instead of injecting it
    syncWidgetFontLink(document, TODO_FONT_LINK_ID, 'https://evil.example/font.css');
    expect(document.getElementById(TODO_FONT_LINK_ID)).toBeNull();

    // Null removes existing link cleanly
    syncWidgetFontLink(document, CARDS_FONT_LINK_ID, interHref);
    expect(document.getElementById(CARDS_FONT_LINK_ID)).not.toBeNull();
    syncWidgetFontLink(document, CARDS_FONT_LINK_ID, null);
    expect(document.getElementById(CARDS_FONT_LINK_ID)).toBeNull();
  });
});
