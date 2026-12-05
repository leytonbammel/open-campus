import { getCourseScores, getUpcomingItems } from '../../lib/canvas/endpoints';
import type { CourseScore, UpcomingItem } from '../../lib/canvas/types';
import { getCardSettings, watchSettings, type CardSettings } from '../../lib/storage/settings';
import type { ResolvedTheme } from '../../lib/themes/theme-cache';
import { currentResolved, onResolvedChange } from '../theme-runtime';
import { findCards, type CardRef } from './card-dom';
import { mountCardExtras } from './card-extras';
import { applyCardLook, applyDashboardLayout, computeCardLook } from './card-look';
import { recordKnownCourses } from './known-courses';

const PAST_DUE_LOOKBACK_DAYS = 14;

function computeItemsFrom(now: Date): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - PAST_DUE_LOOKBACK_DAYS);
}

export function startCards(
  doc: Document,
  onCards?: (cards: CardRef[]) => void,
): () => void {
  let stopped = false;
  let cardSettings: CardSettings | null = null;
  let theme: ResolvedTheme | null = currentResolved();
  let rafId: number | null = null;

  let scores: Map<string, CourseScore> = new Map();
  let items: UpcomingItem[] = [];
  let scoresRequested = false;
  let itemsRequested = false;
  let knownCoursesRequested = false;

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

  const maybeFetchExtras = (cs: CardSettings): void => {
    if (stopped) return;

    if (cs.showGrades && !scoresRequested) {
      scoresRequested = true;
      void Promise.resolve()
        .then(() => getCourseScores())
        .then((nextScores) => {
          if (stopped) return;
          scores = nextScores;
          scheduleApply();
        })
        .catch((err: unknown) => {
          console.error('open-canvas: failed to fetch course scores', err);
        });
    }

    if (cs.showAssignments && !itemsRequested) {
      itemsRequested = true;
      const from = computeItemsFrom(new Date());
      void Promise.resolve()
        .then(() => getUpcomingItems(from))
        .then((nextItems) => {
          if (stopped) return;
          items = nextItems;
          scheduleApply();
        })
        .catch((err: unknown) => {
          console.error('open-canvas: failed to fetch upcoming items', err);
        });
    }
  };

  const apply = (): void => {
    if (stopped || !cardSettings) return;
    applyDashboardLayout(doc, cardSettings);
    const cards = findCards(doc);
    const now = new Date();
    for (const card of cards) {
      const look = computeCardLook(card, cardSettings, theme);
      applyCardLook(card, look, cardSettings);
      mountCardExtras(card, scores.get(card.courseId), items, cardSettings, now);
    }
    if (cards.length > 0 && !knownCoursesRequested) {
      knownCoursesRequested = true;
      const origin = doc.defaultView?.location?.origin ?? globalThis.location?.origin ?? '';
      void recordKnownCourses(origin);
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
    scheduleApply();
  });

  const observeTarget = doc.body ?? doc.documentElement;
  if (observeTarget) {
    observer.observe(observeTarget, { childList: true, subtree: true });
  }

  const stopSettings = watchSettings((_s, nextCs) => {
    if (stopped) return;
    cardSettings = nextCs;
    maybeFetchExtras(nextCs);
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
      maybeFetchExtras(cardSettings);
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
    stopSettings();
    stopTheme();
  };
}
