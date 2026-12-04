import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import ThemeEditor from '../../../src/entrypoints/sidepanel/sections/ThemeEditor';
import { endPreview, PREVIEW_PORT_NAME, sendPreview } from '../../../src/lib/preview';
import { getTheme, saveTheme } from '../../../src/lib/storage/themes-store';
import { PRESETS } from '../../../src/lib/themes/presets';
import type { Theme } from '../../../src/lib/themes/schema';

const USER_THEME_ID = 'user:33333333-3333-4333-8333-333333333333';

function makeDraft(overrides: Partial<Theme> = {}): Theme {
  return {
    ...structuredClone(PRESETS[0]!),
    id: USER_THEME_ID,
    name: 'My Theme',
    ...overrides,
  };
}

function mockActiveTab(tabId: number) {
  return vi.spyOn(browser.tabs, 'query').mockResolvedValue([{ id: tabId }] as never);
}

beforeEach(() => {
  fakeBrowser.reset();
});

afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  await endPreview();
  vi.restoreAllMocks();
});

describe('ThemeEditor', () => {
  test('valid edit sends one debounced preview', async () => {
    vi.useFakeTimers();
    mockActiveTab(42);
    const sendMessage = vi.spyOn(browser.tabs, 'sendMessage').mockResolvedValue(undefined);
    const draft = makeDraft();

    render(<ThemeEditor initialTheme={draft} onClose={vi.fn()} />);

    const bg0Input = screen.getByRole('textbox', { name: /page background/i });
    fireEvent.change(bg0Input, { target: { value: '#111111' } });
    fireEvent.change(bg0Input, { target: { value: '#222222' } });
    fireEvent.change(bg0Input, { target: { value: '#334455' } });

    expect(sendMessage).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(150);
    });

    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith(
      42,
      expect.objectContaining({
        type: 'oc/preview',
        dark: draft.dark,
        varsCss: expect.stringContaining('--oc-bg-0:#334455'),
      }),
    );
  });

  test('invalid url shows error, no preview', async () => {
    vi.useFakeTimers();
    mockActiveTab(42);
    const sendMessage = vi.spyOn(browser.tabs, 'sendMessage').mockResolvedValue(undefined);
    const draft = makeDraft();

    render(<ThemeEditor initialTheme={draft} onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole('radio', { name: /image url/i }));
    const urlInput = screen.getByRole('textbox', { name: /sidebar image url/i });
    fireEvent.change(urlInput, { target: { value: 'javascript:x' } });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    const alerts = screen.getAllByRole('alert');
    expect(alerts.length).toBeGreaterThan(0);
    expect(alerts.some((el) => /https:\/\//i.test(el.textContent ?? ''))).toBe(true);
    expect(sendMessage).not.toHaveBeenCalled();
    expect((screen.getByRole('button', { name: /^save$/i }) as HTMLButtonElement).disabled).toBe(true);
  });

  test('save persists and ends preview', async () => {
    vi.useFakeTimers();
    mockActiveTab(42);
    const sendMessage = vi.spyOn(browser.tabs, 'sendMessage').mockResolvedValue(undefined);
    const onClose = vi.fn();
    const draft = makeDraft();
    await saveTheme(draft);

    render(<ThemeEditor initialTheme={draft} onClose={onClose} />);

    const nameInput = screen.getByRole('textbox', { name: /^name$/i });
    fireEvent.change(nameInput, { target: { value: 'Updated Theme' } });
    const bg0Input = screen.getByRole('textbox', { name: /page background/i });
    fireEvent.change(bg0Input, { target: { value: '#abcdef' } });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(150);
    });
    expect(sendMessage).toHaveBeenCalledWith(42, expect.objectContaining({ type: 'oc/preview' }));

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
      await Promise.resolve();
    });

    const saved = await getTheme(USER_THEME_ID);
    expect(saved).toEqual({
      ...draft,
      name: 'Updated Theme',
      colors: { ...draft.colors, bg0: '#abcdef' },
    });
    expect(sendMessage.mock.calls.at(-1)).toEqual([42, { type: 'oc/preview-end' }]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('cancel ends preview without saving', async () => {
    vi.useFakeTimers();
    mockActiveTab(42);
    const sendMessage = vi.spyOn(browser.tabs, 'sendMessage').mockResolvedValue(undefined);
    const onClose = vi.fn();
    const draft = makeDraft();
    await saveTheme(draft);

    render(<ThemeEditor initialTheme={draft} onClose={onClose} />);

    const bg0Input = screen.getByRole('textbox', { name: /page background/i });
    fireEvent.change(bg0Input, { target: { value: '#123456' } });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(150);
    });
    expect(sendMessage).toHaveBeenCalledWith(42, expect.objectContaining({ type: 'oc/preview' }));

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }));
      await Promise.resolve();
    });

    expect(sendMessage.mock.calls.at(-1)).toEqual([42, { type: 'oc/preview-end' }]);
    expect(await getTheme(USER_THEME_ID)).toEqual(draft);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('pending debounced preview is cancelled by cancel and unmount', async () => {
    vi.useFakeTimers();
    mockActiveTab(42);
    const sendMessage = vi.spyOn(browser.tabs, 'sendMessage').mockResolvedValue(undefined);
    const onClose = vi.fn();

    const { unmount } = render(<ThemeEditor initialTheme={makeDraft()} onClose={onClose} />);

    const bg0Input = screen.getByRole('textbox', { name: /page background/i });
    fireEvent.change(bg0Input, { target: { value: '#123456' } });

    // Cancel before 150ms elapses
    fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }));
    unmount();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    expect(sendMessage).not.toHaveBeenCalled();
  });

  test('supports dark toggle, gradient sidebar, font select, card palette reorder, and card images', async () => {
    vi.useFakeTimers();
    mockActiveTab(42);
    const sendMessage = vi.spyOn(browser.tabs, 'sendMessage').mockResolvedValue(undefined);
    const onClose = vi.fn();
    const draft = makeDraft({
      dark: false,
      font: null,
      cardPalette: ['#111111', '#222222'],
      cardImages: [],
    });

    render(<ThemeEditor initialTheme={draft} onClose={onClose} />);

    // Toggle dark mode
    fireEvent.click(screen.getByRole('radio', { name: /^dark$/i }));

    // Gradient sidebar
    fireEvent.click(screen.getByRole('radio', { name: /gradient/i }));
    fireEvent.change(screen.getByRole('textbox', { name: /gradient start/i }), {
      target: { value: '#102030' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: /gradient end/i }), {
      target: { value: '#405060' },
    });

    // Font select
    fireEvent.change(screen.getByRole('combobox', { name: /^font$/i }), {
      target: { value: 'Inter' },
    });

    // Card palette: reorder second color up, add a third color
    fireEvent.click(screen.getByRole('button', { name: /move up.*2/i }));
    fireEvent.click(screen.getByRole('button', { name: /add color/i }));

    // Card image: add and enter valid URL
    fireEvent.click(screen.getByRole('button', { name: /add image/i }));
    const cardImgInput = screen.getByRole('textbox', { name: /card image url 1/i });
    fireEvent.change(cardImgInput, { target: { value: 'https://cdn.example.com/bg.png' } });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(150);
    });

    expect(sendMessage).toHaveBeenCalledWith(
      42,
      expect.objectContaining({
        type: 'oc/preview',
        dark: true,
        fontHref: expect.stringContaining('Inter'),
        varsCss: expect.stringContaining('linear-gradient(#102030, #405060)'),
      }),
    );

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
      await Promise.resolve();
    });

    const saved = await getTheme(USER_THEME_ID);
    expect(saved?.dark).toBe(true);
    expect(saved?.font).toBe('Inter');
    expect(saved?.sidebarStyle).toEqual({ kind: 'gradient', from: '#102030', to: '#405060' });
    expect(saved?.cardPalette.slice(0, 2)).toEqual(['#222222', '#111111']);
    expect(saved?.cardPalette).toHaveLength(3);
    expect(saved?.cardImages).toEqual(['https://cdn.example.com/bg.png']);
  });

  test('disables Add buttons at the schema list limit of 20', () => {
    const draft = makeDraft({
      cardPalette: Array.from({ length: 20 }, () => '#112233'),
      cardImages: Array.from({ length: 20 }, (_, i) => `https://example.com/${i}.png`),
    });

    render(<ThemeEditor initialTheme={draft} onClose={vi.fn()} />);

    expect((screen.getByRole('button', { name: /add color/i }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: /add image/i }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('preview helper', () => {
  test('ends preview on old tab when active tab changes', async () => {
    const query = vi
      .spyOn(browser.tabs, 'query')
      .mockResolvedValueOnce([{ id: 10 }] as never)
      .mockResolvedValueOnce([{ id: 20 }] as never);
    const sendMessage = vi.spyOn(browser.tabs, 'sendMessage').mockResolvedValue(undefined);

    const draft = makeDraft();
    await sendPreview(draft);
    await sendPreview(draft);
    await endPreview();

    expect(query).toHaveBeenCalledTimes(2);
    expect(sendMessage.mock.calls).toEqual([
      [10, expect.objectContaining({ type: 'oc/preview' })],
      [10, { type: 'oc/preview-end' }],
      [20, expect.objectContaining({ type: 'oc/preview' })],
      [20, { type: 'oc/preview-end' }],
    ]);
  });

  test('endPreview is a no-op when no tab was previewed', async () => {
    const sendMessage = vi.spyOn(browser.tabs, 'sendMessage').mockResolvedValue(undefined);
    await endPreview();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  test('swallows sendMessage errors silently and connects preview port', async () => {
    mockActiveTab(99);
    const sendMessage = vi.spyOn(browser.tabs, 'sendMessage').mockRejectedValue(new Error('No receiver'));
    const postMessage = vi.fn();
    const disconnect = vi.fn();
    const connect = vi.spyOn(browser.runtime, 'connect').mockReturnValue({
      name: PREVIEW_PORT_NAME,
      postMessage,
      disconnect,
      onDisconnect: { addListener: vi.fn(), removeListener: vi.fn() },
      onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
    } as never);

    await expect(sendPreview(makeDraft())).resolves.toBeUndefined();
    expect(connect).toHaveBeenCalledWith({ name: PREVIEW_PORT_NAME });
    expect(postMessage).toHaveBeenCalledWith({ tabIds: [99] });

    await expect(endPreview()).resolves.toBeUndefined();
    expect(postMessage).toHaveBeenCalledWith({ tabIds: [] });
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledTimes(2);
  });
});
