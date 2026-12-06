import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import CardsSection from '../../../src/entrypoints/sidepanel/sections/Cards';
import { readKnownCourses } from '../../../src/lib/storage/known-courses';
import * as settingsStore from '../../../src/lib/storage/settings';
import { SettingsTooLargeError } from '../../../src/lib/storage/settings';
import { t } from '../../../src/lib/strings';

beforeEach(() => {
  fakeBrowser.reset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Side panel Cards section', () => {
  test('toggles every CardSettings boolean immediately', async () => {
    render(<CardsSection />);

    const toggleKeys: Array<keyof typeof t.cards.toggles> = [
      'useThemePalette',
      'useThemeImages',
      'gradient',
      'condensed',
      'hideOverlay',
      'showGrades',
      'gradesOnHover',
      'showCounts',
      'showAssignments',
      'showPastDue',
      'fullWidth',
    ];

    await screen.findByRole('switch', { name: t.cards.toggles.useThemePalette });

    for (const key of toggleKeys) {
      const toggle = screen.getByRole('switch', { name: t.cards.toggles[key] });
      fireEvent.click(toggle);
    }

    await waitFor(async () => {
      const saved = await settingsStore.getCardSettings();
      expect(saved.useThemePalette).toBe(false);
      expect(saved.useThemeImages).toBe(false);
      expect(saved.gradient).toBe(false);
      expect(saved.condensed).toBe(true);
      expect(saved.hideOverlay).toBe(true);
      expect(saved.showGrades).toBe(false);
      expect(saved.gradesOnHover).toBe(true);
      expect(saved.showCounts).toBe(false);
      expect(saved.showAssignments).toBe(false);
      expect(saved.showPastDue).toBe(false);
      expect(saved.fullWidth).toBe(true);
    });
  });

  test('full-width switch explains that it hides the To-Do sidebar', async () => {
    render(<CardsSection />);
    const toggle = await screen.findByRole('switch', { name: t.cards.toggles.fullWidth });
    const hintId = toggle.getAttribute('aria-describedby');
    expect(hintId).toBeTruthy();
    const hint = document.getElementById(hintId!);
    expect(hint?.textContent).toBe(t.cards.toggleHints.fullWidth);
    expect(t.cards.toggleHints.fullWidth).toMatch(/To-Do/);
    expect(t.cards.toggles.showPastDue).toBe('Show missing assignments first');
  });

  test('clicking one switch 4 times quickly settles on the 4th click in storage and UI', async () => {
    render(<CardsSection />);

    const toggle = await screen.findByRole('switch', { name: t.cards.toggles.condensed });
    expect(toggle.getAttribute('aria-checked')).toBe('false');

    // 4 rapid clicks: true -> false -> true -> false
    fireEvent.click(toggle);
    fireEvent.click(toggle);
    fireEvent.click(toggle);
    fireEvent.click(toggle);

    await waitFor(async () => {
      expect((await settingsStore.getCardSettings()).condensed).toBe(false);
      expect(toggle.getAttribute('aria-checked')).toBe('false');
    });

    // 3 rapid clicks: true -> false -> true
    fireEvent.click(toggle);
    fireEvent.click(toggle);
    fireEvent.click(toggle);

    await waitFor(async () => {
      expect((await settingsStore.getCardSettings()).condensed).toBe(true);
      expect(toggle.getAttribute('aria-checked')).toBe('true');
    });
  });

  test('assignment count debounces, clamps to 1-10, and flushes on blur', async () => {
    render(<CardsSection />);

    const countInput = (await screen.findByLabelText(t.cards.assignmentCountLabel)) as HTMLInputElement;
    vi.useFakeTimers();

    fireEvent.change(countInput, { target: { value: '7' } });
    expect((await settingsStore.getCardSettings()).assignmentCount).toBe(3);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(450);
    });
    expect((await settingsStore.getCardSettings()).assignmentCount).toBe(7);

    // Clamp > 10 and flush on blur
    fireEvent.change(countInput, { target: { value: '25' } });
    await act(async () => {
      fireEvent.blur(countInput);
      await Promise.resolve();
    });
    expect((await settingsStore.getCardSettings()).assignmentCount).toBe(10);

    // Clamp < 1 and flush on blur
    fireEvent.change(countInput, { target: { value: '0' } });
    await act(async () => {
      fireEvent.blur(countInput);
      await Promise.resolve();
    });
    expect((await settingsStore.getCardSettings()).assignmentCount).toBe(1);
  });

  test('shows empty state when no knownCourses exist', async () => {
    render(<CardsSection />);
    expect(await screen.findByText(t.cards.emptyCourses)).toBeTruthy();
  });

  test('renders flat list for single origin and grouped by hostname for multiple origins', async () => {
    await browser.storage.local.set({
      'knownCourses:https://school.instructure.com': [
        { id: '7', name: 'Organic Chemistry' },
        { id: '8', name: 'World History' },
      ],
    });

    const { unmount } = render(<CardsSection />);
    expect(await screen.findByRole('listitem', { name: 'Organic Chemistry' })).toBeTruthy();
    expect(screen.getByRole('listitem', { name: 'World History' })).toBeTruthy();
    expect(screen.queryByText('school.instructure.com')).toBeNull();
    unmount();

    await browser.storage.local.set({
      'knownCourses:https://other.instructure.com': [{ id: '9', name: 'Art Studio' }],
    });

    render(<CardsSection />);
    expect(await screen.findByText('school.instructure.com')).toBeTruthy();
    expect(screen.getByText('other.instructure.com')).toBeTruthy();
    expect(screen.getByRole('listitem', { name: 'Art Studio' })).toBeTruthy();
  });

  test('per-card color saves for that course (debounced and flushed on blur)', async () => {
    await browser.storage.local.set({
      'knownCourses:https://school.instructure.com': [{ id: '7', name: 'Organic Chemistry' }],
    });

    render(<CardsSection />);
    const row = await screen.findByRole('listitem', { name: 'Organic Chemistry' });

    vi.useFakeTimers();
    const colorInput = within(row).getByLabelText(/color picker/i) as HTMLInputElement;
    fireEvent.change(colorInput, { target: { value: '#abcdef' } });

    // Not written immediately before debounce expires
    expect((await settingsStore.getCardSettings()).perCardColors['7']).toBeUndefined();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(450);
    });

    expect((await settingsStore.getCardSettings()).perCardColors['7']).toBe('#abcdef');

    // Hex text field flushes on blur immediately
    const hexInput = within(row).getByLabelText(t.cards.courseColorLabel) as HTMLInputElement;
    fireEvent.change(hexInput, { target: { value: '#123456' } });
    await act(async () => {
      fireEvent.blur(hexInput);
      await Promise.resolve();
    });

    expect((await settingsStore.getCardSettings()).perCardColors['7']).toBe('#123456');
  });

  test('quick color edits on course A then course B both save without clobbering', async () => {
    await browser.storage.local.set({
      'knownCourses:https://school.instructure.com': [
        { id: '7', name: 'Organic Chemistry' },
        { id: '8', name: 'World History' },
      ],
    });

    render(<CardsSection />);
    const rowA = await screen.findByRole('listitem', { name: 'Organic Chemistry' });
    const rowB = screen.getByRole('listitem', { name: 'World History' });

    const hexA = within(rowA).getByLabelText(t.cards.courseColorLabel);
    const hexB = within(rowB).getByLabelText(t.cards.courseColorLabel);

    fireEvent.change(hexA, { target: { value: '#112233' } });
    fireEvent.blur(hexA);
    fireEvent.change(hexB, { target: { value: '#445566' } });
    fireEvent.blur(hexB);

    await waitFor(async () => {
      const saved = await settingsStore.getCardSettings();
      expect(saved.perCardColors['7']).toBe('#112233');
      expect(saved.perCardColors['8']).toBe('#445566');
    });
  });

  test('unmounting flushes pending debounced edits', async () => {
    await browser.storage.local.set({
      'knownCourses:https://school.instructure.com': [{ id: '7', name: 'Organic Chemistry' }],
    });

    const { unmount } = render(<CardsSection />);
    const row = await screen.findByRole('listitem', { name: 'Organic Chemistry' });
    const hexInput = within(row).getByLabelText(t.cards.courseColorLabel);

    fireEvent.change(hexInput, { target: { value: '#654321' } });
    // Unmount before 400ms debounce timer fires and without blurring
    unmount();

    await waitFor(async () => {
      expect((await settingsStore.getCardSettings()).perCardColors['7']).toBe('#654321');
    });
  });

  test('per-card image URL validates with isSafeImageUrl, clears when empty, and reset clears both', async () => {
    await browser.storage.local.set({
      'knownCourses:https://school.instructure.com': [{ id: '7', name: 'Organic Chemistry' }],
    });
    await settingsStore.updateCardSettings({
      perCardColors: { '7': '#abcdef' },
    });

    render(<CardsSection />);
    const row = await screen.findByRole('listitem', { name: 'Organic Chemistry' });
    const imageInput = within(row).getByLabelText(t.cards.courseImageLabel) as HTMLInputElement;

    // Invalid URL shows inline error and is not saved
    fireEvent.change(imageInput, { target: { value: 'javascript:alert(1)' } });
    expect(within(row).getByText(t.cards.invalidImageUrl)).toBeTruthy();
    fireEvent.blur(imageInput);
    expect((await settingsStore.getCardSettings()).perCardImages['7']).toBeUndefined();

    // Valid URL saves on blur
    fireEvent.change(imageInput, { target: { value: 'https://example.com/chem.png' } });
    expect(within(row).queryByText(t.cards.invalidImageUrl)).toBeNull();
    fireEvent.blur(imageInput);

    await waitFor(async () => {
      expect((await settingsStore.getCardSettings()).perCardImages['7']).toBe(
        'https://example.com/chem.png',
      );
    });

    // Reset button has accessible name including course name and removes both overrides
    const resetBtn = screen.getByRole('button', {
      name: `${t.cards.resetCourse} Organic Chemistry`,
    });
    fireEvent.click(resetBtn);

    await waitFor(async () => {
      const saved = await settingsStore.getCardSettings();
      expect(saved.perCardColors['7']).toBeUndefined();
      expect(saved.perCardImages['7']).toBeUndefined();
    });

    // Clearing image URL to empty removes override
    await settingsStore.updateCardSettings({
      perCardImages: { '7': 'https://example.com/chem2.png' },
    });
    await waitFor(() => {
      expect(imageInput.value).toBe('https://example.com/chem2.png');
    });
    fireEvent.change(imageInput, { target: { value: '' } });
    fireEvent.blur(imageInput);
    await waitFor(async () => {
      expect((await settingsStore.getCardSettings()).perCardImages['7']).toBeUndefined();
    });
  });

  test('readKnownCourses uses storage.local.getKeys when available to avoid reading unrelated keys', async () => {
    await browser.storage.local.set({
      savedThemes: { 'user:1': { name: 'Huge Theme' } },
      'knownCourses:https://school.instructure.com': [{ id: '7', name: 'Organic Chemistry' }],
    });

    const getKeysSpy = vi
      .spyOn(browser.storage.local, 'getKeys')
      .mockResolvedValue(['savedThemes', 'knownCourses:https://school.instructure.com'] as never);
    const getSpy = vi.spyOn(browser.storage.local, 'get');

    const groups = await readKnownCourses();
    expect(getKeysSpy).toHaveBeenCalledTimes(1);
    expect(getSpy).toHaveBeenCalledWith(['knownCourses:https://school.instructure.com']);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.courses).toEqual([{ id: '7', name: 'Organic Chemistry' }]);
  });

  test('too-large error shown', async () => {
    vi.spyOn(settingsStore, 'updateCardSettings').mockRejectedValue(
      new SettingsTooLargeError('cardSettings'),
    );

    render(<CardsSection />);
    const toggle = await screen.findByRole('switch', { name: t.cards.toggles.condensed });
    fireEvent.click(toggle);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(t.cards.tooLarge);
  });

  test('generic error shown for other save failures without leaking err.message', async () => {
    vi.spyOn(settingsStore, 'updateCardSettings').mockRejectedValue(new Error('internal failure'));

    render(<CardsSection />);
    const toggle = await screen.findByRole('switch', { name: t.cards.toggles.condensed });
    fireEvent.click(toggle);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(t.cards.saveError);
    expect(alert.textContent).not.toContain('internal failure');
  });

  test('persists card details font family and clamped font size', async () => {
    render(<CardsSection />);

    const fontSelect = (await screen.findByLabelText(t.cards.fontLabel)) as HTMLSelectElement;
    const fontSizeInput = screen.getByLabelText(t.cards.fontSizeLabel) as HTMLInputElement;

    fireEvent.change(fontSelect, { target: { value: 'Inter' } });
    await waitFor(async () => {
      expect((await settingsStore.getCardSettings()).font).toBe('Inter');
    });

    fireEvent.change(fontSelect, { target: { value: 'system-mono' } });
    await waitFor(async () => {
      expect((await settingsStore.getCardSettings()).font).toBe('system-mono');
    });

    fireEvent.change(fontSelect, { target: { value: '' } });
    await waitFor(async () => {
      expect((await settingsStore.getCardSettings()).font).toBeNull();
    });

    fireEvent.change(fontSizeInput, { target: { value: '24' } });
    fireEvent.blur(fontSizeInput);
    await waitFor(async () => {
      expect((await settingsStore.getCardSettings()).fontSize).toBe(18);
    });

    fireEvent.change(fontSizeInput, { target: { value: '6' } });
    fireEvent.blur(fontSizeInput);
    await waitFor(async () => {
      expect((await settingsStore.getCardSettings()).fontSize).toBe(10);
    });
  });
});
