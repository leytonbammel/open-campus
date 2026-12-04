import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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

  test('schedule inputs save', async () => {
    await settingsStore.updateSettings({ darkMode: 'schedule' });
    render(<DarkModeSection />);

    const startInput = (await screen.findByLabelText(t.darkMode.scheduleStartLabel)) as HTMLInputElement;
    const endInput = screen.getByLabelText(t.darkMode.scheduleEndLabel) as HTMLInputElement;

    fireEvent.change(startInput, { target: { value: '21:30' } });
    fireEvent.change(endInput, { target: { value: '06:15' } });

    await waitFor(async () => {
      const saved = await settingsStore.getSettings();
      expect(saved.darkSchedule).toEqual({ start: '21:30', end: '06:15' });
    });
  });

  test('invalid schedule time is not saved and shows inline error', async () => {
    await settingsStore.updateSettings({
      darkMode: 'schedule',
      darkSchedule: { start: '20:00', end: '07:00' },
    });
    const updateSpy = vi.spyOn(settingsStore, 'updateSettings');

    render(<DarkModeSection />);

    const startInput = (await screen.findByLabelText(t.darkMode.scheduleStartLabel)) as HTMLInputElement;
    fireEvent.change(startInput, { target: { value: '99:99' } });

    expect(await screen.findByText(t.darkMode.invalidTime)).toBeTruthy();
    expect(updateSpy).not.toHaveBeenCalled();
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
