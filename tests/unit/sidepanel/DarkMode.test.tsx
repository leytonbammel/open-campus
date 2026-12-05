import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import DarkModeSection from '../../../src/entrypoints/sidepanel/sections/DarkMode';
import * as settingsStore from '../../../src/lib/storage/settings';
import { saveTheme } from '../../../src/lib/storage/themes-store';
import { t } from '../../../src/lib/strings';
import { PRESETS } from '../../../src/lib/themes/presets';

beforeEach(() => {
  fakeBrowser.reset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Side panel DarkMode section', () => {
  test('renders light and dark theme selects with all themes and saves selections', async () => {
    const customTheme = {
      ...structuredClone(PRESETS[0]!),
      id: 'user:11111111-1111-4111-8111-111111111111',
      name: 'My Custom Theme',
    };
    await saveTheme(customTheme);

    render(<DarkModeSection />);

    const lightSelect = (await screen.findByLabelText(t.darkMode.lightThemeLabel)) as HTMLSelectElement;
    const darkSelect = screen.getByLabelText(t.darkMode.darkThemeLabel) as HTMLSelectElement;

    await waitFor(() => {
      expect(lightSelect.options.length).toBe(PRESETS.length + 1);
      expect(darkSelect.options.length).toBe(PRESETS.length + 1);
    });

    fireEvent.change(lightSelect, { target: { value: customTheme.id } });
    fireEvent.change(darkSelect, { target: { value: PRESETS[4]!.id } });

    await waitFor(async () => {
      const saved = await settingsStore.getSettings();
      expect(saved.lightThemeId).toBe(customTheme.id);
      expect(saved.darkThemeId).toBe(PRESETS[4]!.id);
    });
  });

  test('switches dark mode and only shows schedule inputs when mode is schedule', async () => {
    render(<DarkModeSection />);

    const modeSelect = (await screen.findByLabelText(t.darkMode.modeLabel)) as HTMLSelectElement;
    expect(screen.queryByLabelText(t.darkMode.scheduleStartLabel)).toBeNull();
    expect(screen.queryByLabelText(t.darkMode.scheduleEndLabel)).toBeNull();

    fireEvent.change(modeSelect, { target: { value: 'always' } });
    await waitFor(async () => {
      expect((await settingsStore.getSettings()).darkMode).toBe('always');
    });
    expect(screen.queryByLabelText(t.darkMode.scheduleStartLabel)).toBeNull();

    fireEvent.change(modeSelect, { target: { value: 'schedule' } });
    await waitFor(async () => {
      expect((await settingsStore.getSettings()).darkMode).toBe('schedule');
    });
    expect(screen.getByLabelText(t.darkMode.scheduleStartLabel)).toBeTruthy();
    expect(screen.getByLabelText(t.darkMode.scheduleEndLabel)).toBeTruthy();
  });

  test('rapid 4x DarkMode select changes settle on the 4th value', async () => {
    render(<DarkModeSection />);

    const modeSelect = (await screen.findByLabelText(t.darkMode.modeLabel)) as HTMLSelectElement;

    fireEvent.change(modeSelect, { target: { value: 'always' } });
    fireEvent.change(modeSelect, { target: { value: 'never' } });
    fireEvent.change(modeSelect, { target: { value: 'schedule' } });
    fireEvent.change(modeSelect, { target: { value: 'always' } });

    await waitFor(async () => {
      expect((await settingsStore.getSettings()).darkMode).toBe('always');
      expect(modeSelect.value).toBe('always');
    });
  });

  test('schedule inputs save (debounced and flushed on blur)', async () => {
    await settingsStore.updateSettings({ darkMode: 'schedule' });
    render(<DarkModeSection />);

    const startInput = (await screen.findByLabelText(t.darkMode.scheduleStartLabel)) as HTMLInputElement;
    const endInput = screen.getByLabelText(t.darkMode.scheduleEndLabel) as HTMLInputElement;

    vi.useFakeTimers();
    fireEvent.change(startInput, { target: { value: '21:30' } });
    // Debounced: not saved immediately before 400ms or blur
    expect((await settingsStore.getSettings()).darkSchedule.start).toBe('20:00');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(450);
    });
    expect((await settingsStore.getSettings()).darkSchedule.start).toBe('21:30');

    // Blur flushes immediately
    fireEvent.change(endInput, { target: { value: '06:15' } });
    await act(async () => {
      fireEvent.blur(endInput);
      await Promise.resolve();
    });

    expect((await settingsStore.getSettings()).darkSchedule).toEqual({ start: '21:30', end: '06:15' });
  });

  test('invalid schedule time is not saved and shows inline error only on blur', async () => {
    await settingsStore.updateSettings({
      darkMode: 'schedule',
      darkSchedule: { start: '20:00', end: '07:00' },
    });
    const updateSpy = vi.spyOn(settingsStore, 'updateSettings');

    render(<DarkModeSection />);

    const startInput = (await screen.findByLabelText(t.darkMode.scheduleStartLabel)) as HTMLInputElement;
    fireEvent.focus(startInput);
    fireEvent.change(startInput, { target: { value: '22:45' } });

    // External settings echo does not overwrite mid-edit draft
    await act(async () => {
      await settingsStore.updateSettings({ lightThemeId: PRESETS[1]!.id });
    });
    expect(startInput.value).toBe('22:45');

    // Clear to invalid time: no error alert mid-edit before blur
    fireEvent.change(startInput, { target: { value: '' } });
    expect(screen.queryByText(t.darkMode.invalidTime)).toBeNull();

    // On blur, inline error appears and schedule was never saved with invalid value
    fireEvent.blur(startInput);
    expect(await screen.findByText(t.darkMode.invalidTime)).toBeTruthy();
    expect(updateSpy).not.toHaveBeenCalledWith(expect.objectContaining({ darkSchedule: expect.anything() }));
    expect((await settingsStore.getSettings()).darkSchedule).toEqual({ start: '20:00', end: '07:00' });
  });

  test('shows generic alert error when saving fails without leaking err.message', async () => {
    vi.spyOn(settingsStore, 'updateSettings').mockRejectedValue(new Error('secret internal error'));
    render(<DarkModeSection />);

    const modeSelect = await screen.findByLabelText(t.darkMode.modeLabel);
    fireEvent.change(modeSelect, { target: { value: 'never' } });

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(t.darkMode.saveError);
    expect(alert.textContent).not.toContain('secret internal error');
  });
});
