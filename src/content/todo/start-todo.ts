import {
  DEFAULT_CARD_SETTINGS,
  getCardSettings,
  watchSettings,
  type CardSettings,
} from '../../lib/storage/settings';
import {
  DEFAULT_TODO_SETTINGS,
  getTodoSettings,
  updateTodoSettings,
  watchTodoSettings,
  type ProgressTimeframe,
  type TodoSettings,
} from '../../lib/storage/todo-settings';
import { resolveWidgetFont } from '../../lib/themes/fonts';
import { isHexColor } from '../../lib/themes/schema';
import type { ResolvedTheme } from '../../lib/themes/theme-cache';
import { TODO_FONT_LINK_ID, syncWidgetFontLink } from '../font-loader';
import { currentResolved, onResolvedChange } from '../theme-runtime';
import { ensureTodoHost, removeTodoHost } from './todo-dom';
import { renderTodoPanel } from './todo-panel';
import { getTodoStore, type TodoStoreState } from './todo-store';

function buildCourseColorMap(
  state: TodoStoreState,
  cs: CardSettings,
  theme: ResolvedTheme | null,
): Map<string, string> {
  const colors = new Map<string, string>();
  const palette = cs.useThemePalette && theme ? theme.cardPalette : [];
  let idx = 0;
  for (const courseId of state.courses.keys()) {
    const custom = cs.perCardColors[courseId];
    if (isHexColor(custom)) {
      colors.set(courseId, custom);
    } else if (palette.length > 0) {
      const candidate = palette[idx % palette.length];
      if (isHexColor(candidate)) {
        colors.set(courseId, candidate);
      }
    }
    idx += 1;
  }
  return colors;
}

export function startTodo(doc: Document): () => void {
  let stopped = false;
  let currentSettings: TodoSettings = DEFAULT_TODO_SETTINGS;
  let cardSettings: CardSettings = DEFAULT_CARD_SETTINGS;
  let theme: ResolvedTheme | null = currentResolved();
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
    onTimeframeChange: (timeframe: ProgressTimeframe) => {
      if (currentSettings.progressTimeframe === timeframe) return;
      currentSettings = { ...currentSettings, progressTimeframe: timeframe };
      scheduleApply();
      void updateTodoSettings({ progressTimeframe: timeframe }).catch((err: unknown) => {
        console.error('open-campus: failed to save progress timeframe', err);
      });
    },
    onCustomWindowChange: (patch: { lookbackDays?: number; upcomingDays?: number }) => {
      currentSettings = { ...currentSettings, ...patch };
      scheduleApply();
      void updateTodoSettings(patch).catch((err: unknown) => {
        console.error('open-campus: failed to save custom time window', err);
      });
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
    renderTodoPanel(
      host,
      storeState,
      callbacks,
      new Date(),
      undefined,
      {
        font: currentSettings.font,
        fontSize: currentSettings.fontSize,
      },
      {
        settings: currentSettings,
        courseColors: buildCourseColorMap(storeState, cardSettings, theme),
      },
    );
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

  const stopCardSettings = watchSettings((_s, nextCs) => {
    if (stopped) return;
    cardSettings = nextCs;
    scheduleApply();
  });

  const stopTheme = onResolvedChange((nextTheme) => {
    if (stopped) return;
    theme = nextTheme;
    scheduleApply();
  });

  void getCardSettings()
    .then((cs) => {
      if (stopped) return;
      cardSettings = cs;
      scheduleApply();
    })
    .catch(() => {});

  void getTodoSettings()
    .then((initial) => {
      if (stopped) return;
      syncSubscription(initial);
    })
    .catch((err: unknown) => {
      console.error('open-campus: failed to read to-do settings', err);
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
    stopCardSettings();
    stopTheme();
    if (stopStore) {
      stopStore();
      stopStore = null;
    }
    removeTodoHost(doc);
    syncWidgetFontLink(doc, TODO_FONT_LINK_ID, null);
  };
}
