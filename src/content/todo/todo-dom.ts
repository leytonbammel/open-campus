export type DashboardVariant = 'classic' | 'widget' | 'none';

export const TODO_HOST_TAG = 'oc-todo-panel';
export const TODO_ACTIVE_CLASS = 'oc-todo-active';
export const TODO_COLUMN_CLASS = 'oc-todo-column';

const WIDGET_DASHBOARD_SELECTOR =
  '[data-widget-dashboard-dark-root], [data-testid="dashboard-tabs"]';

export function detectDashboardVariant(doc: Document): DashboardVariant {
  if (!doc.body || !doc.getElementById('right-side')) return 'none';
  if (doc.body.classList.contains('with-right-side')) return 'classic';
  if (doc.querySelector(WIDGET_DASHBOARD_SELECTOR) !== null) return 'widget';
  return 'none';
}

export function ensureTodoHost(doc: Document): HTMLElement | null {
  const variant = detectDashboardVariant(doc);
  if (variant === 'none') {
    removeTodoHost(doc);
    return null;
  }

  const rightSide = doc.getElementById('right-side');
  if (!rightSide) {
    removeTodoHost(doc);
    return null;
  }

  const html = doc.documentElement;
  html.classList.add(TODO_ACTIVE_CLASS);
  html.classList.toggle(TODO_COLUMN_CLASS, variant === 'widget');

  const existingAll = Array.from(doc.querySelectorAll<HTMLElement>(TODO_HOST_TAG));
  let host = existingAll[0] ?? null;
  for (let i = 1; i < existingAll.length; i++) {
    existingAll[i]!.remove();
  }

  if (!host) {
    host = doc.createElement(TODO_HOST_TAG);
  }

  if (rightSide.firstElementChild !== host) {
    rightSide.prepend(host);
  }

  return host;
}

export function removeTodoHost(doc: Document): void {
  for (const el of Array.from(doc.querySelectorAll(TODO_HOST_TAG))) {
    el.remove();
  }
  doc.documentElement.classList.remove(TODO_ACTIVE_CLASS, TODO_COLUMN_CLASS);
}
