import type { CourseAnnouncement } from '../../lib/canvas/types';
import {
  DEFAULT_TODO_FONT_SIZE,
  DEFAULT_TODO_SETTINGS,
  LOOKBACK_DAYS_MAX,
  LOOKBACK_DAYS_MIN,
  PROGRESS_TIMEFRAMES,
  UPCOMING_DAYS_MAX,
  UPCOMING_DAYS_MIN,
  type ProgressTimeframe,
  type TodoSettings,
} from '../../lib/storage/todo-settings';
import { t } from '../../lib/strings';
import { resolveWidgetFont } from '../../lib/themes/fonts';
import { formatCompletedScore, type CompletedItem } from '../../lib/todo/completed';
import type { TodoItem, TodoSection } from '../../lib/todo/model';
import type { CourseProgress } from '../../lib/todo/progress';
import { formatDue, formatMissingDue } from '../cards/format';
import type { TodoStoreState } from './todo-store';

const INITIAL_SECTION_LIMIT = 10;

export type SidebarTabId = 'todo' | 'announcements' | 'completed';

export interface TodoPanelCallbacks {
  onToggle: (key: string, checked: boolean) => void;
  onRefresh: () => void;
  onTimeframeChange?: (timeframe: ProgressTimeframe) => void;
  onCustomWindowChange?: (patch: { lookbackDays?: number; upcomingDays?: number }) => void;
}

export interface TodoPanelTypography {
  font: string | null;
  fontSize: number;
}

export interface TodoPanelOptions {
  settings?: TodoSettings;
  courseColors?: ReadonlyMap<string, string>;
}

export type TodoPanelState = Pick<
  TodoStoreState,
  'status' | 'model' | 'courses' | 'writeError'
> &
  Partial<
    Pick<
      TodoStoreState,
      'announcementsStatus' | 'announcements' | 'assignmentsStatus' | 'completed' | 'progress'
    >
  >;

const DEFAULT_TYPOGRAPHY: TodoPanelTypography = {
  font: null,
  fontSize: DEFAULT_TODO_FONT_SIZE,
};

const EMPTY_COMPLETED = { graded: [], ungraded: [], combined: [] };

const TIME_FORMAT = new Intl.DateTimeFormat('en-US', {
  hour: 'numeric',
  minute: '2-digit',
});

const MONTH_DAY_FORMAT = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
});

function formatPastTimestamp(iso: string, now: Date): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const nowDay = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const dateDay = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const diffDays = Math.round((nowDay - dateDay) / 86_400_000);
  const time = TIME_FORMAT.format(date).replace(/[\u202f\u00a0]/g, ' ');
  if (diffDays === 0) return `Today ${time}`;
  if (diffDays === 1) return `Yesterday ${time}`;
  return MONTH_DAY_FORMAT.format(date).replace(/[\u202f\u00a0]/g, ' ');
}

interface HostUiState {
  activeTab: SidebarTabId;
  expanded: {
    missing: boolean;
    upcoming: boolean;
    announcements: boolean;
    graded: boolean;
    ungraded: boolean;
    completedCombined: boolean;
  };
}

const uiStateByHost = new WeakMap<HTMLElement, HostUiState>();
const lastRenderedByHost = new WeakMap<
  HTMLElement,
  {
    state: TodoPanelState;
    callbacks: TodoPanelCallbacks;
    now: Date;
    typography: TodoPanelTypography;
    options: TodoPanelOptions;
  }
>();

/** Shadow-root styles for `<oc-todo-panel>` (exported for the visual harness). */
export const TODO_PANEL_CSS = `
:host {
  display: block;
  box-sizing: border-box;
  font-family: var(--oc-todo-font, var(--oc-font, inherit));
  font-size: var(--oc-todo-font-size, 16px);
  line-height: 1.4;
  color: var(--oc-text-0, #1f1d1a);
}
*, *::before, *::after {
  box-sizing: border-box;
}
.panel {
  background: var(--oc-bg-1, #ffffff);
  color: var(--oc-text-0, #1f1d1a);
  border: 1px solid var(--oc-border, #c7cdd1);
  border-radius: 8px;
  padding: 12px;
}
.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 8px;
  margin-bottom: 8px;
  border-bottom: 1px solid var(--oc-border, #c7cdd1);
}
.heading {
  margin: 0;
  font-size: 1.1538em;
  font-weight: 700;
  color: var(--oc-text-0, #1f1d1a);
}
.btn {
  appearance: none;
  background: var(--oc-bg-0, #f7f5f0);
  color: var(--oc-text-0, #1f1d1a);
  border: 1px solid var(--oc-border, #c7cdd1);
  border-radius: 6px;
  padding: 3px 8px;
  font-family: inherit;
  font-size: 0.9231em;
  font-weight: 500;
  line-height: 1.4;
  cursor: pointer;
}
.btn:hover {
  background: var(--oc-bg-2, #edeae2);
}
.btn:focus-visible {
  outline: 2px solid var(--oc-link, #1b5e8a);
  outline-offset: 1px;
}
.window-bar {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-bottom: 10px;
  margin-bottom: 10px;
  border-bottom: 1px solid var(--oc-border, #c7cdd1);
}
.window-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.window-label {
  font-size: 0.8462em;
  font-weight: 600;
  color: var(--oc-text-1, #4f4b44);
}
.window-select {
  background-color: var(--oc-bg-0, #f7f5f0);
  color: var(--oc-text-0, #1f1d1a);
  border: 1px solid var(--oc-border, #c7cdd1);
  border-radius: 6px;
  padding: 3px 8px;
  font-family: inherit;
  font-size: 0.8462em;
  font-weight: 500;
  line-height: 1.35;
  cursor: pointer;
}
.window-select:focus-visible {
  outline: 2px solid var(--oc-link, #1b5e8a);
  outline-offset: 1px;
}
.custom-window-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.custom-window-field {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
}
.custom-window-label {
  font-size: 0.7692em;
  font-weight: 500;
  color: var(--oc-text-1, #4f4b44);
  white-space: nowrap;
}
.window-num-input {
  width: 52px;
  padding: 2px 5px;
  border-radius: 5px;
  border: 1px solid var(--oc-border, #c7cdd1);
  background-color: var(--oc-bg-0, #f7f5f0);
  color: var(--oc-text-0, #1f1d1a);
  font-family: inherit;
  font-size: 0.8em;
  font-weight: 500;
  text-align: right;
}
.window-num-input:focus-visible {
  outline: 2px solid var(--oc-link, #1b5e8a);
  outline-offset: 1px;
}
.progress-block {
  padding-bottom: 10px;
  margin-bottom: 10px;
  border-bottom: 1px solid var(--oc-border, #c7cdd1);
}
.progress-header {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 8px;
}
.progress-title {
  margin: 0;
  font-size: 0.8462em;
  font-weight: 700;
  color: var(--oc-text-0, #1f1d1a);
}
.progress-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.progress-row {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.progress-row-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}
.progress-course {
  font-size: 0.8462em;
  font-weight: 600;
  color: var(--oc-text-0, #1f1d1a);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}
.progress-stat {
  font-size: 0.7692em;
  color: var(--oc-text-1, #4f4b44);
  flex-shrink: 0;
}
.progress-track {
  width: 100%;
  height: 6px;
  border-radius: 999px;
  background: var(--oc-bg-2, #edeae2);
  border: 1px solid var(--oc-border, #c7cdd1);
  overflow: hidden;
}
.progress-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--oc-progress-color, var(--oc-link, #1b5e8a));
  transition: width 0.2s ease;
}
.tablist {
  display: flex;
  gap: 4px;
  margin-bottom: 10px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--oc-border, #c7cdd1);
}
.tab {
  appearance: none;
  flex: 1 1 0;
  min-width: 0;
  background: transparent;
  color: var(--oc-text-1, #4f4b44);
  border: 1px solid transparent;
  border-radius: 6px;
  padding: 4px 5px;
  font-family: inherit;
  font-size: 0.8em;
  font-weight: 500;
  line-height: 1.3;
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
}
.tab:hover {
  background: var(--oc-bg-0, #f7f5f0);
  color: var(--oc-text-0, #1f1d1a);
}
.tab[aria-selected="true"] {
  background: var(--oc-bg-2, #edeae2);
  color: var(--oc-text-0, #1f1d1a);
  border-color: var(--oc-link, #1b5e8a);
  font-weight: 700;
}
.tab:focus-visible {
  outline: 2px solid var(--oc-link, #1b5e8a);
  outline-offset: 1px;
}
.write-error {
  margin: 0 0 10px;
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--oc-bg-1, #ffffff);
  border: 1px solid var(--oc-overdue-color, #c62828);
  color: var(--oc-overdue-color, #c62828);
  font-size: 0.9231em;
  font-weight: 600;
}
.message {
  margin: 6px 0;
  color: var(--oc-text-1, #4f4b44);
  font-size: 0.9231em;
}
.error-box {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  padding: 4px 0;
}
.section {
  margin-top: 10px;
}
.section:first-of-type {
  margin-top: 0;
}
.section-heading {
  margin: 0 0 6px;
  font-size: 0.9231em;
  font-weight: 700;
  letter-spacing: 0.01em;
  color: var(--oc-text-0, #1f1d1a);
}
.section-heading.missing {
  color: var(--oc-overdue-color, #c62828);
}
.list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--oc-border, #e2e5e9);
}
.row:last-child {
  padding-bottom: 0;
  border-bottom: none;
}
.checkbox {
  margin: 2px 0 0;
  width: 1.15em;
  height: 1.15em;
  flex-shrink: 0;
  cursor: pointer;
  accent-color: var(--oc-link, #1b5e8a);
}
.row-body {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.row-meta-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.course {
  font-size: 0.8462em;
  font-weight: 600;
  color: var(--oc-text-1, #4f4b44);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}
.unread-badge {
  flex-shrink: 0;
  font-size: 0.72em;
  font-weight: 700;
  padding: 1px 5px;
  border-radius: 999px;
  background: var(--oc-bg-2, #edeae2);
  color: var(--oc-link, #1b5e8a);
  border: 1px solid var(--oc-border, #c7cdd1);
}
.score-badge {
  flex-shrink: 0;
  font-size: 0.8em;
  font-weight: 700;
  color: var(--oc-success-color, #0d6e35);
}
.title {
  font-size: 1em;
  font-weight: 500;
  color: var(--oc-link, #1b5e8a);
  text-decoration: none;
  word-break: break-word;
}
a.title:hover {
  text-decoration: underline;
}
.snippet {
  margin: 2px 0 0;
  font-size: 0.8462em;
  color: var(--oc-text-1, #4f4b44);
  word-break: break-word;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.due {
  font-size: 0.8462em;
  color: var(--oc-text-1, #4f4b44);
}
.due.missing {
  color: var(--oc-overdue-color, #c62828);
  font-weight: 600;
}
.row.checked .title,
.row.checked .course,
.row.checked .due,
.row.checked .due.missing {
  color: var(--oc-text-1, #4f4b44);
  text-decoration: line-through;
  font-weight: 400;
}
.show-more {
  margin-top: 8px;
  width: 100%;
  text-align: center;
}
.sr-status {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
`;

function getUiState(host: HTMLElement): HostUiState {
  let state = uiStateByHost.get(host);
  if (!state) {
    state = {
      activeTab: 'todo',
      expanded: {
        missing: false,
        upcoming: false,
        announcements: false,
        graded: false,
        ungraded: false,
        completedCombined: false,
      },
    };
    uiStateByHost.set(host, state);
  }
  return state;
}

function getOrCreateShadowParts(host: HTMLElement): {
  body: HTMLElement;
  statusEl: HTMLElement;
} {
  const doc = host.ownerDocument;
  const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
  let style = shadow.querySelector<HTMLStyleElement>('style');
  if (!style) {
    style = doc.createElement('style');
    style.textContent = TODO_PANEL_CSS;
    shadow.appendChild(style);
  }
  let panel = shadow.querySelector<HTMLElement>('.panel');
  if (!panel) {
    panel = doc.createElement('section');
    panel.className = 'panel';
    panel.setAttribute('aria-label', t.todo.heading);
    shadow.appendChild(panel);
  }
  let statusEl = shadow.querySelector<HTMLElement>('.sr-status');
  if (!statusEl) {
    statusEl = doc.createElement('div');
    statusEl.className = 'sr-status';
    statusEl.setAttribute('role', 'status');
    statusEl.setAttribute('aria-live', 'polite');
    shadow.appendChild(statusEl);
  }
  return { body: panel, statusEl };
}

function courseLabel(state: TodoPanelState, courseId: string): string {
  const course = state.courses.get(courseId);
  if (!course) return '';
  return course.courseCode.trim() || course.name.trim();
}

function rerenderLatest(host: HTMLElement): void {
  const latest = lastRenderedByHost.get(host);
  if (latest) {
    renderTodoPanel(
      host,
      latest.state,
      latest.callbacks,
      latest.now,
      undefined,
      latest.typography,
      latest.options,
    );
  }
}

function currentOriginFromDoc(doc: Document): string {
  try {
    const origin = doc.defaultView?.location?.origin ?? globalThis.location?.origin ?? '';
    return origin && origin !== 'null' ? origin : '';
  } catch {
    return '';
  }
}

function renderWindowBar(
  doc: Document,
  body: HTMLElement,
  settings: TodoSettings,
  callbacks: TodoPanelCallbacks,
): void {
  const bar = doc.createElement('div');
  bar.className = 'window-bar';

  const row = doc.createElement('div');
  row.className = 'window-row';

  const label = doc.createElement('label');
  label.className = 'window-label';
  label.htmlFor = 'oc-todo-window-select';
  label.textContent = t.todo.windowLabel;

  const select = doc.createElement('select');
  select.id = 'oc-todo-window-select';
  select.className = 'window-select';
  for (const tf of PROGRESS_TIMEFRAMES) {
    const opt = doc.createElement('option');
    opt.value = tf;
    opt.textContent = t.todo.progressTimeframes[tf];
    opt.selected = settings.progressTimeframe === tf;
    select.appendChild(opt);
  }
  select.value = settings.progressTimeframe;
  select.addEventListener('change', () => {
    callbacks.onTimeframeChange?.(select.value as ProgressTimeframe);
  });

  row.append(label, select);
  bar.appendChild(row);

  if (settings.progressTimeframe === 'custom') {
    const customRow = doc.createElement('div');
    customRow.className = 'custom-window-row';

    const makeField = (
      id: string,
      shortLabel: string,
      ariaLabel: string,
      value: number,
      min: number,
      max: number,
      onValue: (n: number) => void,
    ) => {
      const wrap = doc.createElement('div');
      wrap.className = 'custom-window-field';

      const lbl = doc.createElement('label');
      lbl.className = 'custom-window-label';
      lbl.htmlFor = id;
      lbl.textContent = shortLabel;

      const input = doc.createElement('input');
      input.id = id;
      input.type = 'number';
      input.className = 'window-num-input';
      input.min = String(min);
      input.max = String(max);
      input.value = String(value);
      input.setAttribute('aria-label', ariaLabel);
      input.addEventListener('change', () => {
        const parsed = Number(input.value.trim());
        if (Number.isFinite(parsed)) {
          const clamped = Math.min(max, Math.max(min, Math.round(parsed)));
          input.value = String(clamped);
          onValue(clamped);
        }
      });

      wrap.append(lbl, input);
      return wrap;
    };

    customRow.append(
      makeField(
        'oc-todo-custom-past',
        t.todo.customPastDaysShort,
        t.todo.customPastDaysAria,
        settings.lookbackDays,
        LOOKBACK_DAYS_MIN,
        LOOKBACK_DAYS_MAX,
        (lookbackDays) => callbacks.onCustomWindowChange?.({ lookbackDays }),
      ),
      makeField(
        'oc-todo-custom-next',
        t.todo.customNextDaysShort,
        t.todo.customNextDaysAria,
        settings.upcomingDays,
        UPCOMING_DAYS_MIN,
        UPCOMING_DAYS_MAX,
        (upcomingDays) => callbacks.onCustomWindowChange?.({ upcomingDays }),
      ),
    );

    bar.appendChild(customRow);
  }

  body.appendChild(bar);
}

function renderProgressSection(
  doc: Document,
  body: HTMLElement,
  state: TodoPanelState,
  settings: TodoSettings,
  courseColors?: ReadonlyMap<string, string>,
): void {
  const block = doc.createElement('div');
  block.className = 'progress-block';
  block.setAttribute('role', 'region');
  block.setAttribute('aria-label', t.todo.progressHeading);

  const header = doc.createElement('div');
  header.className = 'progress-header';

  const title = doc.createElement('div');
  title.className = 'progress-title';
  title.textContent = t.todo.progressHeading;

  header.appendChild(title);
  block.appendChild(header);

  const assignStatus = state.assignmentsStatus ?? 'ready';
  if (assignStatus === 'idle' || assignStatus === 'loading') {
    const msg = doc.createElement('p');
    msg.className = 'message';
    msg.textContent = t.todo.progressLoading;
    block.appendChild(msg);
    body.appendChild(block);
    return;
  }

  if (assignStatus === 'error') {
    const msg = doc.createElement('p');
    msg.className = 'message';
    msg.textContent = t.todo.progressLoadError;
    block.appendChild(msg);
    body.appendChild(block);
    return;
  }

  const entries: readonly CourseProgress[] = state.progress ?? [];
  if (entries.length === 0) {
    const origin = currentOriginFromDoc(doc);
    const disabled = new Set(settings.disabledProgressCourses);
    const hasEnabledCourse = Array.from(state.courses.keys()).some(
      (courseId) => !origin || !disabled.has(`${origin}|${courseId}`),
    );
    const msg = doc.createElement('p');
    msg.className = 'message';
    msg.textContent =
      hasEnabledCourse && settings.progressHideIdleCourses
        ? t.todo.progressNoWorkInWindow
        : t.todo.progressEmpty;
    block.appendChild(msg);
    body.appendChild(block);
    return;
  }

  const list = doc.createElement('ul');
  list.className = 'progress-list';

  for (const entry of entries) {
    const li = doc.createElement('li');
    li.className = 'progress-row';

    const rowHead = doc.createElement('div');
    rowHead.className = 'progress-row-head';

    const nameEl = doc.createElement('span');
    nameEl.className = 'progress-course';
    nameEl.textContent = entry.courseLabel;

    const statEl = doc.createElement('span');
    statEl.className = 'progress-stat';
    statEl.textContent =
      entry.total === 0
        ? t.todo.progressNoWork
        : `${entry.completed}/${entry.total} · ${entry.percent}%`;

    rowHead.append(nameEl, statEl);

    const track = doc.createElement('div');
    track.className = 'progress-track';
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-label', `${entry.courseLabel} ${t.todo.progressHeading}`);
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', '100');
    track.setAttribute('aria-valuenow', String(entry.percent));

    const fill = doc.createElement('div');
    fill.className = 'progress-fill';
    fill.style.width = `${entry.total === 0 ? 0 : Math.min(100, Math.max(0, entry.percent))}%`;
    const color = courseColors?.get(entry.courseId);
    if (color) {
      fill.style.setProperty('--oc-progress-color', color);
    }

    track.appendChild(fill);
    li.append(rowHead, track);
    list.appendChild(li);
  }

  block.appendChild(list);
  body.appendChild(block);
}

function renderTitleLink(doc: Document, title: string, url: string): HTMLElement {
  if (url && url !== '#') {
    const link = doc.createElement('a');
    link.className = 'title';
    link.href = url;
    link.rel = 'noopener';
    link.textContent = title;
    return link;
  }
  const span = doc.createElement('span');
  span.className = 'title';
  span.textContent = title;
  return span;
}

export function renderTodoPanel(
  host: HTMLElement,
  state: TodoPanelState,
  callbacks: TodoPanelCallbacks,
  now: Date = new Date(),
  announcement?: string,
  typography: TodoPanelTypography = DEFAULT_TYPOGRAPHY,
  options: TodoPanelOptions = {},
): void {
  const settings = options.settings ?? DEFAULT_TODO_SETTINGS;
  lastRenderedByHost.set(host, { state, callbacks, now, typography, options });
  const { familyCss } = resolveWidgetFont(typography.font);
  host.style.setProperty('--oc-todo-font', familyCss);
  host.style.setProperty('--oc-todo-font-size', `${typography.fontSize}px`);
  const doc = host.ownerDocument;
  const { body, statusEl } = getOrCreateShadowParts(host);
  const ui = getUiState(host);

  const visibleTabs: SidebarTabId[] = ['todo'];
  if (settings.showAnnouncementsTab) visibleTabs.push('announcements');
  if (settings.showCompletedTab) visibleTabs.push('completed');
  if (!visibleTabs.includes(ui.activeTab)) {
    ui.activeTab = 'todo';
  }

  if (announcement !== undefined) {
    statusEl.textContent = announcement;
  } else if (state.writeError) {
    statusEl.textContent = state.writeError;
  }

  body.replaceChildren();

  const header = doc.createElement('div');
  header.className = 'header';

  const heading = doc.createElement('h2');
  heading.className = 'heading';
  heading.textContent = t.todo.heading;

  const refreshBtn = doc.createElement('button');
  refreshBtn.type = 'button';
  refreshBtn.className = 'btn';
  refreshBtn.textContent = t.todo.refresh;
  refreshBtn.addEventListener('click', () => {
    statusEl.textContent = t.todo.refreshedAnnouncement;
    callbacks.onRefresh();
  });

  header.append(heading, refreshBtn);
  body.appendChild(header);

  // Unified sidebar time window selector (applies to progress bars, to-do, announcements, completed).
  renderWindowBar(doc, body, settings, callbacks);

  // Course progress bars above the tab bar / lists (when enabled and core courses are loaded or loading).
  if (settings.showProgressBars && state.status === 'ready' && state.assignmentsStatus !== undefined) {
    renderProgressSection(doc, body, state, settings, options.courseColors);
  }

  // Tab bar (shown whenever at least one extra tab is enabled and core data is ready or secondary data exists).
  if (visibleTabs.length > 1) {
    const tablist = doc.createElement('div');
    tablist.className = 'tablist';
    tablist.setAttribute('role', 'tablist');
    tablist.setAttribute('aria-label', t.todo.tabsLabel);

    const tabButtons: HTMLButtonElement[] = [];

    const selectTab = (next: SidebarTabId, focusAfter = false) => {
      ui.activeTab = next;
      rerenderLatest(host);
      if (focusAfter) {
        const nextBtn = host.shadowRoot?.querySelector<HTMLButtonElement>(
          `button[role="tab"][data-tab="${next}"]`,
        );
        nextBtn?.focus();
      }
    };

    visibleTabs.forEach((tabId, index) => {
      const isSelected = ui.activeTab === tabId;
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'tab';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('data-tab', tabId);
      btn.setAttribute('aria-selected', String(isSelected));
      btn.tabIndex = isSelected ? 0 : -1;
      btn.textContent = t.todo.tabs[tabId];
      btn.addEventListener('click', () => selectTab(tabId));
      btn.addEventListener('keydown', (event) => {
        let nextIdx: number | null = null;
        if (event.key === 'ArrowRight') nextIdx = (index + 1) % visibleTabs.length;
        else if (event.key === 'ArrowLeft')
          nextIdx = (index - 1 + visibleTabs.length) % visibleTabs.length;
        else if (event.key === 'Home') nextIdx = 0;
        else if (event.key === 'End') nextIdx = visibleTabs.length - 1;
        if (nextIdx !== null) {
          event.preventDefault();
          selectTab(visibleTabs[nextIdx]!, true);
        }
      });
      tabButtons.push(btn);
      tablist.appendChild(btn);
    });

    body.appendChild(tablist);
  }

  if (state.writeError && ui.activeTab === 'todo') {
    const banner = doc.createElement('div');
    banner.className = 'write-error';
    banner.setAttribute('role', 'alert');
    banner.textContent = state.writeError;
    body.appendChild(banner);
  }

  if (ui.activeTab === 'announcements') {
    renderAnnouncementsTab(doc, host, body, state, settings, callbacks, now);
    return;
  }

  if (ui.activeTab === 'completed') {
    renderCompletedTab(doc, host, body, state, settings, callbacks, now);
    return;
  }

  // --- To-do tab ---
  if (state.status === 'idle' || state.status === 'loading') {
    const msg = doc.createElement('p');
    msg.className = 'message';
    msg.textContent = t.todo.loading;
    body.appendChild(msg);
    return;
  }

  if (state.status === 'error') {
    renderErrorBox(doc, body, t.todo.loadError, callbacks.onRefresh);
    return;
  }

  const { missing, upcoming } = state.model;
  if (missing.length === 0 && upcoming.length === 0) {
    const empty = doc.createElement('p');
    empty.className = 'message';
    empty.textContent = t.todo.empty;
    body.appendChild(empty);
    return;
  }

  const renderSection = (section: TodoSection, items: readonly TodoItem[], label: string) => {
    if (items.length === 0) return;

    const wrap = doc.createElement('div');
    wrap.className = 'section';

    const h3 = doc.createElement('h3');
    h3.className = section === 'missing' ? 'section-heading missing' : 'section-heading';
    h3.textContent = `${label} (${items.length})`;
    wrap.appendChild(h3);

    const list = doc.createElement('ul');
    list.className = 'list';

    const showAll = ui.expanded[section];
    const visible = showAll ? items : items.slice(0, INITIAL_SECTION_LIMIT);

    for (const item of visible) {
      const li = doc.createElement('li');
      li.className = item.checked ? 'row checked' : 'row';

      const checkbox = doc.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.className = 'checkbox';
      checkbox.checked = item.checked;
      checkbox.setAttribute('aria-label', item.title);
      checkbox.addEventListener('change', () => {
        const nextChecked = checkbox.checked;
        statusEl.textContent = nextChecked
          ? `${t.todo.markedDoneAnnouncement}: ${item.title}`
          : `${t.todo.markedUndoneAnnouncement}: ${item.title}`;
        callbacks.onToggle(item.key, nextChecked);
      });

      const rowBody = doc.createElement('div');
      rowBody.className = 'row-body';

      const courseText = courseLabel(state, item.courseId);
      if (courseText) {
        const courseEl = doc.createElement('span');
        courseEl.className = 'course';
        courseEl.textContent = courseText;
        rowBody.appendChild(courseEl);
      }

      rowBody.appendChild(renderTitleLink(doc, item.title, item.url));

      const dueEl = doc.createElement('span');
      if (section === 'missing') {
        dueEl.className = 'due missing';
        dueEl.textContent = formatMissingDue(item.dueAt);
      } else {
        const due = formatDue(item.dueAt, now);
        dueEl.className = due.overdue ? 'due missing' : 'due';
        dueEl.textContent = due.text;
      }
      rowBody.appendChild(dueEl);

      li.append(checkbox, rowBody);
      list.appendChild(li);
    }

    wrap.appendChild(list);

    const remaining = items.length - visible.length;
    if (remaining > 0) {
      const moreBtn = doc.createElement('button');
      moreBtn.type = 'button';
      moreBtn.className = 'btn show-more';
      moreBtn.textContent = `${t.todo.showMorePrefix} ${remaining} ${t.todo.showMoreSuffix}`;
      moreBtn.addEventListener('click', () => {
        ui.expanded[section] = true;
        rerenderLatest(host);
      });
      wrap.appendChild(moreBtn);
    }

    body.appendChild(wrap);
  };

  renderSection('missing', missing, t.todo.missingHeading);
  renderSection('upcoming', upcoming, t.todo.upcomingHeading);
}

function renderErrorBox(
  doc: Document,
  parent: HTMLElement,
  message: string,
  onRetry: () => void,
): void {
  const errorBox = doc.createElement('div');
  errorBox.className = 'error-box';

  const msg = doc.createElement('p');
  msg.className = 'message';
  msg.textContent = message;

  const retryBtn = doc.createElement('button');
  retryBtn.type = 'button';
  retryBtn.className = 'btn';
  retryBtn.textContent = t.todo.retry;
  retryBtn.addEventListener('click', onRetry);

  errorBox.append(msg, retryBtn);
  parent.appendChild(errorBox);
}

function renderAnnouncementsTab(
  doc: Document,
  host: HTMLElement,
  body: HTMLElement,
  state: TodoPanelState,
  settings: TodoSettings,
  callbacks: TodoPanelCallbacks,
  now: Date,
): void {
  const annStatus = state.announcementsStatus ?? 'ready';
  if (annStatus === 'idle' || annStatus === 'loading') {
    const msg = doc.createElement('p');
    msg.className = 'message';
    msg.textContent = t.todo.announcementsLoading;
    body.appendChild(msg);
    return;
  }
  if (annStatus === 'error') {
    renderErrorBox(doc, body, t.todo.announcementsLoadError, callbacks.onRefresh);
    return;
  }

  const items: readonly CourseAnnouncement[] = state.announcements ?? [];
  if (items.length === 0) {
    const empty = doc.createElement('p');
    empty.className = 'message';
    empty.textContent = t.todo.announcementsEmpty;
    body.appendChild(empty);
    return;
  }

  const ui = getUiState(host);
  const visible = ui.expanded.announcements ? items : items.slice(0, INITIAL_SECTION_LIMIT);

  const list = doc.createElement('ul');
  list.className = 'list';

  for (const item of visible) {
    const li = doc.createElement('li');
    li.className = 'row';

    const rowBody = doc.createElement('div');
    rowBody.className = 'row-body';

    const courseText = courseLabel(state, item.courseId);
    if (courseText || item.unread) {
      const metaTop = doc.createElement('div');
      metaTop.className = 'row-meta-top';

      const courseEl = doc.createElement('span');
      courseEl.className = 'course';
      courseEl.textContent = courseText;
      metaTop.appendChild(courseEl);

      if (item.unread) {
        const badge = doc.createElement('span');
        badge.className = 'unread-badge';
        badge.textContent = t.todo.announcementUnreadBadge;
        metaTop.appendChild(badge);
      }
      rowBody.appendChild(metaTop);
    }

    rowBody.appendChild(renderTitleLink(doc, item.title, item.url));

    if (settings.showAnnouncementSnippets && item.snippet) {
      const snippetEl = doc.createElement('p');
      snippetEl.className = 'snippet';
      snippetEl.textContent = item.snippet;
      rowBody.appendChild(snippetEl);
    }

    const postedText = formatPastTimestamp(item.postedAt, now);
    const metaParts = [postedText, item.authorName].filter((part): part is string => Boolean(part));
    if (metaParts.length > 0) {
      const dueEl = doc.createElement('span');
      dueEl.className = 'due';
      dueEl.textContent = metaParts.join(' · ');
      rowBody.appendChild(dueEl);
    }

    li.appendChild(rowBody);
    list.appendChild(li);
  }

  body.appendChild(list);

  const remaining = items.length - visible.length;
  if (remaining > 0) {
    const moreBtn = doc.createElement('button');
    moreBtn.type = 'button';
    moreBtn.className = 'btn show-more';
    moreBtn.textContent = `${t.todo.showMorePrefix} ${remaining} ${t.todo.showMoreSuffix}`;
    moreBtn.addEventListener('click', () => {
      ui.expanded.announcements = true;
      rerenderLatest(host);
    });
    body.appendChild(moreBtn);
  }
}

function renderCompletedTab(
  doc: Document,
  host: HTMLElement,
  body: HTMLElement,
  state: TodoPanelState,
  settings: TodoSettings,
  callbacks: TodoPanelCallbacks,
  now: Date,
): void {
  const assignStatus = state.assignmentsStatus ?? 'ready';
  if (assignStatus === 'idle' || assignStatus === 'loading') {
    const msg = doc.createElement('p');
    msg.className = 'message';
    msg.textContent = t.todo.completedLoading;
    body.appendChild(msg);
    return;
  }
  if (assignStatus === 'error') {
    renderErrorBox(doc, body, t.todo.completedLoadError, callbacks.onRefresh);
    return;
  }

  const completed = state.completed ?? EMPTY_COMPLETED;
  if (completed.combined.length === 0) {
    const empty = doc.createElement('p');
    empty.className = 'message';
    empty.textContent = t.todo.completedEmpty;
    body.appendChild(empty);
    return;
  }

  const ui = getUiState(host);

  const renderCompletedSection = (
    expandKey: 'graded' | 'ungraded' | 'completedCombined',
    items: readonly CompletedItem[],
    headingLabel: string,
  ) => {
    if (items.length === 0) return;

    const wrap = doc.createElement('div');
    wrap.className = 'section';

    const h3 = doc.createElement('h3');
    h3.className = 'section-heading';
    h3.textContent = `${headingLabel} (${items.length})`;
    wrap.appendChild(h3);

    const list = doc.createElement('ul');
    list.className = 'list';

    const visible = ui.expanded[expandKey] ? items : items.slice(0, INITIAL_SECTION_LIMIT);

    for (const item of visible) {
      const li = doc.createElement('li');
      li.className = 'row';

      const rowBody = doc.createElement('div');
      rowBody.className = 'row-body';

      const courseText = courseLabel(state, item.courseId);
      const scoreText =
        item.status === 'graded' && settings.completedShowScores
          ? formatCompletedScore(item)
          : null;

      if (courseText || scoreText) {
        const metaTop = doc.createElement('div');
        metaTop.className = 'row-meta-top';

        const courseEl = doc.createElement('span');
        courseEl.className = 'course';
        courseEl.textContent = courseText;
        metaTop.appendChild(courseEl);

        if (scoreText) {
          const scoreEl = doc.createElement('span');
          scoreEl.className = 'score-badge';
          scoreEl.textContent = scoreText;
          metaTop.appendChild(scoreEl);
        }
        rowBody.appendChild(metaTop);
      }

      rowBody.appendChild(renderTitleLink(doc, item.title, item.url));

      const when = formatPastTimestamp(item.finishedAt, now);
      const prefix =
        item.status === 'graded' ? t.todo.completedGradedPrefix : t.todo.completedSubmittedPrefix;
      if (when) {
        const dueEl = doc.createElement('span');
        dueEl.className = 'due';
        dueEl.textContent = `${prefix} · ${when}`;
        rowBody.appendChild(dueEl);
      }

      li.appendChild(rowBody);
      list.appendChild(li);
    }

    wrap.appendChild(list);

    const remaining = items.length - visible.length;
    if (remaining > 0) {
      const moreBtn = doc.createElement('button');
      moreBtn.type = 'button';
      moreBtn.className = 'btn show-more';
      moreBtn.textContent = `${t.todo.showMorePrefix} ${remaining} ${t.todo.showMoreSuffix}`;
      moreBtn.addEventListener('click', () => {
        ui.expanded[expandKey] = true;
        rerenderLatest(host);
      });
      wrap.appendChild(moreBtn);
    }

    body.appendChild(wrap);
  };

  if (settings.completedGradedFirst) {
    renderCompletedSection('graded', completed.graded, t.todo.completedGradedHeading);
    renderCompletedSection('ungraded', completed.ungraded, t.todo.completedUngradedHeading);
  } else {
    renderCompletedSection('completedCombined', completed.combined, t.todo.completedAllHeading);
  }
}
