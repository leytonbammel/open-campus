import type { PageType } from '../../src/lib/canvas/detect';

export type CoverageSurface = 'bg' | 'sidebar';

export interface CoverageTarget {
  selector: string;
  surface: CoverageSurface;
}

export type CoverageEntry = string | CoverageTarget;

/**
 * Selectors whose background must come from the active theme on each page type.
 * - String entries default to `surface: 'bg'` (computed background must be bg0, bg1, or bg2).
 * - `{ selector, surface: 'sidebar' }` entries must match `colors.sidebar` (when solid)
 *   or the theme's exact sidebar gradient (when `sidebarStyle.kind === 'gradient'`).
 *
 * Every listed selector must match at least one visibly rendered element in the snapshot.
 *
 * Note on right sidebar (to-do): `#right-side-wrapper` is `display: none` and empty in
 * the captured new widget-dashboard snapshots (no classic right-sidebar to-do renders),
 * so it is intentionally omitted here; `dashboard.css` still styles `#right-side` and
 * `.to-do-list` for classic dashboards.
 */
export const COVERAGE: Partial<Record<PageType | 'dashboard-tray', CoverageEntry[]>> = {
  dashboard: [
    '#content',
    { selector: '#header', surface: 'sidebar' },
    '[data-widget-dashboard-dark-root]',
    '[data-widget-dashboard-dark-root] > [class*="-view"]',
    '[data-testid="dashboard-heading"]',
    '[data-testid="switch-to-old-dashboard-button"] > [class*="baseButton__content"]',
    '[data-testid="customize-dashboard-button"] > [class*="baseButton__content"]',
    '[data-testid="dashboard-tabs"] [class*="tabs__container"]',
    '[data-testid="dashboard-tabs"] [class*="panel__content"]',
    '.ic-DashboardCard',
  ],
  'dashboard-tray': [
    '#content',
    { selector: '#header', surface: 'sidebar' },
    '#nav-tray-portal [class*="-tray"]',
    '#global-nav-tray-container',
    '[data-widget-dashboard-dark-root]',
    '[data-widget-dashboard-dark-root] > [class*="-view"]',
    '[data-testid="dashboard-heading"]',
    '[data-testid="switch-to-old-dashboard-button"] > [class*="baseButton__content"]',
    '[data-testid="customize-dashboard-button"] > [class*="baseButton__content"]',
    '[data-testid="dashboard-tabs"] [class*="tabs__container"]',
    '[data-testid="dashboard-tabs"] [class*="panel__content"]',
    '.ic-DashboardCard',
  ],
};
