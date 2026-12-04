import '../../content/styles/index.css';
import { startThemeRuntime } from '../../content/theme-runtime';
import { pruneCache } from '../../lib/canvas/cache';
import { isLockdownBrowser, isQuizTakingUrl } from '../../lib/canvas/detect';
import { clearSelfIfLoginPage } from '../../lib/canvas/self';

export default defineContentScript({
  matches: ['https://*.instructure.com/*'],
  excludeGlobs: ['*://*quiz-lti*', '*://*canvadocs*'],
  runAt: 'document_start',
  main() {
    if (
      isQuizTakingUrl(new URL(window.location.href)) ||
      isLockdownBrowser(navigator.userAgent)
    ) {
      return;
    }

    void startThemeRuntime(document, window);
    clearSelfIfLoginPage(new URL(window.location.href));
    void pruneCache().catch(() => undefined);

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
