import '../../content/styles/index.css';
import { startCalendarSync } from '../../content/calendar-sync';
import { startCards } from '../../content/cards/start-cards';
import { startRichContent } from '../../content/rich-content';
import { startThemeRuntime } from '../../content/theme-runtime';
import { pruneCache } from '../../lib/canvas/cache';
import {
  classifyPage,
  isCanvasDocument,
  isLockdownBrowser,
  isQuizTakingUrl,
} from '../../lib/canvas/detect';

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

    const initRichContent = () => {
      if (isCanvasDocument(document)) {
        startRichContent(document);
      }
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initRichContent, { once: true });
    } else {
      initRichContent();
    }

    if (classifyPage(url) === 'dashboard') {
      const initCards = () => {
        if (isCanvasDocument(document)) {
          startCards(document);
        }
      };
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initCards, { once: true });
      } else {
        initCards();
      }
    }

    const initCalendarSync = () => {
      if (isCanvasDocument(document)) {
        startCalendarSync(document, window);
      }
    };
    if (document.readyState === 'complete') {
      window.setTimeout(initCalendarSync, 0);
    } else {
      window.addEventListener('load', () => window.setTimeout(initCalendarSync, 0), { once: true });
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
