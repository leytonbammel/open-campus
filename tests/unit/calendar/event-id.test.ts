import { describe, expect, test } from 'vitest';
import { deriveEventId, toBase32Hex } from '../../../src/lib/calendar/event-id';

describe('toBase32Hex', () => {
  test('encodes RFC 4648 base32hex test vectors without padding in lowercase', () => {
    const enc = new TextEncoder();
    expect(toBase32Hex(new Uint8Array([]))).toBe('');
    expect(toBase32Hex(enc.encode('f'))).toBe('co');
    expect(toBase32Hex(enc.encode('fo'))).toBe('cpng');
    expect(toBase32Hex(enc.encode('foo'))).toBe('cpnmu');
    expect(toBase32Hex(enc.encode('foob'))).toBe('cpnmuog');
    expect(toBase32Hex(enc.encode('fooba'))).toBe('cpnmuoj1');
    expect(toBase32Hex(enc.encode('foobar'))).toBe('cpnmuoj1e8');
  });

  test('encodes 32-byte buffers to 52 valid base32hex characters without overflow', () => {
    const allOnes = new Uint8Array(32).fill(0xff);
    const encoded = toBase32Hex(allOnes);
    expect(encoded).toHaveLength(52);
    expect(encoded).toMatch(/^[0-9a-v]{52}$/);
    expect(encoded).toBe(`${'v'.repeat(51)}g`);
  });
});

describe('deriveEventId', () => {
  test('derives deterministic lowercase base32hex id within Google rules and separates components', async () => {
    const id1 = await deriveEventId('https://a.instructure.com', '42', 'assignment', '5001');
    expect(id1).toMatch(/^oc[0-9a-v]{52}$/);
    expect(id1).toMatch(/^[0-9a-v]{5,1024}$/);
    expect(id1).toHaveLength(54);

    // Same inputs produce identical id
    expect(await deriveEventId('https://a.instructure.com', '42', 'assignment', '5001')).toBe(id1);

    // Different itemId, itemType, userId, or origin produce different ids
    expect(await deriveEventId('https://a.instructure.com', '42', 'assignment', '5002')).not.toBe(id1);
    expect(await deriveEventId('https://a.instructure.com', '42', 'quiz', '5001')).not.toBe(id1);
    expect(await deriveEventId('https://a.instructure.com', '43', 'assignment', '5001')).not.toBe(id1);
    expect(await deriveEventId('https://b.instructure.com', '42', 'assignment', '5001')).not.toBe(id1);

    // Component boundaries are preserved (delimiter prevents concatenation collisions)
    expect(await deriveEventId('https://a.instructure.com', '4', '2assignment', '5001')).not.toBe(id1);
  });
});
