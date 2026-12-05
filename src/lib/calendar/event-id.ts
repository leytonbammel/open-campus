const BASE32HEX_ALPHABET = '0123456789abcdefghijklmnopqrstuv';

/** Encodes bytes using RFC 4648 base32hex (lowercase `0-9a-v`, no padding). */
export function toBase32Hex(bytes: Uint8Array): string {
  let out = '';
  let value = 0;
  let bits = 0;

  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32HEX_ALPHABET[(value >>> bits) & 0x1f];
    }
    value &= (1 << bits) - 1;
  }

  if (bits > 0) {
    out += BASE32HEX_ALPHABET[(value << (5 - bits)) & 0x1f];
  }

  return out;
}

/**
 * Derives a deterministic 54-character Google Calendar event id (`'oc'` + base32hex(SHA-256))
 * matching `/^[0-9a-v]{5,1024}$/`.
 */
export async function deriveEventId(
  origin: string,
  userId: string,
  itemType: string,
  itemId: string,
): Promise<string> {
  const payload = new TextEncoder().encode(`${origin}\0${userId}\0${itemType}\0${itemId}`);
  const digest = await crypto.subtle.digest('SHA-256', payload);
  return `oc${toBase32Hex(new Uint8Array(digest))}`;
}
