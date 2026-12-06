import {
  DEFAULT_TODO_SETTINGS,
  getTodoSettings,
  watchTodoSettings,
  type TodoSettings,
} from '../../lib/storage/todo-settings';
import { resolveWidgetFont } from '../../lib/themes/fonts';
import { TODO_FONT_LINK_ID, syncWidgetFontLink } from '../font-loader';
import { ensureTodoHost, removeTodoHost } from './todo-dom';
import { renderTodoPanel } from './todo-panel';
import { getTodoStore, type TodoStoreState } from './todo-store';

export function startTodo(doc: Document): () => void {
  let stopped = false;
  let currentSettings: TodoSettings = DEFAULT_TODO_SETTINGS;
  let rafId: number | null = null;
  let stopStore: (() => void) | null = null;

  const store = getTodoStore();
  let storeState: TodoStoreState = store.getState();

  const scheduleFrame = (cb: () => void): number => {
    const raf = doc.defaultView?.requestAnimationFrame ?? globalThis.requestAnimationFrame;
    if (typeof raf === 'function') return raf(cb);
    return globalThis.setTimeout(cb, 0) as unknown as number;
  };

  const cancelFrame = (id: number): void => {
    const caf = doc.defaultView?.cancelAnimationFrame ?? globalThis.cancelAnimationFrame;
    if (typeof caf === 'function') {
      caf(id);
    } else {
      globalThis.clearTimeout(id);
    }
  };

  const callbacks = {
    onToggle: (key: string, checked: boolean) => {
      void store.toggle(key, checked);
    },
    onRefresh: () => {
      void store.refresh({ bypassCache: true });
    },
  };

  const apply = (): void => {
    if (stopped) return;
    if (!currentSettings.enabled) {
      removeTodoHost(doc);
      syncWidgetFontLink(doc, TODO_FONT_LINK_ID, null);
      return;
    }

    const host = ensureTodoHost(doc);
    if (!host) {
      syncWidgetFontLink(doc, TODO_FONT_LINK_ID, null);
      return;
    }
    syncWidgetFontLink(doc, TODO_FONT_LINK_ID, resolveWidgetFont(currentSettings.font).googleFontHref);
    renderTodoPanel(host, storeState, callbacks, new Date(), undefined, {
      font: currentSettings.font,
      fontSize: currentSettings.fontSize,
    });
  };

  const scheduleApply = (): void => {
    if (stopped || rafId !== null) return;
    rafId = scheduleFrame(() => {
      rafId = null;
      apply();
    });
  };

  const syncSubscription = (nextSettings: TodoSettings): void => {
    currentSettings = nextSettings;
    if (nextSettings.enabled) {
      if (!stopStore) {
        storeState = store.getState();
        stopStore = store.subscribe((next) => {
          if (stopped) return;
          storeState = next;
          scheduleApply();
        });
      }
      void store.ensureLoaded();
    } else if (stopStore) {
      stopStore();
      stopStore = null;
    }
    scheduleApply();
  };

  const observer = new MutationObserver(() => {
    if (stopped || !currentSettings.enabled) return;
    scheduleApply();
  });

  const observeTarget = doc.body ?? doc.documentElement;
  if (observeTarget) {
    observer.observe(observeTarget, { childList: true, subtree: true });
  }

  const stopSettings = watchTodoSettings((next) => {
    if (stopped) return;
    syncSubscription(next);
  });

  void getTodoSettings()
    .then((initial) => {
      if (stopped) return;
      syncSubscription(initial);
    })
    .catch((err: unknown) => {
      console.error('open-canvas: failed to read to-do settings', err);
    });

  return () => {
    if (stopped) return;
    stopped = true;
    if (rafId !== null) {
      cancelFrame(rafId);
      rafId = null;
    }
    observer.disconnect();
    stopSettings();
    if (stopStore) {
      stopStore();
      stopStore = null;
    }
    removeTodoHost(doc);
    syncWidgetFontLink(doc, TODO_FONT_LINK_ID, null);
  };
}
