import { describe, expect, it } from 'vitest';
import type { WxtHooks } from 'wxt';
import config, { buildManifest } from '../../wxt.config';

describe('buildManifest', () => {
  it('applies exact production permissions and metadata', () => {
    const prod = buildManifest({ mode: 'production' } as any);
    expect(prod.name).toBe('open-canvas');
    expect(prod.description).toBe(
      'Themes and dashboard upgrades for Canvas LMS. Free and open source.',
    );
    expect(prod.permissions?.sort()).toEqual([
      'activeTab',
      'identity',
      'scripting',
      'sidePanel',
      'storage',
    ]);
    expect(prod.host_permissions).toEqual(['https://*.instructure.com/*']);
    expect(prod.optional_host_permissions).toEqual(['https://*/*']);
    expect(prod.key).toBeUndefined();
    expect((prod as Record<string, unknown>).oauth2).toBeUndefined();
  });

  it('adds <all_urls> and a fixed dev key in development mode', () => {
    const dev = buildManifest({ mode: 'development' } as any);
    expect(dev.host_permissions).toContain('<all_urls>');
    expect(dev.host_permissions).toContain('https://*.instructure.com/*');
    expect(dev.optional_host_permissions).toEqual(['https://*/*']);
    expect(dev.permissions).toContain('identity');
    expect(dev.key).toMatch(/^[A-Za-z0-9+/=]{100,}$/);
  });
});

describe('entrypoints:found hook', () => {
  const getHook = () =>
    (config.hooks as Partial<WxtHooks> | undefined)?.['entrypoints:found'];

  it('removes google-spike in place outside development mode', () => {
    const hook = getHook();
    expect(hook).toBeTypeOf('function');

    const infos = [
      { name: 'background' },
      { name: 'google-spike' },
      { name: 'popup' },
    ];
    hook!({ config: { mode: 'production' } } as any, infos as any);
    expect(infos.map((i) => i.name)).toEqual(['background', 'popup']);
  });

  it('keeps google-spike in development mode', () => {
    const hook = getHook();
    expect(hook).toBeTypeOf('function');

    const infos = [{ name: 'background' }, { name: 'google-spike' }];
    hook!({ config: { mode: 'development' } } as any, infos as any);
    expect(infos.map((i) => i.name)).toEqual(['background', 'google-spike']);
  });

  it('is a no-op when google-spike is absent', () => {
    const hook = getHook();
    expect(hook).toBeTypeOf('function');

    const infos = [{ name: 'background' }, { name: 'popup' }];
    hook!({ config: { mode: 'production' } } as any, infos as any);
    expect(infos.map((i) => i.name)).toEqual(['background', 'popup']);
  });
});
