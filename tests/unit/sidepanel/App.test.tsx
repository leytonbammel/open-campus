import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import App from '../../../src/entrypoints/sidepanel/App';
import { REPO_URL, t } from '../../../src/lib/strings';

beforeEach(() => {
  fakeBrowser.reset();
  vi.spyOn(browser.runtime, 'getManifest').mockReturnValue({
    manifest_version: 3,
    name: 'open-canvas',
    version: '0.1.0',
  } as ReturnType<typeof browser.runtime.getManifest>);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Side panel App', () => {
  test('sets document.title from strings and renders tablist with 5 sections', async () => {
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
      t.sidepanel.tabs.sites,
      t.sidepanel.tabs.about,
    ]);
    expect(tabs[0]!.getAttribute('aria-selected')).toBe('true');
  });

  test('switches tabs to placeholders and About section', async () => {
    render(<App />);

    fireEvent.click(screen.getByRole('tab', { name: t.sidepanel.tabs.darkMode }));
    expect(screen.getByText(t.sidepanel.placeholders.darkMode)).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: t.sidepanel.tabs.cards }));
    expect(screen.getByText(t.sidepanel.placeholders.cards)).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: t.sidepanel.tabs.sites }));
    expect(screen.getByText(t.sidepanel.placeholders.sites)).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: t.sidepanel.tabs.about }));
    expect(screen.getByText('0.1.0')).toBeTruthy();
    expect(screen.getByText('MIT License')).toBeTruthy();
    expect(screen.getByText('open-canvas never sends your data anywhere.')).toBeTruthy();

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
});
