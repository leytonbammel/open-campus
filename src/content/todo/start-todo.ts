import {
  getTodoSettings,
  watchTodoSettings,
  type TodoSettings,
} from '../../lib/storage/todo-settings';
import { ensureTodoHost, removeTodoHost } from './todo-dom';
import { renderTodoPanel } from './todo-panel';
import { getTodoStore, type TodoStoreState } from './todo-store';

export function startTodo(doc: Document): () => void {
  let stopped = false;
  let enabled = false;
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
    if (!enabled) {
      removeTodoHost(doc);
      return;
    }

    const host = ensureTodoHost(doc);
    if (!host) return;
    renderTodoPanel(host, storeState, callbacks);
  };

  const scheduleApply = (): void => {
    if (stopped || rafId !== null) return;
    rafId = scheduleFrame(() => {
      rafId = null;
      apply();
    });
  };

  const syncSubscription = (nextSettings: TodoSettings): void => {
    enabled = nextSettings.enabled;
    if (enabled) {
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
    if (stopped || !enabled) return;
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
  };
}
