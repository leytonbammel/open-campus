import { browser } from 'wxt/browser';
import '../../content/styles/index.css';
import { startCalendarSync } from '../../content/calendar-sync';
import { startCards } from '../../content/cards/start-cards';
import { startGradeCalculator } from '../../content/grades/start-grades';
import { startRichContent } from '../../content/rich-content';
import { startThemeRuntime } from '../../content/theme-runtime';
import { startTodo } from '../../content/todo/start-todo';
import { pruneCache } from '../../lib/canvas/cache';
import {
  classifyPage,
  isCanvasDocument,
  isLockdownBrowser,
  isQuizTakingUrl,
} from '../../lib/canvas/detect';
import type { OcMessage } from '../../lib/messages';

export default defineContentScript({
  matches: ['https://*.instructure.com/*'],
  excludeGlobs: ['*://*quiz-lti*', '*://*canvadocs*'],
  runAt: 'document_start',
  main() {
    const url = new URL(window.location.href);
    if (isQuizTakingUrl(url) || isLockdownBrowser(navigator.userAgent)) {
      return;
    }

    void startThemeRuntime(document, window);
    void pruneCache().catch(() => undefined);
    // Registered now so Sync now works while the page loads; the snapshot work itself waits for
    // the load event and a Canvas page (see startCalendarSync).
    startCalendarSync(document, window);

    const initRichContent = () => {
      if (isCanvasDocument(document)) {
        startRichContent(document);
        const seenMsg: OcMessage = {
          type: 'oc/canvas-origin-seen',
          origin: window.location.origin,
        };
        void browser.runtime.sendMessage(seenMsg).catch(() => undefined);
      }
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initRichContent, { once: true });
    } else {
      initRichContent();
    }

    const pageType = classifyPage(url);
    if (pageType === 'dashboard') {
      const initDashboard = () => {
        if (isCanvasDocument(document)) {
          startCards(document);
          startTodo(document);
        }
      };
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initDashboard, { once: true });
      } else {
        initDashboard();
      }
    } else if (pageType === 'grades') {
      const initGrades = () => {
        if (isCanvasDocument(document)) {
          startGradeCalculator(document, url);
        }
      };
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initGrades, { once: true });
      } else {
        initGrades();
      }
    }

    if (import.meta.env.MODE === 'development') {
      const mount = () => {
        void import('../../content/dev-capture').then(({ mountDevCaptureButton }) => {
          mountDevCaptureButton(document);
        });
      };

      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', mount, { once: true });
      } else {
        mount();
      }
    }
  },
});
