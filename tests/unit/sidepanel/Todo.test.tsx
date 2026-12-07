import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import TodoSection from '../../../src/entrypoints/sidepanel/sections/Todo';
import { knownCoursesKey } from '../../../src/lib/storage/known-courses';
import { updateCardSettings } from '../../../src/lib/storage/settings';
import { getTodoSettings } from '../../../src/lib/storage/todo-settings';
import { t } from '../../../src/lib/strings';

beforeEach(() => {
  fakeBrowser.reset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Side panel To-do section', () => {
  test('renders enable toggle, unified week-default time window select, hide-idle default on, includeCanvasMissing toggle, and shared note', async () => {
    render(<TodoSection />);

    const enableSwitch = await screen.findByRole('switch', { name: t.todo.enableLabel });
    const hintId = enableSwitch.getAttribute('aria-describedby');
    expect(hintId).toBeTruthy();
    expect(document.getElementById(hintId!)?.textContent).toBe(t.todo.enableHint);

    const windowSelect = screen.getByLabelText(t.todo.windowLabel) as HTMLSelectElement;
    expect(windowSelect.value).toBe('week');
    expect(screen.queryByLabelText(t.todo.upcomingDaysLabel)).toBeNull();
    expect(screen.queryByLabelText(t.todo.lookbackDaysLabel)).toBeNull();

    const hideIdleSwitch = screen.getByRole('switch', { name: t.todo.progressHideIdleLabel });
    expect(hideIdleSwitch.getAttribute('aria-checked')).toBe('true');

    expect(screen.getByRole('switch', { name: t.todo.includeCanvasMissingLabel })).toBeTruthy();
    expect(screen.getByText(t.todo.sharedWithCardsNote)).toBeTruthy();
    expect(screen.queryByText(t.todo.fullWidthNotice)).toBeNull();
  });

  test('persists toggles and custom Past/Next numeric inputs when Custom window is selected', async () => {
    render(<TodoSection />);

    const enableSwitch = await screen.findByRole('switch', { name: t.todo.enableLabel });
    const missingSwitch = screen.getByRole('switch', { name: t.todo.includeCanvasMissingLabel });
    const windowSelect = screen.getByLabelText(t.todo.windowLabel) as HTMLSelectElement;

    fireEvent.click(enableSwitch);
    fireEvent.click(missingSwitch);
    fireEvent.change(windowSelect, { target: { value: 'custom' } });

    const upcomingInput = (await screen.findByLabelText(
      t.todo.upcomingDaysLabel,
    )) as HTMLInputElement;
    const lookbackInput = screen.getByLabelText(t.todo.lookbackDaysLabel) as HTMLInputElement;

    fireEvent.change(upcomingInput, { target: { value: '250' } });
    fireEvent.blur(upcomingInput);
    fireEvent.change(lookbackInput, { target: { value: '-5' } });
    fireEvent.blur(lookbackInput);

    await waitFor(async () => {
      const saved = await getTodoSettings();
      expect(saved.enabled).toBe(false);
      expect(saved.includeCanvasMissing).toBe(false);
      expect(saved.progressTimeframe).toBe('custom');
      expect(saved.upcomingDays).toBe(180);
      expect(saved.lookbackDays).toBe(0);
    });
  });

  test('shows full-width dashboard notice only when cardSettings.fullWidth is true', async () => {
    render(<TodoSection />);
    await screen.findByRole('switch', { name: t.todo.enableLabel });
    expect(screen.queryByText(t.todo.fullWidthNotice)).toBeNull();

    await act(async () => {
      await updateCardSettings({ fullWidth: true });
    });

    expect(await screen.findByText(t.todo.fullWidthNotice)).toBeTruthy();

    await act(async () => {
      await updateCardSettings({ fullWidth: false });
    });

    await waitFor(() => {
      expect(screen.queryByText(t.todo.fullWidthNotice)).toBeNull();
    });
  });

  test('persists to-do font family and clamped font size', async () => {
    render(<TodoSection />);

    const fontSelect = (await screen.findByLabelText(t.todo.fontLabel)) as HTMLSelectElement;
    const fontSizeInput = screen.getByLabelText(t.todo.fontSizeLabel) as HTMLInputElement;

    fireEvent.change(fontSelect, { target: { value: 'Lora' } });
    await waitFor(async () => {
      expect((await getTodoSettings()).font).toBe('Lora');
    });

    fireEvent.change(fontSelect, { target: { value: 'system-serif' } });
    await waitFor(async () => {
      expect((await getTodoSettings()).font).toBe('system-serif');
    });

    fireEvent.change(fontSelect, { target: { value: '' } });
    await waitFor(async () => {
      expect((await getTodoSettings()).font).toBeNull();
    });

    fireEvent.change(fontSizeInput, { target: { value: '25' } });
    fireEvent.blur(fontSizeInput);
    await waitFor(async () => {
      expect((await getTodoSettings()).fontSize).toBe(18);
    });

    fireEvent.change(fontSizeInput, { target: { value: '8' } });
    fireEvent.blur(fontSizeInput);
    await waitFor(async () => {
      expect((await getTodoSettings()).fontSize).toBe(11);
    });
  });

  test('persists progress bar, announcements, completed tab, and per-course filter settings', async () => {
    const origin = 'https://school.instructure.com';
    await fakeBrowser.storage.local.set({
      [knownCoursesKey(origin)]: [
        { id: '101', name: 'Biology 101' },
        { id: '102', name: 'Calculus II' },
      ],
    });

    render(<TodoSection />);
    await screen.findByRole('switch', { name: t.todo.progressEnableLabel });

    // Time window select & progress bar toggles
    const windowSelect = screen.getByLabelText(t.todo.windowLabel) as HTMLSelectElement;
    fireEvent.change(windowSelect, { target: { value: 'semester' } });
    fireEvent.click(screen.getByRole('switch', { name: t.todo.progressHideIdleLabel }));

    const progressFieldset = screen.getByText(t.todo.progressCoursesLabel).closest('fieldset')!;
    const progBioCheckbox = await within(progressFieldset).findByLabelText('Biology 101');
    fireEvent.click(progBioCheckbox);

    // Announcements controls
    fireEvent.click(screen.getByRole('switch', { name: t.todo.announcementsSnippetsLabel }));
    const annFieldset = screen.getByText(t.todo.announcementsCoursesLabel).closest('fieldset')!;
    const annCalcCheckbox = within(annFieldset).getByLabelText('Calculus II');
    fireEvent.click(annCalcCheckbox);

    // Completed controls
    fireEvent.click(screen.getByRole('switch', { name: t.todo.completedGradedFirstLabel }));
    fireEvent.change(screen.getByLabelText(t.todo.completedSortLabel), {
      target: { value: 'asc' },
    });
    fireEvent.click(screen.getByRole('switch', { name: t.todo.completedShowScoresLabel }));

    await waitFor(async () => {
      const saved = await getTodoSettings();
      expect(saved.progressTimeframe).toBe('semester');
      expect(saved.progressHideIdleCourses).toBe(false);
      expect(saved.disabledProgressCourses).toEqual([`${origin}|101`]);
      expect(saved.showAnnouncementSnippets).toBe(false);
      expect(saved.disabledAnnouncementCourses).toEqual([`${origin}|102`]);
      expect(saved.completedGradedFirst).toBe(false);
      expect(saved.completedSortDirection).toBe('asc');
      expect(saved.completedShowScores).toBe(false);
    });
  });
});
