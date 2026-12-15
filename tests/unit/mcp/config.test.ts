import { describe, expect, it } from 'vitest';
import { isMcpRelayConfigured, relayWebSocketUrl } from '../../../src/lib/mcp/config';

describe('isMcpRelayConfigured', () => {
  it('accepts https URLs and local dev http URLs', () => {
    expect(isMcpRelayConfigured('https://relay.opencampus.dev')).toBe(true);
    expect(isMcpRelayConfigured('https://open-campus-relay.example.workers.dev/')).toBe(true);
    expect(isMcpRelayConfigured('http://localhost:8787')).toBe(true);
    expect(isMcpRelayConfigured('http://127.0.0.1:8787')).toBe(true);
  });

  it('rejects empty, invalid, non-local http, non-http, and userinfo URLs', () => {
    expect(isMcpRelayConfigured('')).toBe(false);
    expect(isMcpRelayConfigured('   ')).toBe(false);
    expect(isMcpRelayConfigured('not-a-url')).toBe(false);
    expect(isMcpRelayConfigured('http://evil.example')).toBe(false);
    expect(isMcpRelayConfigured('http://localhost.evil.example')).toBe(false);
    expect(isMcpRelayConfigured('https://user:pass@relay.opencampus.dev')).toBe(false);
    expect(isMcpRelayConfigured('http://user@localhost:8787')).toBe(false);
    expect(isMcpRelayConfigured('ws://localhost:8787')).toBe(false);
    expect(isMcpRelayConfigured('javascript:alert(1)')).toBe(false);
  });
});

describe('relayWebSocketUrl', () => {
  it('converts https to wss and http to ws while resolving paths and queries', () => {
    expect(relayWebSocketUrl('https://relay.opencampus.dev', '/ws?userId=abc')).toBe(
      'wss://relay.opencampus.dev/ws?userId=abc',
    );
    expect(relayWebSocketUrl('https://relay.opencampus.dev/', '/ws?userId=abc')).toBe(
      'wss://relay.opencampus.dev/ws?userId=abc',
    );
    expect(relayWebSocketUrl('http://localhost:8787', '/ws?userId=spike-1')).toBe(
      'ws://localhost:8787/ws?userId=spike-1',
    );
  });

  it('throws on unsupported protocols', () => {
    expect(() => relayWebSocketUrl('ftp://example.com', '/ws')).toThrow(/Unsupported relay protocol/);
  });
});
