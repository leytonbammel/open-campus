import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WxtHooks } from 'wxt';
import config, { buildManifest } from '../../wxt.config';

describe('buildManifest', () => {
  it('applies exact production permissions and metadata', () => {
    const prod = buildManifest({ mode: 'production' } as any);
    expect(prod.name).toBe('OpenCampus');
    expect(prod.description).toBe(
      'Themes and dashboard upgrades for Canvas LMS. Free and open source.',
    );
    expect(prod.permissions?.sort()).toEqual([
      'activeTab',
      'alarms',
      'identity',
      'offscreen',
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

  describe('with OC_STRICT_HOSTS=1', () => {
    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it('omits <all_urls> in development but keeps the dev key', () => {
      vi.stubEnv('OC_STRICT_HOSTS', '1');
      const dev = buildManifest({ mode: 'development' } as any);
      expect(dev.host_permissions).toEqual(['https://*.instructure.com/*']);
      expect(dev.optional_host_permissions).toEqual(['https://*/*']);
      expect(dev.key).toMatch(/^[A-Za-z0-9+/=]{100,}$/);
    });

    it('keeps dev spike entrypoints in development', () => {
      vi.stubEnv('OC_STRICT_HOSTS', '1');
      const hook = (config.hooks as Partial<WxtHooks> | undefined)?.['entrypoints:found'];
      const infos = [{ name: 'background' }, { name: 'google-spike' }, { name: 'mcp-spike' }];
      hook!({ config: { mode: 'development' } } as any, infos as any);
      expect(infos.map((i) => i.name)).toEqual(['background', 'google-spike', 'mcp-spike']);
    });

    it('leaves production unchanged', () => {
      vi.stubEnv('OC_STRICT_HOSTS', '1');
      const prod = buildManifest({ mode: 'production' } as any);
      expect(prod.host_permissions).toEqual(['https://*.instructure.com/*']);
      expect(prod.key).toBeUndefined();
    });
  });
});

describe('entrypoints:found hook', () => {
  const getHook = () =>
    (config.hooks as Partial<WxtHooks> | undefined)?.['entrypoints:found'];

  it('removes dev spike entrypoints in place outside development mode', () => {
    const hook = getHook();
    expect(hook).toBeTypeOf('function');

    const infos = [
      { name: 'background' },
      { name: 'google-spike' },
      { name: 'mcp-spike' },
      { name: 'popup' },
    ];
    hook!({ config: { mode: 'production' } } as any, infos as any);
    expect(infos.map((i) => i.name)).toEqual(['background', 'popup']);
  });

  it('keeps dev spike entrypoints in development mode', () => {
    const hook = getHook();
    expect(hook).toBeTypeOf('function');

    const infos = [{ name: 'background' }, { name: 'google-spike' }, { name: 'mcp-spike' }];
    hook!({ config: { mode: 'development' } } as any, infos as any);
    expect(infos.map((i) => i.name)).toEqual(['background', 'google-spike', 'mcp-spike']);
  });

  it('is a no-op when dev spike entrypoints are absent', () => {
    const hook = getHook();
    expect(hook).toBeTypeOf('function');

    const infos = [{ name: 'background' }, { name: 'popup' }];
    hook!({ config: { mode: 'production' } } as any, infos as any);
    expect(infos.map((i) => i.name)).toEqual(['background', 'popup']);
  });
});
