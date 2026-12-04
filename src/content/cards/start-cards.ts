import { getCardSettings, watchSettings, type CardSettings } from '../../lib/storage/settings';
import type { ResolvedTheme } from '../../lib/themes/theme-cache';
import { currentResolved, onResolvedChange } from '../theme-runtime';
import { findCards, findDashboardContainer, type CardRef } from './card-dom';
import { applyCardLook, applyDashboardLayout, computeCardLook } from './card-look';

export function startCards(
  doc: Document,
  onCards?: (cards: CardRef[]) => void,
): () => void {
  let stopped = false;
  let cardSettings: CardSettings | null = null;
  let theme: ResolvedTheme | null = currentResolved();
  let rafId: number | null = null;
  let observedTarget: Node | null = null;
  let watchingContainer = false;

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

  const apply = (): void => {
    if (stopped || !cardSettings) return;
    applyDashboardLayout(doc, cardSettings);
    const cards = findCards(doc);
    for (const card of cards) {
      const look = computeCardLook(card, cardSettings, theme);
      applyCardLook(card, look, cardSettings);
    }
    onCards?.(cards);
  };

  const scheduleApply = (): void => {
    if (stopped || rafId !== null) return;
    rafId = scheduleFrame(() => {
      rafId = null;
      apply();
    });
  };

  const observer = new MutationObserver(() => {
    if (stopped) return;
    if (!watchingContainer || !observedTarget?.isConnected) {
      attachObserver();
    }
    scheduleApply();
  });

  const attachObserver = (): void => {
    if (stopped) return;
    const container = findDashboardContainer(doc);
    if (container) {
      if (observedTarget === container && watchingContainer) return;
      observer.disconnect();
      observer.observe(container, { childList: true, subtree: true });
      observedTarget = container;
      watchingContainer = true;
      return;
    }
    const fallback = doc.body ?? doc.documentElement;
    if (!fallback || (observedTarget === fallback && !watchingContainer)) return;
    observer.disconnect();
    observer.observe(fallback, { childList: true, subtree: true });
    observedTarget = fallback;
    watchingContainer = false;
  };

  attachObserver();

  const stopSettings = watchSettings((_s, nextCs) => {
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
    .then((initialCs) => {
      if (stopped) return;
      if (!cardSettings) {
        cardSettings = initialCs;
      }
      scheduleApply();
    })
    .catch((err: unknown) => {
      console.error('open-canvas: failed to read card settings', err);
    });

  return () => {
    if (stopped) return;
    stopped = true;
    if (rafId !== null) {
      cancelFrame(rafId);
      rafId = null;
    }
    observer.disconnect();
    observedTarget = null;
    watchingContainer = false;
    stopSettings();
    stopTheme();
  };
}
