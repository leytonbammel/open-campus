import { describe, expect, test } from 'vitest';
import {
  clampInt,
  decodeCursor,
  encodeCursor,
  htmlToReadableText,
  paginateItems,
  validateNumericId,
} from '../../../src/lib/mcp/text';

describe('htmlToReadableText', () => {
  test('converts headings, lists, links, tables, and entities cleanly while stripping scripts/styles', () => {
    const html = `
      <style>body { color: red; }</style>
      <script>alert("xss")</script>
      <h2>Lab 1 &amp; Setup</h2>
      <p>Read the <a href="https://example.edu/guide">Lab Guide</a> and <a href="javascript:evil()">ignore me</a>.</p>
      <ul><li>Step 1</li><li>Step 2</li></ul>
      <table><tr><td>A</td><td>B</td></tr></table>
    `;
    const { text, truncated } = htmlToReadableText(html);
    expect(truncated).toBe(false);
    expect(text).toContain('## Lab 1 & Setup');
    expect(text).toContain('Lab Guide (https://example.edu/guide)');
    expect(text).not.toContain('javascript:');
    expect(text).not.toContain('alert');
    expect(text).not.toContain('color: red');
    expect(text).toContain('- Step 1');
    expect(text).toContain('A | B');
  });

  test('caps output length and sets truncated', () => {
    const { text, truncated } = htmlToReadableText('<p>' + 'a'.repeat(200) + '</p>', 50);
    expect(truncated).toBe(true);
    expect(text.length).toBeLessThanOrEqual(50);
  });
});

describe('validateNumericId', () => {
  test('accepts positive integers and digit strings', () => {
    expect(validateNumericId(123)).toBe('123');
    expect(validateNumericId('456789')).toBe('456789');
  });

  test.each([
    '0',
    '-5',
    0,
    -1,
    1.5,
    '../123',
    '123/files',
    '123?foo=bar',
    'https://evil.example',
    '',
    null,
    undefined,
  ])('rejects %s', (value) => {
    expect(validateNumericId(value)).toBeNull();
  });
});

describe('pagination cursors', () => {
  test('round-trips offsets and paginates slices', () => {
    const items = ['a', 'b', 'c', 'd', 'e'];
    const p1 = paginateItems(items, undefined, 2, 2, 10);
    expect(p1).toEqual({ ok: true, page: ['a', 'b'], nextCursor: encodeCursor(2), total: 5 });

    const p2 = paginateItems(items, p1.ok ? p1.nextCursor : '', 2, 2, 10);
    expect(p2).toEqual({ ok: true, page: ['c', 'd'], nextCursor: encodeCursor(4), total: 5 });

    const p3 = paginateItems(items, p2.ok ? p2.nextCursor : '', 2, 2, 10);
    expect(p3).toEqual({ ok: true, page: ['e'], nextCursor: null, total: 5 });
  });

  test('rejects malformed cursors', () => {
    expect(decodeCursor('not-valid!!!')).toBeNull();
    expect(decodeCursor('a'.repeat(100))).toBeNull();
    expect(paginateItems([1, 2], 'bad', 1, 1, 5)).toEqual({
      ok: false,
      error: 'Invalid pagination cursor.',
    });
  });

  test('clampInt bounds numbers safely', () => {
    expect(clampInt(undefined, 25, 1, 50)).toBe(25);
    expect(clampInt(100, 25, 1, 50)).toBe(50);
    expect(clampInt(-3, 25, 1, 50)).toBe(1);
  });
});
