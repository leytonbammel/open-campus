import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const STYLES_DIR = resolve(process.cwd(), 'src/content/styles');
const STRICT_THEME_PREFIX = /^html\.oc-themed\b/;
// Ruling A: card-feature rules in cards.css are exempt so card features work when theming is off.
const CARDS_EXEMPT_PREFIX =
  /^(html\.oc-themed\b|\.oc-card-|html\.oc-cards-condensed\b|html\.oc-dashboard-full\b)/;
// To-do sidebar layout rules in todo.css work whether theming is on or off.
const TODO_EXEMPT_PREFIX = /^(html\.oc-themed\b|html\.oc-todo-active\b|html\.oc-todo-column\b)/;

function extractSelectorBlocks(rawCss: string): string[] {
  const css = rawCss.replace(/\/\*[\s\S]*?\*\//g, '');
  const selectors: string[] = [];
  let depth = 0;
  let tokenStart = 0;
  const atRuleStack: boolean[] = [];

  for (let i = 0; i < css.length; i++) {
    const ch = css[i];
    if (ch === '{') {
      const prelude = css.slice(tokenStart, i).trim();
      const isAtRule = prelude.startsWith('@');
      if (!isAtRule && prelude.length > 0 && depth === atRuleStack.filter(Boolean).length) {
        selectors.push(prelude);
      }
      atRuleStack.push(isAtRule);
      depth++;
      tokenStart = i + 1;
    } else if (ch === '}') {
      depth = Math.max(0, depth - 1);
      atRuleStack.pop();
      tokenStart = i + 1;
    } else if (ch === ';' && depth === atRuleStack.filter(Boolean).length) {
      tokenStart = i + 1;
    }
  }

  return selectors;
}

/** Splits a selector list on top-level commas only (commas inside :is()/:where()/:not() stay). */
function splitSelectorList(block: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < block.length; i++) {
    const ch = block[i];
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0) {
      parts.push(block.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(block.slice(start).trim());
  return parts;
}

describe('override stylesheet scoping', () => {
  test('splits selector lists on top-level commas only', () => {
    expect(splitSelectorList('html.oc-themed :where(button, a) > x, .y:is(h1, h2)')).toEqual([
      'html.oc-themed :where(button, a) > x',
      '.y:is(h1, h2)',
    ]);
  });

  const cssFiles = readdirSync(STYLES_DIR)
    .filter((name) => name.endsWith('.css'))
    .sort();

  test('discovers all content stylesheets', () => {
    expect(cssFiles).toEqual(
      expect.arrayContaining([
        'base.css',
        'cards.css',
        'dashboard.css',
        'global-nav.css',
        'index.css',
        'todo.css',
      ]),
    );
  });

  test('index.css contains only @import statements', () => {
    const raw = readFileSync(join(STYLES_DIR, 'index.css'), 'utf8');
    const stripped = raw
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/@import\s+[^;]+;/g, '')
      .trim();
    expect(stripped).toBe('');
  });

  for (const file of cssFiles) {
    if (file === 'index.css') continue;

    test(`${file} scopes every rule under html.oc-themed${file === 'cards.css' ? ' (or Ruling A card-feature selectors)' : file === 'todo.css' ? ' (or to-do sidebar selectors)' : ''}`, () => {
      const raw = readFileSync(join(STYLES_DIR, file), 'utf8');
      const blocks = extractSelectorBlocks(raw);
      expect(blocks.length).toBeGreaterThan(0);

      const allowed =
        file === 'cards.css'
          ? CARDS_EXEMPT_PREFIX
          : file === 'todo.css'
            ? TODO_EXEMPT_PREFIX
            : STRICT_THEME_PREFIX;
      for (const block of blocks) {
        for (const selector of splitSelectorList(block)) {
          expect(selector, `${file}: unscoped selector "${selector}"`).toMatch(allowed);
        }
      }
    });
  }
});
