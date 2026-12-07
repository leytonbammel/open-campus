import { extractGradesCourseId } from '../../lib/canvas/detect';
import { getCourseGradingData } from '../../lib/canvas/endpoints';
import type { CourseGradingData } from '../../lib/canvas/types';
import {
  DEFAULT_GRADE_CALCULATOR_SETTINGS,
  getGradeCalculatorSettings,
  watchGradeCalculatorSettings,
  type GradeCalculatorSettings,
} from '../../lib/storage/grade-calculator-settings';
import { resolveWidgetFont } from '../../lib/themes/fonts';
import { GRADES_FONT_LINK_ID, syncWidgetFontLink } from '../font-loader';
import { ensureGradeCalculatorHost, removeGradeCalculatorHost } from './grade-dom';
import {
  renderGradeCalculatorPanel,
  type GradePanelLoadStatus,
} from './grade-panel';

export function startGradeCalculator(
  doc: Document,
  url: URL = new URL(doc.location?.href ?? globalThis.location.href),
): () => void {
  const courseId = extractGradesCourseId(url);
  if (!courseId) return () => {};

  let stopped = false;
  let settings: GradeCalculatorSettings = DEFAULT_GRADE_CALCULATOR_SETTINGS;
  let status: GradePanelLoadStatus = 'idle';
  let data: CourseGradingData | null = null;
  let targetPercent = settings.defaultTargetPercent;
  let targetEditedByUser = false;
  const pinnedScores = new Map<string, number>();
  let rafId: number | null = null;
  let loadSeq = 0;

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
    if (stopped) return;
    if (!settings.enabled) {
      removeGradeCalculatorHost(doc);
      syncWidgetFontLink(doc, GRADES_FONT_LINK_ID, null);
      return;
    }

    const host = ensureGradeCalculatorHost(doc);
    if (!host) {
      syncWidgetFontLink(doc, GRADES_FONT_LINK_ID, null);
      return;
    }

    syncWidgetFontLink(doc, GRADES_FONT_LINK_ID, resolveWidgetFont(settings.font).googleFontHref);
    renderGradeCalculatorPanel(
      host,
      {
        status,
        data,
        targetPercent,
        pinnedScores,
      },
      callbacks,
      settings,
      new Date(),
    );
  };

  const scheduleApply = (): void => {
    if (stopped || rafId !== null) return;
    rafId = scheduleFrame(() => {
      rafId = null;
      apply();
    });
  };

  const loadData = async (bypassCache: boolean): Promise<void> => {
    if (stopped) return;
    const seq = ++loadSeq;
    const hadReady = status === 'ready';
    if (!hadReady) {
      status = 'loading';
      scheduleApply();
    }
    try {
      const next = await getCourseGradingData(
        courseId,
        bypassCache ? { bypassCache: true } : undefined,
      );
      if (stopped || seq !== loadSeq) return;
      data = next;
      status = 'ready';
      scheduleApply();
    } catch (err: unknown) {
      if (stopped || seq !== loadSeq) return;
      console.error('open-campus: failed to load course grading data', err);
      if (!hadReady) {
        status = 'error';
      }
      scheduleApply();
    }
  };

  const callbacks = {
    onTargetChange: (nextTarget: number) => {
      targetEditedByUser = true;
      targetPercent = nextTarget;
      scheduleApply();
    },
    onPinScore: (assignmentId: string, score: number | null) => {
      if (score === null) pinnedScores.delete(assignmentId);
      else pinnedScores.set(assignmentId, score);
      scheduleApply();
    },
    onClearPins: () => {
      pinnedScores.clear();
      scheduleApply();
    },
    onRefresh: () => {
      void loadData(true);
    },
  };

  const syncSettings = (next: GradeCalculatorSettings): void => {
    settings = next;
    if (!targetEditedByUser) {
      targetPercent = next.defaultTargetPercent;
    }
    if (next.enabled && status === 'idle') {
      void loadData(false);
    }
    scheduleApply();
  };

  const observer = new MutationObserver(() => {
    if (stopped || !settings.enabled) return;
    scheduleApply();
  });

  const observeTarget = doc.body ?? doc.documentElement;
  if (observeTarget) {
    observer.observe(observeTarget, { childList: true, subtree: true });
  }

  const stopWatch = watchGradeCalculatorSettings((next) => {
    if (stopped) return;
    syncSettings(next);
  });

  void getGradeCalculatorSettings()
    .then((initial) => {
      if (stopped) return;
      syncSettings(initial);
    })
    .catch((err: unknown) => {
      console.error('open-campus: failed to read grade calculator settings', err);
    });

  return () => {
    if (stopped) return;
    stopped = true;
    if (rafId !== null) {
      cancelFrame(rafId);
      rafId = null;
    }
    observer.disconnect();
    stopWatch();
    removeGradeCalculatorHost(doc);
    syncWidgetFontLink(doc, GRADES_FONT_LINK_ID, null);
  };
}
