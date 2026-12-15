import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import App from '../../../src/entrypoints/popup/App';
import { updateCalendarState } from '../../../src/lib/storage/calendar-store';
import { updateMcpSettings, updateMcpState } from '../../../src/lib/storage/mcp-store';
import { getSettings, updateSettings } from '../../../src/lib/storage/settings';
import { saveTheme } from '../../../src/lib/storage/themes-store';
import { t } from '../../../src/lib/strings';
import { PRESETS } from '../../../src/lib/themes/presets';

const USER_THEME_ID = 'user:11111111-1111-4111-8111-111111111111';

function mockSidePanel(
  openImpl: (opts: { tabId?: number; windowId?: number }) => Promise<void> = () => Promise.resolve(),
) {
  const setOptions = vi.fn(() => Promise.resolve());
  const open = vi.fn(openImpl);
  Object.defineProperty(browser, 'sidePanel', {
    value: { setOptions, open },
    configurable: true,
    writable: true,
  });
  return { setOptions, open };
}

beforeEach(() => {
  fakeBrowser.reset();
  vi.spyOn(browser.tabs, 'query').mockResolvedValue([
    { id: 42, url: 'https://school.instructure.com/courses/1' },
  ] as never);
  mockSidePanel();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Popup App', () => {
  test('marks themes that load a Google Font', async () => {
    render(<App />);
    const harbor = await screen.findByRole('button', { name: /^Harbor\b/ });
    expect(harbor.textContent).toContain(t.themes.googleFontBadge);
    expect(screen.getByRole('button', { name: /^Graphite\b/ }).textContent).toContain(t.themes.googleFontBadge);
    expect(screen.getByRole('button', { name: 'Paper' }).textContent).not.toContain(t.themes.googleFontBadge);
  });

  test('clicking a swatch applies that theme', async () => {
    render(<App />);

    const meadowBtn = await screen.findByRole('button', { name: 'Meadow' });
    fireEvent.click(meadowBtn);

    await waitFor(async () => {
      expect(await getSettings()).toMatchObject({
        lightThemeId: 'preset:meadow',
        themingEnabled: true,
      });
    });

    await waitFor(() => {
      expect(meadowBtn.getAttribute('aria-pressed')).toBe('true');
    });
    expect(screen.getByRole('button', { name: 'Paper' }).getAttribute('aria-pressed')).toBe('false');
  });

  test('switch turns theming off and clears active swatch marker', async () => {
    await updateSettings({ themingEnabled: true, darkMode: 'never', lightThemeId: 'preset:paper' });
    render(<App />);

    const toggle = await screen.findByRole('switch');
    await waitFor(() => {
      expect(toggle.getAttribute('aria-checked')).toBe('true');
    });
    expect(screen.getByRole('button', { name: 'Paper' }).getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(toggle);

    await waitFor(async () => {
      expect(await getSettings()).toMatchObject({ themingEnabled: false });
    });
    await waitFor(() => {
      expect(toggle.getAttribute('aria-checked')).toBe('false');
    });
    expect(screen.getByRole('button', { name: 'Paper' }).getAttribute('aria-pressed')).toBe('false');
  });

  test('dark mode selector writes darkMode and updates active slot swatch', async () => {
    await updateSettings({ themingEnabled: true, darkMode: 'never' });
    render(<App />);

    const select = (await screen.findByRole('combobox')) as HTMLSelectElement;
    await waitFor(() => {
      expect(select.value).toBe('never');
    });

    fireEvent.change(select, { target: { value: 'always' } });

    await waitFor(async () => {
      expect(await getSettings()).toMatchObject({ darkMode: 'always' });
    });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Midnight' }).getAttribute('aria-pressed')).toBe('true');
    });
    expect(screen.getByRole('button', { name: 'Paper' }).getAttribute('aria-pressed')).toBe('false');
  });

  test('renders saved user themes alongside presets', async () => {
    await saveTheme({ ...PRESETS[0]!, id: USER_THEME_ID, name: 'Custom Dawn' });
    render(<App />);

    const customBtn = await screen.findByRole('button', { name: 'Custom Dawn' });
    fireEvent.click(customBtn);

    await waitFor(async () => {
      expect(await getSettings()).toMatchObject({ lightThemeId: USER_THEME_ID, themingEnabled: true });
    });
  });

  test('reflects external settings changes and unsubscribes on unmount', async () => {
    const { unmount } = render(<App />);

    const toggle = await screen.findByRole('switch');
    expect(toggle.getAttribute('aria-checked')).toBe('false');

    await updateSettings({ themingEnabled: true, darkMode: 'never', lightThemeId: 'preset:dune' });

    await waitFor(() => {
      expect(toggle.getAttribute('aria-checked')).toBe('true');
      expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe('never');
      expect(screen.getByRole('button', { name: 'Dune' }).getAttribute('aria-pressed')).toBe('true');
    });

    const removeListenerSpy = vi.spyOn(browser.storage.onChanged, 'removeListener');
    unmount();
    expect(removeListenerSpy).toHaveBeenCalledTimes(3);
  });

  test('All settings button opens tab-scoped sidePanel synchronously on Canvas tab and closes popup', async () => {
    const { setOptions, open } = mockSidePanel();
    const closeSpy = vi.spyOn(window, 'close').mockImplementation(() => {});

    render(<App />);
    const allSettingsBtn = await screen.findByRole('button', { name: /all settings/i });
    // Wait for mount effect (tabs.query) to resolve
    await waitFor(() => {
      expect(browser.tabs.query).toHaveBeenCalledWith({ active: true, currentWindow: true });
    });

    fireEvent.click(allSettingsBtn);

    // Must be called synchronously inside the click handler (before any microtask) to keep user gesture.
    expect(setOptions).toHaveBeenCalledWith({
      tabId: 42,
      path: 'sidepanel.html',
      enabled: true,
    });
    expect(open).toHaveBeenCalledWith({ tabId: 42 });
    await waitFor(() => {
      expect(closeSpy).toHaveBeenCalledTimes(1);
    });
  });

  test('All settings button refuses to open sidePanel on a non-Canvas tab and shows guidance', async () => {
    vi.spyOn(browser.tabs, 'query').mockResolvedValue([
      { id: 99, url: 'https://www.example.com/' },
    ] as never);
    vi.spyOn(browser.runtime, 'getManifest').mockReturnValue({
      manifest_version: 3,
      name: 'OpenCampus',
      version: '0.1.0',
      host_permissions: ['https://*.instructure.com/*'],
    } as ReturnType<typeof browser.runtime.getManifest>);
    vi.spyOn(browser.permissions, 'getAll').mockResolvedValue({ origins: [], permissions: [] } as never);
    const { setOptions, open } = mockSidePanel();
    const closeSpy = vi.spyOn(window, 'close').mockImplementation(() => {});

    render(<App />);
    await screen.findByRole('button', { name: t.popup.useOnSite });
    fireEvent.click(screen.getByRole('button', { name: /all settings/i }));

    expect(setOptions).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    expect(closeSpy).not.toHaveBeenCalled();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(t.popup.openSettingsCanvasOnly);
  });

  test('shows fixed error message without leaking err.message when sidePanel.open rejects', async () => {
    mockSidePanel(() => Promise.reject(new Error('internal-secret-sidepanel')));
    const closeSpy = vi.spyOn(window, 'close').mockImplementation(() => {});

    render(<App />);
    const allSettingsBtn = await screen.findByRole('button', { name: /all settings/i });
    await waitFor(() => {
      expect(browser.tabs.query).toHaveBeenCalled();
    });

    fireEvent.click(allSettingsBtn);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).not.toContain('internal-secret-sidepanel');
    expect(alert.textContent?.trim().length).toBeGreaterThan(0);
    expect(closeSpy).not.toHaveBeenCalled();
  });

  test('shows fixed error message without leaking err.message when saving fails', async () => {
    render(<App />);
    const toggle = await screen.findByRole('switch');

    vi.spyOn(browser.storage.sync, 'set').mockRejectedValueOnce(new Error('quota-secret-detail'));
    fireEvent.click(toggle);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).not.toContain('quota-secret-detail');
    expect(alert.textContent?.trim().length).toBeGreaterThan(0);
  });

  test('sets document.title from strings', async () => {
    document.title = '';
    render(<App />);
    await waitFor(() => {
      expect(document.title).toBe(t.app.name);
    });
  });

  test('two quick toggle clicks return themingEnabled to its original value', async () => {
    render(<App />);
    const toggle = await screen.findByRole('switch');
    expect(toggle.getAttribute('aria-checked')).toBe('false');

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-checked')).toBe('true');

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-checked')).toBe('false');

    // Wait for both queued writes to settle and verify storage + UI agree.
    await new Promise((r) => setTimeout(r, 20));
    expect(await getSettings()).toMatchObject({ themingEnabled: false });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
  });

  test('clicking a swatch then toggling quickly keeps storage and UI in agreement', async () => {
    render(<App />);
    const meadowBtn = await screen.findByRole('button', { name: 'Meadow' });
    const toggle = screen.getByRole('switch');

    fireEvent.click(meadowBtn);
    fireEvent.click(toggle);

    expect(toggle.getAttribute('aria-checked')).toBe('false');

    await waitFor(async () => {
      expect(await getSettings()).toMatchObject({
        lightThemeId: 'preset:meadow',
        themingEnabled: false,
      });
    });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(meadowBtn.getAttribute('aria-pressed')).toBe('false');
  });

  test('initial getSettings resolving after a watcher event does not overwrite newer state', async () => {
    let resolveInitialGet!: (value: Record<string, unknown>) => void;
    const initialGetPromise = new Promise<Record<string, unknown>>((resolve) => {
      resolveInitialGet = resolve;
    });

    const origGet = browser.storage.sync.get.bind(browser.storage.sync);
    let intercepted = false;
    vi.spyOn(browser.storage.sync, 'get').mockImplementation(((keys?: unknown) => {
      if (!intercepted && keys === 'settings') {
        intercepted = true;
        return initialGetPromise;
      }
      return origGet(keys as never);
    }) as typeof browser.storage.sync.get);

    render(<App />);
    const toggle = await screen.findByRole('switch');

    // External update arrives via watchSettings before initial getSettings resolves.
    await updateSettings({ themingEnabled: true, darkMode: 'always' });

    await waitFor(() => {
      expect(toggle.getAttribute('aria-checked')).toBe('true');
      expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe('always');
    });

    // Now the stale initial getSettings resolves with older values.
    resolveInitialGet({
      settings: { themingEnabled: false, darkMode: 'never' },
    });
    await new Promise((r) => setTimeout(r, 20));

    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe('always');
  });

  describe('Use on this site', () => {
    const SCHOOL_URL = 'https://canvas.school.edu/courses/1';
    const SCHOOL = 'https://canvas.school.edu/*';

    function mockActiveTab(url: string | undefined, id = 7) {
      return vi.spyOn(browser.tabs, 'query').mockResolvedValue([{ id, url }] as never);
    }

    function mockSiteApis(granted: string[] = []) {
      vi.spyOn(browser.runtime, 'getManifest').mockReturnValue({
        manifest_version: 3,
        name: 'OpenCampus',
        version: '0.1.0',
        host_permissions: ['https://*.instructure.com/*'],
      } as ReturnType<typeof browser.runtime.getManifest>);
      vi.spyOn(browser.permissions, 'getAll').mockResolvedValue({ origins: granted, permissions: [] } as never);
      const sendMessage = vi.spyOn(browser.runtime, 'sendMessage').mockResolvedValue(undefined);
      const reload = vi.spyOn(browser.tabs, 'reload').mockResolvedValue(undefined);
      const closeSpy = vi.spyOn(window, 'close').mockImplementation(() => {});
      return { sendMessage, reload, closeSpy };
    }

    async function settle() {
      await screen.findByRole('switch');
      await new Promise((r) => setTimeout(r, 10));
    }

    test('shows the button for an ungranted custom-domain tab', async () => {
      const query = mockActiveTab(SCHOOL_URL);
      mockSiteApis();
      render(<App />);
      expect(await screen.findByRole('button', { name: t.popup.useOnSite })).toBeTruthy();
      expect(screen.getByText('canvas.school.edu')).toBeTruthy();
      expect(query).toHaveBeenCalledWith({ active: true, currentWindow: true });
    });

    test.each([
      ['an instructure.com tab', 'https://baylor.instructure.com/courses/1'],
      ['an http tab', 'http://canvas.school.edu/'],
      ['a chrome:// tab', 'chrome://extensions'],
      ['a tab without a readable url', undefined],
    ])('hides the button for %s', async (_label, url) => {
      mockActiveTab(url);
      mockSiteApis();
      render(<App />);
      await settle();
      expect(screen.queryByRole('button', { name: t.popup.useOnSite })).toBeNull();
    });

    test('hides the button when the site is already granted', async () => {
      mockActiveTab(SCHOOL_URL);
      mockSiteApis([SCHOOL]);
      render(<App />);
      await settle();
      expect(screen.queryByRole('button', { name: t.popup.useOnSite })).toBeNull();
    });

    test('grant requests exactly that origin synchronously, then reloads the tab and closes', async () => {
      mockActiveTab(SCHOOL_URL, 7);
      const { sendMessage, reload, closeSpy } = mockSiteApis();
      const request = vi.spyOn(browser.permissions, 'request').mockResolvedValue(true as never);
      render(<App />);
      const button = await screen.findByRole('button', { name: t.popup.useOnSite });

      fireEvent.click(button);
      // Must run inside the click handler to keep the user gesture.
      expect(request).toHaveBeenCalledTimes(1);
      expect(request).toHaveBeenCalledWith({ origins: [SCHOOL] });

      await waitFor(() => expect(closeSpy).toHaveBeenCalledTimes(1));
      expect(sendMessage).toHaveBeenCalledWith({ type: 'oc/sites-changed' });
      expect(reload).toHaveBeenCalledWith(7);
      expect(sendMessage.mock.invocationCallOrder[0]!).toBeLessThan(reload.mock.invocationCallOrder[0]!);
    });

    test('deny shows a short fixed notice and keeps the popup open', async () => {
      mockActiveTab(SCHOOL_URL);
      const { reload, closeSpy } = mockSiteApis();
      vi.spyOn(browser.permissions, 'request').mockResolvedValue(false as never);
      render(<App />);
      fireEvent.click(await screen.findByRole('button', { name: t.popup.useOnSite }));

      expect(await screen.findByText(t.popup.siteNotEnabled)).toBeTruthy();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(reload).not.toHaveBeenCalled();
      expect(closeSpy).not.toHaveBeenCalled();
    });

    test('a failed request shows the same fixed notice without leaking the error', async () => {
      mockActiveTab(SCHOOL_URL);
      const { closeSpy } = mockSiteApis();
      vi.spyOn(browser.permissions, 'request').mockRejectedValue(new Error('internal-secret-perm'));
      render(<App />);
      fireEvent.click(await screen.findByRole('button', { name: t.popup.useOnSite }));

      expect(await screen.findByText(t.popup.siteNotEnabled)).toBeTruthy();
      expect(document.body.textContent).not.toContain('internal-secret-perm');
      expect(closeSpy).not.toHaveBeenCalled();
    });

    test('rapid double click requests only once', async () => {
      mockActiveTab(SCHOOL_URL);
      mockSiteApis();
      const request = vi.spyOn(browser.permissions, 'request').mockReturnValue(new Promise(() => {}) as never);
      render(<App />);
      const button = await screen.findByRole('button', { name: t.popup.useOnSite });
      fireEvent.click(button);
      fireEvent.click(button);
      expect(request).toHaveBeenCalledTimes(1);
    });
  });

  describe('Calendar sync status', () => {
    function mockCalendarMessages(options: { hasCanvasTab?: boolean; syncReply?: unknown } = {}) {
      const { hasCanvasTab = true, syncReply = { ok: true, eventCount: 5 } } = options;
      return vi.spyOn(browser.runtime, 'sendMessage').mockImplementation(((msg: unknown) => {
        const type = (msg as { type?: string } | null)?.type;
        if (type === 'oc/calendar-has-canvas-tab') return Promise.resolve({ hasCanvasTab });
        if (type === 'oc/calendar-sync-now') return Promise.resolve(syncReply);
        return Promise.resolve(undefined);
      }) as typeof browser.runtime.sendMessage);
    }

    test('shows "Synced HH:MM" and "Sync now" button when connected with an open Canvas tab; clicking sends oc/calendar-sync-now', async () => {
      const syncedAt = new Date(2026, 11, 5, 10, 42).getTime();
      await updateCalendarState({
        connected: true,
        accountEmail: 'student@gmail.com',
        status: 'idle',
        lastSyncAt: syncedAt,
        lastEventCount: 5,
      });
      const sendMessage = mockCalendarMessages({ hasCanvasTab: true });

      render(<App />);

      expect(await screen.findByText('Synced 10:42')).toBeTruthy();
      const syncBtn = screen.getByRole('button', { name: t.calendar.syncNow }) as HTMLButtonElement;
      expect(syncBtn.disabled).toBe(false);

      fireEvent.click(syncBtn);

      await waitFor(() => {
        expect(sendMessage).toHaveBeenCalledWith({ type: 'oc/calendar-sync-now' });
      });
    });

    test('shows "Open Canvas to sync" when connected and no Canvas tab is open', async () => {
      await updateCalendarState({
        connected: true,
        accountEmail: 'student@gmail.com',
        status: 'idle',
        lastSyncAt: new Date(2026, 11, 5, 10, 42).getTime(),
      });
      mockCalendarMessages({ hasCanvasTab: false });

      render(<App />);

      expect(await screen.findByText(t.calendar.openCanvasToSync)).toBeTruthy();
      expect(screen.getByRole('button', { name: t.calendar.syncNow })).toBeTruthy();
    });

    test('shows "Syncing…" while actively syncing and treats stale sync as idle', async () => {
      const syncedAt = new Date(2026, 11, 5, 9, 15).getTime();
      await updateCalendarState({
        connected: true,
        accountEmail: 'student@gmail.com',
        status: 'syncing',
        syncStartedAt: Date.now(),
        lastSyncAt: syncedAt,
      });
      mockCalendarMessages({ hasCanvasTab: true });

      render(<App />);

      expect(await screen.findByText(t.calendar.syncing)).toBeTruthy();
      const syncBtn = screen.getByRole('button', { name: t.calendar.syncNow }) as HTMLButtonElement;
      expect(syncBtn.disabled).toBe(true);

      await updateCalendarState({
        connected: true,
        accountEmail: 'student@gmail.com',
        status: 'syncing',
        syncStartedAt: Date.now() - 10 * 60 * 1000,
        lastSyncAt: syncedAt,
      });

      expect(await screen.findByText('Synced 09:15')).toBeTruthy();
      expect((screen.getByRole('button', { name: t.calendar.syncNow }) as HTMLButtonElement).disabled).toBe(false);
    });

    test('shows "Reconnect Google" button when status is reconnect; clicking opens side panel to Calendar without starting OAuth', async () => {
      await updateCalendarState({
        connected: true,
        accountEmail: 'student@gmail.com',
        status: 'reconnect',
      });
      const sendMessage = mockCalendarMessages({ hasCanvasTab: true });
      const { setOptions, open } = mockSidePanel();
      const closeSpy = vi.spyOn(window, 'close').mockImplementation(() => {});

      render(<App />);
      await waitFor(() => expect(browser.tabs.query).toHaveBeenCalled());

      const reconnectBtn = await screen.findByRole('button', { name: t.calendar.reconnectButton });
      fireEvent.click(reconnectBtn);

      expect(setOptions).toHaveBeenCalledWith({ tabId: 42, path: 'sidepanel.html', enabled: true });
      expect(open).toHaveBeenCalledWith({ tabId: 42 });
      await waitFor(() => expect(closeSpy).toHaveBeenCalledTimes(1));
      const stored = await browser.storage.session.get('sidepanelRequestedTab');
      expect(stored.sidepanelRequestedTab).toMatchObject({ tab: 'calendar' });
      expect(sendMessage).not.toHaveBeenCalledWith({ type: 'oc/calendar-connect' });
    });

    test('shows Workspace blocked message when status is workspace-blocked and Reconnect Google opens side panel', async () => {
      await updateCalendarState({
        connected: false,
        status: 'workspace-blocked',
        lastError: t.calendar.auth.workspaceBlocked,
      });
      const sendMessage = mockCalendarMessages();
      const { open } = mockSidePanel();
      const closeSpy = vi.spyOn(window, 'close').mockImplementation(() => {});

      render(<App />);
      await waitFor(() => expect(browser.tabs.query).toHaveBeenCalled());

      expect(await screen.findByText(t.calendar.auth.workspaceBlocked)).toBeTruthy();
      const reconnectBtn = screen.getByRole('button', { name: t.calendar.reconnectButton });
      fireEvent.click(reconnectBtn);

      expect(open).toHaveBeenCalledWith({ tabId: 42 });
      await waitFor(() => expect(closeSpy).toHaveBeenCalledTimes(1));
      expect(sendMessage).not.toHaveBeenCalledWith({ type: 'oc/calendar-connect' });
    });

    test('shows error message and Sync now button when status is error', async () => {
      await updateCalendarState({
        connected: true,
        accountEmail: 'student@gmail.com',
        status: 'error',
        lastError: t.calendar.syncFailed,
      });
      mockCalendarMessages({ hasCanvasTab: true });

      render(<App />);

      expect(await screen.findByText(t.calendar.syncFailed)).toBeTruthy();
      expect((screen.getByRole('button', { name: t.calendar.syncNow }) as HTMLButtonElement).disabled).toBe(false);
    });

    test('hides Sync now and shows no alert when Google Calendar is disconnected; connect button opens side panel to Calendar', async () => {
      const sendMessage = mockCalendarMessages();
      const { open } = mockSidePanel();
      const closeSpy = vi.spyOn(window, 'close').mockImplementation(() => {});

      render(<App />);
      await waitFor(() => expect(browser.tabs.query).toHaveBeenCalled());

      const connectBtn = await screen.findByRole('button', { name: t.calendar.connectButton });
      expect(screen.queryByRole('button', { name: t.calendar.syncNow })).toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();

      fireEvent.click(connectBtn);

      expect(open).toHaveBeenCalledWith({ tabId: 42 });
      await waitFor(() => expect(closeSpy).toHaveBeenCalledTimes(1));
      const stored = await browser.storage.session.get('sidepanelRequestedTab');
      expect(stored.sidepanelRequestedTab).toMatchObject({ tab: 'calendar' });
      expect(sendMessage).not.toHaveBeenCalledWith({ type: 'oc/calendar-connect' });
    });
  });

  describe('AI access indicator', () => {
    test('stays hidden when AI access is disabled and shows active indicator with Manage button when connected', async () => {
      const { open } = mockSidePanel();
      const closeSpy = vi.spyOn(window, 'close').mockImplementation(() => {});

      const { unmount } = render(<App />);
      await waitFor(() => expect(browser.tabs.query).toHaveBeenCalled());
      expect(screen.queryByText(t.popup.aiAccessActive)).toBeNull();
      unmount();

      await updateMcpSettings({ enabled: true });
      await updateMcpState({ status: 'connected', hasActiveSessions: true, activeSessionCount: 1 });

      render(<App />);
      expect(await screen.findByText(t.popup.aiAccessActive)).toBeTruthy();

      fireEvent.click(screen.getByRole('button', { name: t.popup.aiAccessManage }));
      expect(open).toHaveBeenCalledWith({ tabId: 42 });
      await waitFor(() => expect(closeSpy).toHaveBeenCalledTimes(1));
      const stored = await browser.storage.session.get('sidepanelRequestedTab');
      expect(stored.sidepanelRequestedTab).toMatchObject({ tab: 'aiAccess' });
    });
  });
});
