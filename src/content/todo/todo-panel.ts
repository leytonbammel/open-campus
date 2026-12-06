import { DEFAULT_TODO_FONT_SIZE } from '../../lib/storage/todo-settings';
import { t } from '../../lib/strings';
import { resolveWidgetFont } from '../../lib/themes/fonts';
import type { TodoItem, TodoSection } from '../../lib/todo/model';
import { formatDue, formatMissingDue } from '../cards/format';
import type { TodoStoreState } from './todo-store';

const INITIAL_SECTION_LIMIT = 10;

export interface TodoPanelCallbacks {
  onToggle: (key: string, checked: boolean) => void;
  onRefresh: () => void;
}

export interface TodoPanelTypography {
  font: string | null;
  fontSize: number;
}

const DEFAULT_TYPOGRAPHY: TodoPanelTypography = {
  font: null,
  fontSize: DEFAULT_TODO_FONT_SIZE,
};

interface ExpandedState {
  missing: boolean;
  upcoming: boolean;
}

const expandedByHost = new WeakMap<HTMLElement, ExpandedState>();
const lastRenderedByHost = new WeakMap<
  HTMLElement,
  {
    state: TodoStoreState;
    callbacks: TodoPanelCallbacks;
    now: Date;
    typography: TodoPanelTypography;
  }
>();

/** Shadow-root styles for `<oc-todo-panel>` (exported for the visual harness). */
export const TODO_PANEL_CSS = `
:host {
  display: block;
  box-sizing: border-box;
  font-family: var(--oc-todo-font, var(--oc-font, inherit));
  font-size: var(--oc-todo-font-size, 13px);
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
.course {
  font-size: 0.8462em;
  font-weight: 600;
  color: var(--oc-text-1, #4f4b44);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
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

function getExpanded(host: HTMLElement): ExpandedState {
  let state = expandedByHost.get(host);
  if (!state) {
    state = { missing: false, upcoming: false };
    expandedByHost.set(host, state);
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

function courseLabel(state: TodoStoreState, courseId: string): string {
  const course = state.courses.get(courseId);
  if (!course) return '';
  return course.courseCode.trim() || course.name.trim();
}

export function renderTodoPanel(
  host: HTMLElement,
  state: TodoStoreState,
  callbacks: TodoPanelCallbacks,
  now: Date = new Date(),
  announcement?: string,
  typography: TodoPanelTypography = DEFAULT_TYPOGRAPHY,
): void {
  lastRenderedByHost.set(host, { state, callbacks, now, typography });
  const { familyCss } = resolveWidgetFont(typography.font);
  host.style.setProperty('--oc-todo-font', familyCss);
  host.style.setProperty('--oc-todo-font-size', `${typography.fontSize}px`);
  const doc = host.ownerDocument;
  const { body, statusEl } = getOrCreateShadowParts(host);
  const expanded = getExpanded(host);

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

  if (state.writeError) {
    const banner = doc.createElement('div');
    banner.className = 'write-error';
    banner.setAttribute('role', 'alert');
    banner.textContent = state.writeError;
    body.appendChild(banner);
  }

  if (state.status === 'idle' || state.status === 'loading') {
    const msg = doc.createElement('p');
    msg.className = 'message';
    msg.textContent = t.todo.loading;
    body.appendChild(msg);
    return;
  }

  if (state.status === 'error') {
    const errorBox = doc.createElement('div');
    errorBox.className = 'error-box';

    const msg = doc.createElement('p');
    msg.className = 'message';
    msg.textContent = t.todo.loadError;

    const retryBtn = doc.createElement('button');
    retryBtn.type = 'button';
    retryBtn.className = 'btn';
    retryBtn.textContent = t.todo.retry;
    retryBtn.addEventListener('click', () => {
      callbacks.onRefresh();
    });

    errorBox.append(msg, retryBtn);
    body.appendChild(errorBox);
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

    const showAll = expanded[section];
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

      if (item.url && item.url !== '#') {
        const link = doc.createElement('a');
        link.className = 'title';
        link.href = item.url;
        link.rel = 'noopener';
        link.textContent = item.title;
        rowBody.appendChild(link);
      } else {
        const titleSpan = doc.createElement('span');
        titleSpan.className = 'title';
        titleSpan.textContent = item.title;
        rowBody.appendChild(titleSpan);
      }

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
        expanded[section] = true;
        const latest = lastRenderedByHost.get(host);
        if (latest) {
          renderTodoPanel(host, latest.state, latest.callbacks, latest.now, undefined, latest.typography);
        }
      });
      wrap.appendChild(moreBtn);
    }

    body.appendChild(wrap);
  };

  renderSection('missing', missing, t.todo.missingHeading);
  renderSection('upcoming', upcoming, t.todo.upcomingHeading);
}
