import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  DEFAULT_GRADE_CALCULATOR_SETTINGS,
  GRADE_CALC_FONT_SIZE_MAX,
  GRADE_CALC_FONT_SIZE_MIN,
  TARGET_PERCENT_MAX,
  TARGET_PERCENT_MIN,
  getGradeCalculatorSettings,
  updateGradeCalculatorSettings,
  watchGradeCalculatorSettings,
} from '../../../src/lib/storage/grade-calculator-settings';

beforeEach(() => {
  fakeBrowser.reset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('gradeCalculatorSettings', () => {
  test('returns DEFAULT_GRADE_CALCULATOR_SETTINGS when storage is empty', async () => {
    expect(await getGradeCalculatorSettings()).toEqual(DEFAULT_GRADE_CALCULATOR_SETTINGS);
    expect(DEFAULT_GRADE_CALCULATOR_SETTINGS).toEqual({
      enabled: true,
      defaultTargetPercent: 90,
      showPresets: true,
      showGroupBreakdown: true,
      font: null,
      fontSize: 14,
    });
  });

  test('validates and clamps target percent, font, and fontSize', async () => {
    await updateGradeCalculatorSettings({
      enabled: false,
      defaultTargetPercent: 93.46,
      showPresets: false,
      showGroupBreakdown: false,
      font: 'Inter',
      fontSize: 16.4,
    });
    expect(await getGradeCalculatorSettings()).toEqual({
      enabled: false,
      defaultTargetPercent: 93.5,
      showPresets: false,
      showGroupBreakdown: false,
      font: 'Inter',
      fontSize: 16,
    });

    await updateGradeCalculatorSettings({
      defaultTargetPercent: 500,
      font: 'system-mono',
      fontSize: 99,
    });
    expect(await getGradeCalculatorSettings()).toMatchObject({
      defaultTargetPercent: TARGET_PERCENT_MAX,
      font: 'system-mono',
      fontSize: GRADE_CALC_FONT_SIZE_MAX,
    });

    await updateGradeCalculatorSettings({
      defaultTargetPercent: -10,
      font: 'UnknownFont' as never,
      fontSize: 2,
    });
    expect(await getGradeCalculatorSettings()).toMatchObject({
      defaultTargetPercent: TARGET_PERCENT_MIN,
      font: 'system-mono',
      fontSize: GRADE_CALC_FONT_SIZE_MIN,
    });
  });

  test('recovers cleanly from corrupt storage values', async () => {
    await fakeBrowser.storage.sync.set({
      gradeCalculatorSettings: {
        enabled: 'nope',
        defaultTargetPercent: Number.NaN,
        showPresets: false,
      },
    });
    expect(await getGradeCalculatorSettings()).toEqual({
      ...DEFAULT_GRADE_CALCULATOR_SETTINGS,
      showPresets: false,
    });

    await fakeBrowser.storage.sync.set({ gradeCalculatorSettings: 123 });
    expect(await getGradeCalculatorSettings()).toEqual(DEFAULT_GRADE_CALCULATOR_SETTINGS);
  });

  test('watchGradeCalculatorSettings fires only on sync gradeCalculatorSettings changes', async () => {
    const seen: unknown[] = [];
    const stop = watchGradeCalculatorSettings((s) => seen.push(s));

    await fakeBrowser.storage.sync.set({ todoSettings: { enabled: false } });
    await fakeBrowser.storage.local.set({ gradeCalculatorSettings: { enabled: false } });
    await new Promise((r) => setTimeout(r, 0));
    expect(seen).toHaveLength(0);

    await updateGradeCalculatorSettings({ defaultTargetPercent: 85 });
    await new Promise((r) => setTimeout(r, 0));
    expect(seen).toEqual([
      {
        ...DEFAULT_GRADE_CALCULATOR_SETTINGS,
        defaultTargetPercent: 85,
      },
    ]);

    stop();
    await updateGradeCalculatorSettings({ enabled: false });
    await new Promise((r) => setTimeout(r, 0));
    expect(seen).toHaveLength(1);
  });
});
