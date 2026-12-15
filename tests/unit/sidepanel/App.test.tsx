import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import App from '../../../src/entrypoints/sidepanel/App';
import { endPreview } from '../../../src/lib/preview';
import { requestSidepanelTab } from '../../../src/lib/sidepanel-nav';
import { updateSettings } from '../../../src/lib/storage/settings';
import { listThemes, saveTheme } from '../../../src/lib/storage/themes-store';
import { REPO_URL, t } from '../../../src/lib/strings';
import { PRESETS } from '../../../src/lib/themes/presets';

beforeEach(() => {
  fakeBrowser.reset();
  vi.spyOn(browser.runtime, 'getManifest').mockReturnValue({
    manifest_version: 3,
    name: 'OpenCampus',
    version: '0.1.0',
    host_permissions: ['https://*.instructure.com/*'],
  } as ReturnType<typeof browser.runtime.getManifest>);
  vi.spyOn(browser.permissions, 'getAll').mockResolvedValue({
    origins: ['https://*.instructure.com/*', 'https://canvas.school.edu/*'],
    permissions: [],
  } as never);
  vi.spyOn(browser.permissions.onAdded, 'addListener').mockImplementation(() => {});
  vi.spyOn(browser.permissions.onAdded, 'removeListener').mockImplementation(() => {});
  vi.spyOn(browser.permissions.onRemoved, 'addListener').mockImplementation(() => {});
  vi.spyOn(browser.permissions.onRemoved, 'removeListener').mockImplementation(() => {});
});

afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  await endPreview();
  vi.restoreAllMocks();
});

describe('Side panel App', () => {
  test('sets document.title from strings and renders tablist with 9 sections', async () => {
    document.title = '';
    render(<App />);

    await waitFor(() => {
      expect(document.title).toBe(t.app.name);
    });

    const tablist = screen.getByRole('tablist');
    expect(tablist).toBeTruthy();

    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((el) => el.textContent)).toEqual([
      t.sidepanel.tabs.themes,
      t.sidepanel.tabs.darkMode,
      t.sidepanel.tabs.cards,
      t.sidepanel.tabs.todo,
      t.sidepanel.tabs.grades,
      t.sidepanel.tabs.calendar,
      t.sidepanel.tabs.aiAccess,
      t.sidepanel.tabs.sites,
      t.sidepanel.tabs.about,
    ]);
    expect(tabs[0]!.getAttribute('aria-selected')).toBe('true');
  });

  test('switches tabs to Dark mode, Cards, To-do, Grades, Calendar, AI access, Sites, and About section', async () => {
    render(<App />);

    fireEvent.click(screen.getByRole('tab', { name: t.sidepanel.tabs.darkMode }));
    expect(await screen.findByLabelText(t.darkMode.lightThemeLabel)).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: t.sidepanel.tabs.cards }));
    expect(await screen.findByRole('switch', { name: t.cards.toggles.useThemePalette })).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: t.sidepanel.tabs.todo }));
    expect(await screen.findByRole('switch', { name: t.todo.enableLabel })).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: t.sidepanel.tabs.grades }));
    expect(await screen.findByRole('switch', { name: t.grades.enableLabel })).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: t.sidepanel.tabs.calendar }));
    expect(await screen.findByRole('heading', { name: t.calendar.heading })).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: t.sidepanel.tabs.aiAccess }));
    expect(await screen.findByRole('heading', { name: t.aiAccess.heading })).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: t.sidepanel.tabs.sites }));
    expect(await screen.findByText('canvas.school.edu')).toBeTruthy();
    expect(screen.getByText(t.sites.help)).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: t.sidepanel.tabs.about }));
    expect(screen.getByText('0.1.0')).toBeTruthy();
    expect(screen.getByText('MIT License')).toBeTruthy();
    const privacyText = screen.getByText(/servers of ours/);
    expect(privacyText.textContent).toMatch(/Google Calendar/);

    const repoLink = screen.getByRole('link', { name: t.about.repoLinkText }) as HTMLAnchorElement;
    expect(repoLink.href).toBe(REPO_URL);
    expect(repoLink.target).toBe('_blank');
    expect(repoLink.rel).toContain('noopener');
    expect(repoLink.rel).toContain('noreferrer');
  });

  test('supports keyboard arrow navigation across tabs', () => {
    render(<App />);

    const themesTab = screen.getByRole('tab', { name: t.sidepanel.tabs.themes });
    themesTab.focus();
    fireEvent.keyDown(themesTab, { key: 'ArrowRight' });

    const darkModeTab = screen.getByRole('tab', { name: t.sidepanel.tabs.darkMode });
    expect(darkModeTab.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(darkModeTab);
  });

  test('New theme opens editor copied from active slot and saves as a new user theme', async () => {
    await updateSettings({ darkMode: 'always', darkThemeId: PRESETS[5]!.id });
    render(<App />);

    await screen.findByText(PRESETS[5]!.name);
    fireEvent.click(screen.getByRole('button', { name: t.themes.newTheme }));

    const nameInput = (await screen.findByRole('textbox', { name: /^name$/i })) as HTMLInputElement;
    expect(nameInput.value).toBe(`${PRESETS[5]!.name} copy`);

    fireEvent.change(nameInput, { target: { value: 'My Night Theme' } });
    fireEvent.click(screen.getByRole('button', { name: t.editor.save }));

    await screen.findByText('My Night Theme');
    const all = await listThemes();
    const created = all.find((th) => th.name === 'My Night Theme');
    expect(created).toBeTruthy();
    expect(created?.id.startsWith('user:')).toBe(true);
    expect(created?.colors).toEqual(PRESETS[5]!.colors);
  });

  test('Edit opens editor for user theme and switching tabs ends preview', async () => {
    const userTheme = {
      ...structuredClone(PRESETS[0]!),
      id: 'user:44444444-4444-4444-8444-444444444444',
      name: 'Editable Theme',
    };
    await saveTheme(userTheme);
    vi.spyOn(browser.tabs, 'query').mockResolvedValue([{ id: 77 }] as never);
    const sendMessage = vi.spyOn(browser.tabs, 'sendMessage').mockResolvedValue(undefined);

    render(<App />);
    const title = await screen.findByText('Editable Theme');
    const row = title.closest('li')!;
    fireEvent.click(within(row).getByRole('button', { name: t.themes.edit }));

    const bg0Input = await screen.findByRole('textbox', { name: /page background/i });
    vi.useFakeTimers();
    fireEvent.change(bg0Input, { target: { value: '#123456' } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(150);
    });
    expect(sendMessage).toHaveBeenCalledWith(77, expect.objectContaining({ type: 'oc/preview' }));

    // Switching tabs unmounts ThemeEditor and ends preview
    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: t.sidepanel.tabs.about }));
      await Promise.resolve();
    });
    expect(sendMessage.mock.calls.at(-1)).toEqual([77, { type: 'oc/preview-end' }]);
  });

  test('opens to requested tab from session storage on mount and switches live when already open', async () => {
    await requestSidepanelTab('calendar');
    render(<App />);

    expect(await screen.findByRole('heading', { name: t.calendar.heading })).toBeTruthy();
    expect(screen.getByRole('tab', { name: t.sidepanel.tabs.calendar }).getAttribute('aria-selected')).toBe('true');

    await requestSidepanelTab('sites');
    expect(await screen.findByText(t.sites.help)).toBeTruthy();
    expect(screen.getByRole('tab', { name: t.sidepanel.tabs.sites }).getAttribute('aria-selected')).toBe('true');
  });
});
