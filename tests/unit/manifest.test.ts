import { describe, expect, it } from 'vitest';
import { buildManifest } from '../../wxt.config';

describe('buildManifest', () => {
  it('applies exact production permissions and metadata', () => {
    const prod = buildManifest({ mode: 'production' } as any);
    expect(prod.name).toBe('open-canvas');
    expect(prod.description).toBe(
      'Themes and dashboard upgrades for Canvas LMS. Free and open source.',
    );
    expect(prod.permissions?.sort()).toEqual([
      'activeTab',
      'scripting',
      'sidePanel',
      'storage',
    ]);
    expect(prod.host_permissions).toEqual(['https://*.instructure.com/*']);
    expect(prod.optional_host_permissions).toEqual(['https://*/*']);
  });

  it('adds <all_urls> to host_permissions in development mode', () => {
    const dev = buildManifest({ mode: 'development' } as any);
    expect(dev.host_permissions).toContain('<all_urls>');
    expect(dev.host_permissions).toContain('https://*.instructure.com/*');
    expect(dev.optional_host_permissions).toEqual(['https://*/*']);
  });
});
