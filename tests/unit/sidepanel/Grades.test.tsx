import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import GradesSection from '../../../src/entrypoints/sidepanel/sections/Grades';
import { getGradeCalculatorSettings } from '../../../src/lib/storage/grade-calculator-settings';
import { t } from '../../../src/lib/strings';

beforeEach(() => {
  fakeBrowser.reset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Side panel Grades section', () => {
  test('renders controls and persists toggles, clamped target percent, font, and fontSize', async () => {
    render(<GradesSection />);

    const enableSwitch = await screen.findByRole('switch', { name: t.grades.enableLabel });
    expect(enableSwitch.getAttribute('aria-checked')).toBe('true');

    fireEvent.click(enableSwitch);
    fireEvent.click(screen.getByRole('switch', { name: t.grades.showPresetsLabel }));
    fireEvent.click(screen.getByRole('switch', { name: t.grades.showGroupBreakdownLabel }));

    const targetInput = screen.getByLabelText(t.grades.defaultTargetLabel) as HTMLInputElement;
    fireEvent.change(targetInput, { target: { value: '93.5' } });
    fireEvent.blur(targetInput);

    const fontSelect = screen.getByLabelText(t.grades.fontLabel) as HTMLSelectElement;
    fireEvent.change(fontSelect, { target: { value: 'Inter' } });

    const fontSizeInput = screen.getByLabelText(t.grades.fontSizeLabel) as HTMLInputElement;
    fireEvent.change(fontSizeInput, { target: { value: '25' } });
    fireEvent.blur(fontSizeInput);

    await waitFor(async () => {
      const saved = await getGradeCalculatorSettings();
      expect(saved).toEqual({
        enabled: false,
        defaultTargetPercent: 93.5,
        showPresets: false,
        showGroupBreakdown: false,
        font: 'Inter',
        fontSize: 18,
      });
    });

    fireEvent.change(targetInput, { target: { value: '0' } });
    fireEvent.blur(targetInput);
    await waitFor(async () => {
      expect((await getGradeCalculatorSettings()).defaultTargetPercent).toBe(1);
    });
  });
});
