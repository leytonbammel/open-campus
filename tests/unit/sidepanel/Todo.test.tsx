import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import TodoSection from '../../../src/entrypoints/sidepanel/sections/Todo';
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
  test('renders enable toggle with Canvas mark-done hint, windows inputs, includeCanvasMissing toggle, and shared-with-cards note', async () => {
    render(<TodoSection />);

    const enableSwitch = await screen.findByRole('switch', { name: t.todo.enableLabel });
    const hintId = enableSwitch.getAttribute('aria-describedby');
    expect(hintId).toBeTruthy();
    expect(document.getElementById(hintId!)?.textContent).toBe(t.todo.enableHint);
    expect(screen.getByLabelText(t.todo.upcomingDaysLabel)).toBeTruthy();
    expect(screen.getByLabelText(t.todo.lookbackDaysLabel)).toBeTruthy();
    expect(screen.getByRole('switch', { name: t.todo.includeCanvasMissingLabel })).toBeTruthy();
    expect(screen.getByText(t.todo.sharedWithCardsNote)).toBeTruthy();
    expect(screen.queryByText(t.todo.fullWidthNotice)).toBeNull();
  });

  test('persists toggles and clamped numeric inputs to todoSettings', async () => {
    render(<TodoSection />);

    const enableSwitch = await screen.findByRole('switch', { name: t.todo.enableLabel });
    const missingSwitch = screen.getByRole('switch', { name: t.todo.includeCanvasMissingLabel });
    const upcomingInput = screen.getByLabelText(t.todo.upcomingDaysLabel) as HTMLInputElement;
    const lookbackInput = screen.getByLabelText(t.todo.lookbackDaysLabel) as HTMLInputElement;

    fireEvent.click(enableSwitch);
    fireEvent.click(missingSwitch);

    await waitFor(async () => {
      const saved = await getTodoSettings();
      expect(saved.enabled).toBe(false);
      expect(saved.includeCanvasMissing).toBe(false);
    });

    fireEvent.change(upcomingInput, { target: { value: '50' } });
    fireEvent.blur(upcomingInput);
    fireEvent.change(lookbackInput, { target: { value: '0' } });
    fireEvent.blur(lookbackInput);

    await waitFor(async () => {
      const saved = await getTodoSettings();
      expect(saved.upcomingDays).toBe(28);
      expect(saved.lookbackDays).toBe(1);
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
});
