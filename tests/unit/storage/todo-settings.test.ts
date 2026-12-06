import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  DEFAULT_TODO_SETTINGS,
  LOOKBACK_DAYS_MAX,
  LOOKBACK_DAYS_MIN,
  UPCOMING_DAYS_MAX,
  UPCOMING_DAYS_MIN,
  getTodoSettings,
  updateTodoSettings,
  watchTodoSettings,
} from '../../../src/lib/storage/todo-settings';

beforeEach(() => {
  fakeBrowser.reset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('todoSettings', () => {
  test('returns DEFAULT_TODO_SETTINGS when storage is empty', async () => {
    expect(await getTodoSettings()).toEqual(DEFAULT_TODO_SETTINGS);
    expect(DEFAULT_TODO_SETTINGS).toEqual({
      enabled: true,
      upcomingDays: 14,
      lookbackDays: 14,
      includeCanvasMissing: true,
      font: null,
      fontSize: 16,
    });
  });

  test('validates todo font and clamps fontSize to 11-18', async () => {
    await updateTodoSettings({ font: 'Lora', fontSize: 15.6 });
    expect(await getTodoSettings()).toMatchObject({ font: 'Lora', fontSize: 16 });

    await updateTodoSettings({ font: 'system-serif', fontSize: 5 });
    expect(await getTodoSettings()).toMatchObject({ font: 'system-serif', fontSize: 11 });

    await updateTodoSettings({ font: 'EvilFont' as never, fontSize: 40 });
    expect(await getTodoSettings()).toMatchObject({ font: 'system-serif', fontSize: 18 });

    await updateTodoSettings({ font: null });
    expect(await getTodoSettings()).toMatchObject({ font: null });
  });

  test('updateTodoSettings merges patches, clamps upcomingDays (1-28) and lookbackDays (1-60), and rounds floats', async () => {
    await updateTodoSettings({ enabled: false, upcomingDays: 10.6 });
    expect(await getTodoSettings()).toEqual({
      enabled: false,
      upcomingDays: 11,
      lookbackDays: 14,
      includeCanvasMissing: true,
      font: null,
      fontSize: 16,
    });

    await updateTodoSettings({ upcomingDays: 99, lookbackDays: -5 });
    expect(await getTodoSettings()).toEqual({
      enabled: false,
      upcomingDays: UPCOMING_DAYS_MAX,
      lookbackDays: LOOKBACK_DAYS_MIN,
      includeCanvasMissing: true,
      font: null,
      fontSize: 16,
    });

    await updateTodoSettings({ upcomingDays: 0, lookbackDays: 200, includeCanvasMissing: false });
    expect(await getTodoSettings()).toEqual({
      enabled: false,
      upcomingDays: UPCOMING_DAYS_MIN,
      lookbackDays: LOOKBACK_DAYS_MAX,
      includeCanvasMissing: false,
      font: null,
      fontSize: 16,
    });
  });

  test('drops corrupt or non-finite stored values key-by-key instead of throwing', async () => {
    await fakeBrowser.storage.sync.set({
      todoSettings: {
        enabled: 'yes',
        upcomingDays: Number.NaN,
        lookbackDays: 21,
        includeCanvasMissing: 0,
      },
    });

    expect(await getTodoSettings()).toEqual({
      ...DEFAULT_TODO_SETTINGS,
      lookbackDays: 21,
    });
  });

  test('non-object stored todoSettings falls back to defaults', async () => {
    await fakeBrowser.storage.sync.set({ todoSettings: 'corrupt' });
    expect(await getTodoSettings()).toEqual(DEFAULT_TODO_SETTINGS);
  });

  test('watchTodoSettings fires only on sync todoSettings changes and stops after unsubscribe', async () => {
    const seen: unknown[] = [];
    const stop = watchTodoSettings((s) => seen.push(s));

    await fakeBrowser.storage.sync.set({ settings: { themingEnabled: true } });
    await fakeBrowser.storage.local.set({ todoSettings: { enabled: true } });
    await new Promise((r) => setTimeout(r, 0));
    expect(seen).toHaveLength(0);

    await updateTodoSettings({ enabled: false, upcomingDays: 7 });
    await new Promise((r) => setTimeout(r, 0));
    expect(seen).toEqual([
      {
        ...DEFAULT_TODO_SETTINGS,
        enabled: false,
        upcomingDays: 7,
      },
    ]);

    stop();
    await updateTodoSettings({ lookbackDays: 30 });
    await new Promise((r) => setTimeout(r, 0));
    expect(seen).toHaveLength(1);
  });
});
