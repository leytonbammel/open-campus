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
  'course-home': [
    '#content',
    { selector: '#header', surface: 'sidebar' },
    '#left-side',
    '#breadcrumbs',
    '#right-side',
    '#syllabus',
    '#syllabus td',
    '#sidebar_content table.summary',
    '#right-side .button-sidebar-wide',
  ],
  modules: [
    '#content',
    { selector: '#header', surface: 'sidebar' },
    '#left-side',
    '#breadcrumbs',
    '.header-bar',
    '#context_modules_sortable_container',
    '.context_module .ig-header',
    '.context_module .ig-row',
  ],
  assignments: [
    '#content',
    { selector: '#header', surface: 'sidebar' },
    '#left-side',
    '#breadcrumbs',
    '.header-bar',
    '#ag-list',
    '#ag-list .ig-header',
    '#ag-list .ig-row',
    '[class*="textInput__facade"]',
  ],
  assignment: [
    '#content',
    { selector: '#header', surface: 'sidebar' },
    '#left-side',
    '#breadcrumbs',
    '[data-testid="attempt-tab"] > div',
    'table[class*="view-table"]',
    'th[class*="colHeader"]',
    'td[class*="view-cell"]',
    '[class*="textInput__facade"]',
    '#assignments-student-footer',
  ],
  syllabus: [
    '#content',
    { selector: '#header', surface: 'sidebar' },
    '#left-side',
    '#breadcrumbs',
    '#course_syllabus',
    '#right-side',
  ],
  grades: [
    '#content',
    { selector: '#header', surface: 'sidebar' },
    '#left-side',
    '#breadcrumbs',
    '#grade-summary-content',
    '#grades_summary',
    '#grades_summary thead th',
    '#grades_summary tr.student_assignment',
    '#right-side',
    '#student-grades-right-content table.summary',
    '#show_all_details_button',
  ],
  calendar: [
    '#content',
    { selector: '#header', surface: 'sidebar' },
    '#calendar_header .header-bar',
    '#calendar-app .fc-view-container',
    '#calendar-app .fc-head-container',
    '#calendar-app .fc-day',
    '#right-side',
    '#minical',
    '#calendar-list-holder',
  ],
  inbox: [
    '#content',
    { selector: '#header', surface: 'sidebar' },
    '[data-testid="tool-bar"]',
    '[data-testid="tool-bar"] [class*="textInput__facade"]',
    '[data-testid="list-items-desktop"]',
    '[data-testid="conversation"]',
  ],
  discussions: [
    '#content',
    { selector: '#header', surface: 'sidebar' },
    '#left-side',
    '#breadcrumbs',
    '[class*="textInput__facade"]',
    '.discussions-container__wrapper',
    '.ic-discussion-row',
  ],
  announcements: [
    '#content',
    { selector: '#header', surface: 'sidebar' },
    '#left-side',
    '#breadcrumbs',
    '[class*="textInput__facade"]',
    '.announcements-v2__wrapper',
    '.ic-announcement-row',
  ],
  files: [
    '#content',
    { selector: '#header', surface: 'sidebar' },
    '#left-side',
    '#breadcrumbs',
    '[class*="textInput__facade"]',
    '#files-table',
    '#files-table th[class*="colHeader"]',
    '#files-table tr[data-testid="table-row"]',
    '#files-table td[class*="view-cell"]',
  ],
};
