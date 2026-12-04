import type { PageType } from '../../src/lib/canvas/detect';

/**
 * Selectors whose background must come from the active theme on each page type.
 * Missing selectors on a given snapshot are ignored; matched elements are checked.
 */
export const COVERAGE: Partial<Record<PageType | 'dashboard-tray', string[]>> = {
  dashboard: [
    '#content',
    '#right-side-wrapper',
    '#header',
    '[data-widget-dashboard-dark-root]',
    '.ic-Dashboard-header__layout',
    '.ic-DashboardCard',
  ],
  'dashboard-tray': [
    '#content',
    '#right-side-wrapper',
    '#header',
    '#global-nav-tray-container',
    '[data-widget-dashboard-dark-root]',
    '.ic-Dashboard-header__layout',
    '.ic-DashboardCard',
  ],
};
