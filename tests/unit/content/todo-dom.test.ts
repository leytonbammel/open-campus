import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
  TODO_ACTIVE_CLASS,
  TODO_COLUMN_CLASS,
  TODO_HOST_TAG,
  detectDashboardVariant,
  ensureTodoHost,
  removeTodoHost,
} from '../../../src/content/todo/todo-dom';

beforeEach(() => {
  document.documentElement.className = '';
  document.body.className = '';
  document.body.innerHTML = '';
});

afterEach(() => {
  document.documentElement.className = '';
  document.body.className = '';
  document.body.innerHTML = '';
});

describe('detectDashboardVariant', () => {
  test('returns classic when body has with-right-side and #right-side exists', () => {
    document.body.className = 'with-right-side';
    document.body.innerHTML = '<div id="right-side-wrapper"><aside id="right-side"></aside></div>';
    expect(detectDashboardVariant(document)).toBe('classic');
  });

  test('returns widget when [data-widget-dashboard-dark-root] or [data-testid="dashboard-tabs"] exists without with-right-side', () => {
    document.body.className = 'full-width';
    document.body.innerHTML =
      '<div data-widget-dashboard-dark-root=""></div><div id="right-side-wrapper"><aside id="right-side"></aside></div>';
    expect(detectDashboardVariant(document)).toBe('widget');

    document.body.innerHTML =
      '<div data-testid="dashboard-tabs"></div><div id="right-side-wrapper"><aside id="right-side"></aside></div>';
    expect(detectDashboardVariant(document)).toBe('widget');
  });

  test('returns none when #right-side is missing or page is neither dashboard variant', () => {
    document.body.className = 'full-width';
    document.body.innerHTML = '<div id="content">Course page</div>';
    expect(detectDashboardVariant(document)).toBe('none');

    document.body.innerHTML = '<div data-widget-dashboard-dark-root=""></div>';
    expect(detectDashboardVariant(document)).toBe('none');

    document.body.innerHTML = '<div id="right-side-wrapper"><aside id="right-side"></aside></div>';
    expect(detectDashboardVariant(document)).toBe('none');
  });
});

describe('ensureTodoHost & removeTodoHost', () => {
  test('inserts <oc-todo-panel> as first child of #right-side and sets oc-todo-active on classic dashboard', () => {
    document.body.className = 'with-right-side';
    document.body.innerHTML =
      '<aside id="right-side"><div class="Sidebar__TodoListContainer">Old To Do</div></aside>';

    const host = ensureTodoHost(document);

    expect(host).not.toBeNull();
    expect(host!.tagName.toLowerCase()).toBe(TODO_HOST_TAG);
    expect(document.getElementById('right-side')!.firstElementChild).toBe(host);
    expect(document.documentElement.classList.contains(TODO_ACTIVE_CLASS)).toBe(true);
    expect(document.documentElement.classList.contains(TODO_COLUMN_CLASS)).toBe(false);
  });

  test('adds oc-todo-active and oc-todo-column on widget dashboard without touching React-managed nodes', () => {
    document.body.className = 'full-width';
    document.body.innerHTML =
      '<div id="content"><div data-widget-dashboard-dark-root=""><span id="react-node">Hi</span></div></div><div id="right-side-wrapper"><aside id="right-side"></aside></div>';

    const host = ensureTodoHost(document);

    expect(host).not.toBeNull();
    expect(document.getElementById('right-side')!.firstElementChild).toBe(host);
    expect(document.querySelector('[data-widget-dashboard-dark-root]')!.querySelector(TODO_HOST_TAG)).toBeNull();
    expect(document.documentElement.classList.contains(TODO_ACTIVE_CLASS)).toBe(true);
    expect(document.documentElement.classList.contains(TODO_COLUMN_CLASS)).toBe(true);
  });

  test('is idempotent when called repeatedly and re-attaches if host is removed', () => {
    document.body.className = 'with-right-side';
    document.body.innerHTML = '<aside id="right-side"><div>Other</div></aside>';

    const first = ensureTodoHost(document);
    const second = ensureTodoHost(document);
    expect(second).toBe(first);
    expect(document.querySelectorAll(TODO_HOST_TAG)).toHaveLength(1);

    first!.remove();
    const third = ensureTodoHost(document);
    expect(third).not.toBeNull();
    expect(document.getElementById('right-side')!.firstElementChild).toBe(third);
    expect(document.querySelectorAll(TODO_HOST_TAG)).toHaveLength(1);
  });

  test('removeTodoHost removes host and clears html classes', () => {
    document.body.className = 'full-width';
    document.body.innerHTML =
      '<div data-widget-dashboard-dark-root=""></div><aside id="right-side"></aside>';

    ensureTodoHost(document);
    removeTodoHost(document);

    expect(document.querySelectorAll(TODO_HOST_TAG)).toHaveLength(0);
    expect(document.documentElement.classList.contains(TODO_ACTIVE_CLASS)).toBe(false);
    expect(document.documentElement.classList.contains(TODO_COLUMN_CLASS)).toBe(false);
  });
});
