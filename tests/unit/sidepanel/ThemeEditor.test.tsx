import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import ThemeEditor from '../../../src/entrypoints/sidepanel/sections/ThemeEditor';
import { PREVIEW_PORT_NAME } from '../../../src/lib/messages';
import { endPreview, sendPreview } from '../../../src/lib/preview';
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
        cardPalette: ['#222222', '#111111', expect.stringMatching(/^#[0-9a-fA-F]{6}$/)],
        cardImages: ['https://cdn.example.com/bg.png'],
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

  test('unmount alone cancels a pending debounced preview without sending preview after preview-end', async () => {
    vi.useFakeTimers();
    mockActiveTab(42);
    const sendMessage = vi.spyOn(browser.tabs, 'sendMessage').mockResolvedValue(undefined);

    const { unmount } = render(<ThemeEditor initialTheme={makeDraft()} onClose={vi.fn()} />);

    const bg0Input = screen.getByRole('textbox', { name: /page background/i });
    // First edit fires preview so tab 42 is actively previewed
    fireEvent.change(bg0Input, { target: { value: '#111111' } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(150);
    });
    expect(sendMessage).toHaveBeenCalledTimes(1);

    // Second edit is pending when component unmounts (no Cancel click)
    fireEvent.change(bg0Input, { target: { value: '#222222' } });
    unmount();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect(sendMessage.mock.calls[1]).toEqual([42, { type: 'oc/preview-end' }]);
  });

  test('save clears a pending debounced preview and disables fields while saving', async () => {
    vi.useFakeTimers();
    mockActiveTab(42);
    const sendMessage = vi.spyOn(browser.tabs, 'sendMessage').mockResolvedValue(undefined);
    const onClose = vi.fn();
    let resolveSet!: () => void;
    const origSet = browser.storage.local.set.bind(browser.storage.local);
    vi.spyOn(browser.storage.local, 'set').mockImplementation(
      (items) =>
        new Promise<void>((resolve) => {
          resolveSet = () => {
            void origSet(items).then(resolve);
          };
        }),
    );

    render(<ThemeEditor initialTheme={makeDraft()} onClose={onClose} />);

    const nameInput = screen.getByRole('textbox', { name: /^name$/i }) as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: 'Quick Save' } });

    // Click Save before the 150ms preview debounce fires
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    // While save is in flight, the form's fieldset is disabled and edits are ignored
    expect((nameInput.closest('fieldset') as HTMLFieldSetElement).disabled).toBe(true);
    fireEvent.change(nameInput, { target: { value: 'Ignored Edit' } });
    expect(nameInput.value).toBe('Quick Save');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(sendMessage).not.toHaveBeenCalled();

    await act(async () => {
      resolveSet();
      await Promise.resolve();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(sendMessage).not.toHaveBeenCalled();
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

  test('reconnects port on unexpected disconnect, sends keepalive, and stops both on endPreview', async () => {
    vi.useFakeTimers();
    mockActiveTab(55);
    vi.spyOn(browser.tabs, 'sendMessage').mockResolvedValue(undefined);

    const ports: Array<{
      postMessage: ReturnType<typeof vi.fn>;
      disconnect: ReturnType<typeof vi.fn>;
      emitDisconnect: () => void;
    }> = [];

    const connect = vi.spyOn(browser.runtime, 'connect').mockImplementation(() => {
      const disconnectListeners: Array<() => void> = [];
      const mockPort = {
        name: PREVIEW_PORT_NAME,
        postMessage: vi.fn(),
        disconnect: vi.fn(),
        onDisconnect: {
          addListener: (fn: () => void) => disconnectListeners.push(fn),
          removeListener: vi.fn(),
        },
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
        emitDisconnect: () => disconnectListeners.forEach((fn) => fn()),
      };
      ports.push(mockPort);
      return mockPort as never;
    });

    await sendPreview(makeDraft());
    expect(connect).toHaveBeenCalledTimes(1);
    expect(ports[0]!.postMessage).toHaveBeenCalledWith({ tabIds: [55] });

    // Keepalive posts after 20s while preview is active
    await vi.advanceTimersByTimeAsync(20_000);
    expect(ports[0]!.postMessage).toHaveBeenCalledTimes(2);
    expect(ports[0]!.postMessage).toHaveBeenLastCalledWith({ tabIds: [55] });

    // Unexpected disconnect (e.g. MV3 service worker idle stop) reconnects and re-posts tabIds
    ports[0]!.emitDisconnect();
    expect(connect).toHaveBeenCalledTimes(2);
    expect(ports[1]!.postMessage).toHaveBeenCalledWith({ tabIds: [55] });

    // After endPreview, disconnect does not reconnect and keepalive timer is cleared
    await endPreview();
    expect(ports[1]!.postMessage).toHaveBeenLastCalledWith({ tabIds: [] });
    expect(ports[1]!.disconnect).toHaveBeenCalledTimes(1);

    const postCountAfterEnd = ports[1]!.postMessage.mock.calls.length;
    ports[1]!.emitDisconnect();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(connect).toHaveBeenCalledTimes(2);
    expect(ports[1]!.postMessage).toHaveBeenCalledTimes(postCountAfterEnd);
  });

  test('endPreview during a pending tabs.query prevents the late preview', async () => {
    let resolveQuery!: (tabs: Array<{ id: number }>) => void;
    vi.spyOn(browser.tabs, 'query').mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveQuery = resolve as (tabs: Array<{ id: number }>) => void;
        }) as never,
    );
    const sendMessage = vi.spyOn(browser.tabs, 'sendMessage').mockResolvedValue(undefined);

    const pendingPreview = sendPreview(makeDraft());
    await endPreview();
    resolveQuery([{ id: 88 }]);
    await pendingPreview;

    expect(sendMessage).not.toHaveBeenCalled();
  });

  test('bounds immediate reconnects when port disconnects at once', async () => {
    vi.useFakeTimers();
    mockActiveTab(66);
    vi.spyOn(browser.tabs, 'sendMessage').mockResolvedValue(undefined);

    const connect = vi.spyOn(browser.runtime, 'connect').mockImplementation(() => {
      const disconnectListeners: Array<() => void> = [];
      const mockPort = {
        name: PREVIEW_PORT_NAME,
        postMessage: vi.fn(),
        disconnect: vi.fn(),
        onDisconnect: {
          addListener: (fn: () => void) => {
            disconnectListeners.push(fn);
            // Simulate Chrome immediately firing onDisconnect when background is unavailable
            queueMicrotask(() => fn());
          },
          removeListener: vi.fn(),
        },
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      };
      return mockPort as never;
    });

    await sendPreview(makeDraft());
    // Flush microtasks so immediate onDisconnect callbacks run
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    // Initial connect + at most 1 immediate reconnect (<= 2) before the next 20s keepalive tick
    expect(connect.mock.calls.length).toBeLessThanOrEqual(2);
    expect(connect).toHaveBeenCalledTimes(2);

    // Next 20s keepalive tick retries once (still bounded, no loop)
    await vi.advanceTimersByTimeAsync(20_000);
    await Promise.resolve();
    await Promise.resolve();
    expect(connect).toHaveBeenCalledTimes(3);
  });

  test('syncs empty tabIds to port before awaiting stale tab preview-end on tab switch', async () => {
    vi.useFakeTimers();
    vi.spyOn(browser.tabs, 'query')
      .mockResolvedValueOnce([{ id: 10 }] as never)
      .mockResolvedValueOnce([{ id: 20 }] as never)
      .mockResolvedValueOnce([] as never);

    let resolveOldEnd!: () => void;
    vi.spyOn(browser.tabs, 'sendMessage').mockImplementation((tabId, msg) => {
      if (tabId === 10 && (msg as { type?: string })?.type === 'oc/preview-end') {
        return new Promise<void>((resolve) => {
          resolveOldEnd = resolve;
        });
      }
      return Promise.resolve(undefined);
    });

    const postMessage = vi.fn();
    vi.spyOn(browser.runtime, 'connect').mockReturnValue({
      name: PREVIEW_PORT_NAME,
      postMessage,
      disconnect: vi.fn(),
      onDisconnect: { addListener: vi.fn(), removeListener: vi.fn() },
      onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
    } as never);

    const draft = makeDraft();
    await sendPreview(draft);
    expect(postMessage).toHaveBeenLastCalledWith({ tabIds: [10] });

    // Switch to tab 20; sendMessage(10, oc/preview-end) is still pending
    const switchPromise = sendPreview(draft);
    await Promise.resolve();
    await Promise.resolve();

    // Port must already have been synced with { tabIds: [] } before the await resolves
    expect(postMessage).toHaveBeenLastCalledWith({ tabIds: [] });

    // Supersede the in-flight switch with a query that returns no tab, then resolve the old end
    await sendPreview(draft);
    resolveOldEnd();
    await switchPromise;

    // Keepalive tick sees empty set, posts { tabIds: [] } once, and stops keepalive
    const countBeforeTick = postMessage.mock.calls.length;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(postMessage).toHaveBeenCalledTimes(countBeforeTick + 1);
    expect(postMessage).toHaveBeenLastCalledWith({ tabIds: [] });

    await vi.advanceTimersByTimeAsync(40_000);
    expect(postMessage).toHaveBeenCalledTimes(countBeforeTick + 1);
  });
});
