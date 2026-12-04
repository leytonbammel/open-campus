import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import App from '../../../src/entrypoints/popup/App';
import { getSettings, updateSettings } from '../../../src/lib/storage/settings';
import { saveTheme } from '../../../src/lib/storage/themes-store';
import { t } from '../../../src/lib/strings';
import { PRESETS } from '../../../src/lib/themes/presets';

const USER_THEME_ID = 'user:11111111-1111-4111-8111-111111111111';

function mockSidePanel(openImpl: (opts: { windowId?: number }) => Promise<void> = () => Promise.resolve()) {
  const open = vi.fn(openImpl);
  Object.defineProperty(browser, 'sidePanel', {
    value: { open },
    configurable: true,
    writable: true,
  });
  return open;
}

beforeEach(() => {
  fakeBrowser.reset();
  vi.spyOn(browser.windows, 'getCurrent').mockResolvedValue({ id: 42 } as never);
  mockSidePanel();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Popup App', () => {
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
    expect(removeListenerSpy).toHaveBeenCalledTimes(1);
  });

  test('All settings button opens sidePanel synchronously and closes popup', async () => {
    const open = mockSidePanel();
    const closeSpy = vi.spyOn(window, 'close').mockImplementation(() => {});

    render(<App />);
    const allSettingsBtn = await screen.findByRole('button', { name: /all settings/i });
    // Wait for mount effect (windows.getCurrent) to resolve
    await waitFor(() => {
      expect(browser.windows.getCurrent).toHaveBeenCalled();
    });

    fireEvent.click(allSettingsBtn);

    // Must be called synchronously inside the click handler (before any microtask) to keep user gesture.
    expect(open).toHaveBeenCalledWith({ windowId: 42 });
    await waitFor(() => {
      expect(closeSpy).toHaveBeenCalledTimes(1);
    });
  });

  test('shows fixed error message without leaking err.message when sidePanel.open rejects', async () => {
    mockSidePanel(() => Promise.reject(new Error('internal-secret-sidepanel')));
    const closeSpy = vi.spyOn(window, 'close').mockImplementation(() => {});

    render(<App />);
    const allSettingsBtn = await screen.findByRole('button', { name: /all settings/i });
    await waitFor(() => {
      expect(browser.windows.getCurrent).toHaveBeenCalled();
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
});
