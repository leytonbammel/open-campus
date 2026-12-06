import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  addSite,
  isCanvasOriginUrl,
  listCustomSites,
  originPattern,
  removeSite,
  syncSiteScripts,
} from '../../src/lib/sites';

const SCHOOL = 'https://canvas.school.edu/*';
const OTHER = 'https://lms.other.org/*';

function mockManifest(hostPermissions: string[] = ['https://*.instructure.com/*']) {
  vi.spyOn(browser.runtime, 'getManifest').mockReturnValue({
    manifest_version: 3,
    name: 'open-canvas',
    version: '0.1.0',
    host_permissions: hostPermissions,
  } as ReturnType<typeof browser.runtime.getManifest>);
}

function mockGranted(origins: string[]) {
  return vi.spyOn(browser.permissions, 'getAll').mockResolvedValue({ origins, permissions: [] } as never);
}

function mockScripting(registered: { id: string }[] = []) {
  return {
    get: vi
      .spyOn(browser.scripting, 'getRegisteredContentScripts')
      .mockResolvedValue(registered as never),
    register: vi.spyOn(browser.scripting, 'registerContentScripts').mockResolvedValue(undefined as never),
    update: vi.spyOn(browser.scripting, 'updateContentScripts').mockResolvedValue(undefined as never),
    unregister: vi.spyOn(browser.scripting, 'unregisterContentScripts').mockResolvedValue(undefined as never),
  };
}

function expectedScript(matches: string[]) {
  return {
    id: 'oc-custom-sites',
    matches,
    js: ['content-scripts/canvas.js'],
    css: ['content-scripts/canvas.css'],
    runAt: 'document_start',
    allFrames: false,
    persistAcrossSessions: true,
  };
}

beforeEach(() => {
  fakeBrowser.reset();
  mockManifest();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('originPattern', () => {
  test.each([
    ['https://canvas.school.edu/courses/1', SCHOOL],
    ['https://canvas.school.edu', SCHOOL],
    ['https://canvas.school.edu/?q=1#x', SCHOOL],
    ['https://CANVAS.School.EDU/courses', SCHOOL],
    ['https://canvas.school.edu:443/courses', SCHOOL],
    ['https://xn--bcher-kva.example/', 'https://xn--bcher-kva.example/*'],
    ['https://192.168.1.20/courses', 'https://192.168.1.20/*'],
    ['http://canvas.school.edu/', null],
    ['http://192.168.1.20/', null],
    ['https://baylor.instructure.com/', null],
    ['https://BAYLOR.Instructure.com/courses', null],
    ['https://instructure.com/', null],
    ['https://a.b.instructure.com/', null],
    ['https://user:pass@canvas.school.edu/', null],
    ['https://user@canvas.school.edu/', null],
    ['https://canvas.school.edu:8443/', null],
    ['https://[::1]/', null],
    ['https://*.school.edu/', null],
    ['https://canvas.school.edu./', null],
    ['chrome://extensions', null],
    ['chrome-extension://abc/popup.html', null],
    ['file:///home/me/index.html', null],
    ['data:text/html,hi', null],
    ['about:blank', null],
    ['ftp://canvas.school.edu/', null],
    ['canvas.school.edu', null],
    ['/courses/1', null],
    ['', null],
  ])('originPattern(%s)', (u, p) => expect(originPattern(u)).toBe(p));
  test('matches instructure.com and granted custom origins only', () => {
    expect(isCanvasOriginUrl('https://school.instructure.com/courses/1', [])).toBe(true);
    expect(isCanvasOriginUrl('https://instructure.com/', [])).toBe(true);
    expect(isCanvasOriginUrl('https://canvas.school.edu/courses/1', [SCHOOL])).toBe(true);
    expect(isCanvasOriginUrl('https://canvas.school.edu/courses/1', [])).toBe(false);
    expect(isCanvasOriginUrl('https://www.google.com/', [SCHOOL])).toBe(false);
    expect(isCanvasOriginUrl('http://school.instructure.com/', [])).toBe(false);
    expect(isCanvasOriginUrl('chrome://extensions', [SCHOOL])).toBe(false);
    expect(isCanvasOriginUrl(undefined, [SCHOOL])).toBe(false);
  });
});

describe('listCustomSites', () => {
  test('returns granted origins minus manifest host permissions', async () => {
    mockGranted(['https://*.instructure.com/*', SCHOOL, OTHER]);
    expect(await listCustomSites()).toEqual([SCHOOL, OTHER]);
  });

  test('reads host permissions from the manifest rather than a hardcoded list', async () => {
    mockManifest(['https://*.instructure.com/*', SCHOOL]);
    mockGranted(['https://*.instructure.com/*', SCHOOL, OTHER]);
    expect(await listCustomSites()).toEqual([OTHER]);
  });

  test('drops broad, wildcard, non-https and malformed patterns', async () => {
    mockGranted([
      'https://*/*',
      '<all_urls>',
      '*://*/*',
      'https://*.school.edu/*',
      'http://canvas.school.edu/*',
      'https://canvas.school.edu/courses/*',
      'https://canvas.school.edu:8443/*',
      'https://user@canvas.school.edu/*',
      'https://foo.instructure.com/*',
      'https://instructure.com/*',
      'https://Canvas.School.edu/*',
      SCHOOL,
    ]);
    expect(await listCustomSites()).toEqual([SCHOOL]);
  });

  test('handles a missing origins list', async () => {
    vi.spyOn(browser.permissions, 'getAll').mockResolvedValue({ permissions: [] } as never);
    expect(await listCustomSites()).toEqual([]);
  });
});

describe('addSite', () => {
  test('requests exactly one origin synchronously, then notifies on grant', async () => {
    let resolveRequest!: (granted: boolean) => void;
    const request = vi
      .spyOn(browser.permissions, 'request')
      .mockReturnValue(new Promise<boolean>((r) => (resolveRequest = r)) as never);
    const sendMessage = vi.spyOn(browser.runtime, 'sendMessage').mockResolvedValue(undefined);

    const result = addSite('https://canvas.school.edu/courses/1');
    // Called before any microtask so the user gesture is preserved.
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith({ origins: [SCHOOL] });
    expect(sendMessage).not.toHaveBeenCalled();

    resolveRequest(true);
    expect(await result).toBe(true);
    expect(sendMessage).toHaveBeenCalledWith({ type: 'oc/sites-changed' });
  });

  test('returns false without notifying when denied', async () => {
    vi.spyOn(browser.permissions, 'request').mockResolvedValue(false as never);
    const sendMessage = vi.spyOn(browser.runtime, 'sendMessage').mockResolvedValue(undefined);
    expect(await addSite('https://canvas.school.edu/')).toBe(false);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  test('does not request anything for an ineligible url', async () => {
    const request = vi.spyOn(browser.permissions, 'request').mockResolvedValue(true as never);
    expect(await addSite('https://baylor.instructure.com/')).toBe(false);
    expect(await addSite('http://canvas.school.edu/')).toBe(false);
    expect(request).not.toHaveBeenCalled();
  });

  test('still resolves true when the change notification fails', async () => {
    vi.spyOn(browser.permissions, 'request').mockResolvedValue(true as never);
    vi.spyOn(browser.runtime, 'sendMessage').mockRejectedValue(new Error('no receiver'));
    expect(await addSite('https://canvas.school.edu/')).toBe(true);
  });
});

describe('removeSite', () => {
  test('remove revokes and resyncs', async () => {
    const remove = vi.spyOn(browser.permissions, 'remove').mockResolvedValue(true as never);
    const sendMessage = vi.spyOn(browser.runtime, 'sendMessage').mockResolvedValue(undefined);
    await removeSite(SCHOOL);
    expect(remove).toHaveBeenCalledWith({ origins: [SCHOOL] });
    expect(sendMessage).toHaveBeenCalledWith({ type: 'oc/sites-changed' });
  });

  test('refuses to revoke manifest or broad patterns', async () => {
    const remove = vi.spyOn(browser.permissions, 'remove').mockResolvedValue(true as never);
    vi.spyOn(browser.runtime, 'sendMessage').mockResolvedValue(undefined);
    await removeSite('https://*.instructure.com/*');
    await removeSite('https://*/*');
    expect(remove).not.toHaveBeenCalled();
  });
});

describe('syncSiteScripts', () => {
  test('sync registers granted sites', async () => {
    mockGranted(['https://*.instructure.com/*', SCHOOL]);
    const s = mockScripting([]);
    await syncSiteScripts();
    expect(s.get).toHaveBeenCalledWith({ ids: ['oc-custom-sites'] });
    expect(s.register).toHaveBeenCalledWith([expectedScript([SCHOOL])]);
    expect(s.update).not.toHaveBeenCalled();
    expect(s.unregister).not.toHaveBeenCalled();
  });

  test('sync updates an existing registration', async () => {
    mockGranted([SCHOOL, OTHER]);
    const s = mockScripting([{ id: 'oc-custom-sites' }]);
    await syncSiteScripts();
    expect(s.update).toHaveBeenCalledWith([expectedScript([SCHOOL, OTHER])]);
    expect(s.register).not.toHaveBeenCalled();
    expect(s.unregister).not.toHaveBeenCalled();
  });

  test('sync unregisters when none', async () => {
    mockGranted(['https://*.instructure.com/*']);
    const s = mockScripting([{ id: 'oc-custom-sites' }]);
    await syncSiteScripts();
    expect(s.unregister).toHaveBeenCalledWith({ ids: ['oc-custom-sites'] });
    expect(s.register).not.toHaveBeenCalled();
    expect(s.update).not.toHaveBeenCalled();
  });

  test('sync does nothing when none granted and none registered', async () => {
    mockGranted([]);
    const s = mockScripting([]);
    await syncSiteScripts();
    expect(s.register).not.toHaveBeenCalled();
    expect(s.update).not.toHaveBeenCalled();
    expect(s.unregister).not.toHaveBeenCalled();
  });

  test('never registers a broad pattern', async () => {
    mockGranted(['https://*/*', '<all_urls>', SCHOOL]);
    const s = mockScripting([]);
    await syncSiteScripts();
    expect(s.register).toHaveBeenCalledWith([expectedScript([SCHOOL])]);
  });

  test('concurrent calls are serialized', async () => {
    mockGranted([SCHOOL]);
    const registered: { id: string }[] = [];
    let active = 0;
    let maxActive = 0;
    const tick = () => new Promise((r) => setTimeout(r, 1));
    vi.spyOn(browser.scripting, 'getRegisteredContentScripts').mockImplementation((async () => {
      active++;
      maxActive = Math.max(maxActive, active);
      await tick();
      return [...registered];
    }) as never);
    const register = vi.spyOn(browser.scripting, 'registerContentScripts').mockImplementation((async (
      scripts: { id: string }[],
    ) => {
      await tick();
      if (registered.length) throw new Error('Duplicate script ID');
      registered.push(...scripts);
      active--;
    }) as never);
    const update = vi.spyOn(browser.scripting, 'updateContentScripts').mockImplementation((async () => {
      await tick();
      active--;
    }) as never);

    await Promise.all([syncSiteScripts(), syncSiteScripts(), syncSiteScripts()]);
    expect(maxActive).toBe(1);
    expect(register).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(2);
  });

  test('a failed sync rejects but does not block later syncs', async () => {
    mockGranted([SCHOOL]);
    const s = mockScripting([]);
    s.register.mockRejectedValueOnce(new Error('boom'));
    await expect(syncSiteScripts()).rejects.toThrow('boom');
    await syncSiteScripts();
    expect(s.register).toHaveBeenCalledTimes(2);
  });
});
