import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import Sites from '../../../src/entrypoints/sidepanel/sections/Sites';
import { t } from '../../../src/lib/strings';

const SCHOOL = 'https://canvas.school.edu/*';
const OTHER = 'https://lms.other.org/*';

let granted: string[] = [];
let addedListeners: Array<() => void> = [];
let removedListeners: Array<() => void> = [];

beforeEach(() => {
  fakeBrowser.reset();
  granted = [];
  addedListeners = [];
  removedListeners = [];
  vi.spyOn(browser.runtime, 'getManifest').mockReturnValue({
    manifest_version: 3,
    name: 'open-canvas',
    version: '0.1.0',
    host_permissions: ['https://*.instructure.com/*'],
  } as ReturnType<typeof browser.runtime.getManifest>);
  vi.spyOn(browser.permissions, 'getAll').mockImplementation(async () => ({
    origins: [...granted],
    permissions: [],
  }));
  vi.spyOn(browser.permissions.onAdded, 'addListener').mockImplementation((fn) => {
    addedListeners.push(fn as () => void);
  });
  vi.spyOn(browser.permissions.onRemoved, 'addListener').mockImplementation((fn) => {
    removedListeners.push(fn as () => void);
  });
  vi.spyOn(browser.permissions.onAdded, 'removeListener').mockImplementation((fn) => {
    addedListeners = addedListeners.filter((l) => l !== fn);
  });
  vi.spyOn(browser.permissions.onRemoved, 'removeListener').mockImplementation((fn) => {
    removedListeners = removedListeners.filter((l) => l !== fn);
  });
  vi.spyOn(browser.runtime, 'sendMessage').mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Sites section', () => {
  test('lists granted custom sites by hostname with help text', async () => {
    granted = ['https://*.instructure.com/*', SCHOOL, OTHER, 'https://*/*'];
    render(<Sites />);

    expect(await screen.findByText('canvas.school.edu')).toBeTruthy();
    expect(screen.getByText('lms.other.org')).toBeTruthy();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByText(t.sites.help)).toBeTruthy();
    expect(screen.getByRole('button', { name: `${t.sites.remove} canvas.school.edu` })).toBeTruthy();
  });

  test('shows an empty state when there are no custom sites', async () => {
    granted = ['https://*.instructure.com/*'];
    render(<Sites />);
    expect(await screen.findByText(t.sites.empty)).toBeTruthy();
    expect(screen.queryByRole('listitem')).toBeNull();
  });

  test('Remove revokes exactly that site and refreshes the list', async () => {
    granted = [SCHOOL, OTHER];
    const remove = vi.spyOn(browser.permissions, 'remove').mockImplementation(async ({ origins }) => {
      granted = granted.filter((o) => !origins?.includes(o));
      return true;
    });
    render(<Sites />);

    fireEvent.click(await screen.findByRole('button', { name: `${t.sites.remove} canvas.school.edu` }));

    await waitFor(() => expect(screen.queryByText('canvas.school.edu')).toBeNull());
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith({ origins: [SCHOOL] });
    expect(browser.runtime.sendMessage).toHaveBeenCalledWith({ type: 'oc/sites-changed' });
    expect(screen.getByText('lms.other.org')).toBeTruthy();
  });

  test('a rapid double click removes only once', async () => {
    granted = [SCHOOL];
    const remove = vi.spyOn(browser.permissions, 'remove').mockReturnValue(new Promise(() => {}) as never);
    render(<Sites />);
    const button = await screen.findByRole('button', { name: `${t.sites.remove} canvas.school.edu` });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(remove).toHaveBeenCalledTimes(1);
  });

  test('shows a fixed error when removal fails', async () => {
    granted = [SCHOOL];
    vi.spyOn(browser.permissions, 'remove').mockRejectedValue(new Error('internal-secret-remove'));
    render(<Sites />);
    fireEvent.click(await screen.findByRole('button', { name: `${t.sites.remove} canvas.school.edu` }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(t.sites.removeError);
    expect(screen.getByText('canvas.school.edu')).toBeTruthy();
  });

  test('shows a fixed error when loading fails', async () => {
    vi.spyOn(browser.permissions, 'getAll').mockRejectedValue(new Error('internal-secret-load'));
    render(<Sites />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(t.sites.loadError);
  });

  test('refreshes on permission changes and stops listening on unmount', async () => {
    granted = [];
    const { unmount } = render(<Sites />);
    await screen.findByText(t.sites.empty);

    granted = [SCHOOL];
    addedListeners.forEach((fn) => fn());
    expect(await screen.findByText('canvas.school.edu')).toBeTruthy();

    granted = [];
    removedListeners.forEach((fn) => fn());
    expect(await screen.findByText(t.sites.empty)).toBeTruthy();

    unmount();
    expect(addedListeners).toHaveLength(0);
    expect(removedListeners).toHaveLength(0);
  });
});
