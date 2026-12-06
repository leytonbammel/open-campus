import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { TODO_FONT_LINK_ID } from '../../../src/content/font-loader';
import { startTodo } from '../../../src/content/todo/start-todo';
import { renderTodoPanel } from '../../../src/content/todo/todo-panel';
import { resetTodoStoreForTest, type TodoStoreState } from '../../../src/content/todo/todo-store';
import * as endpoints from '../../../src/lib/canvas/endpoints';
import { updateTodoSettings } from '../../../src/lib/storage/todo-settings';
import { t } from '../../../src/lib/strings';
import { fontHref } from '../../../src/lib/themes/fonts';
import type { TodoItem } from '../../../src/lib/todo/model';
import { makeUpcomingItem } from '../helpers/upcoming-item';

const NOW = new Date(2026, 11, 10, 14, 0, 0, 0);

function makeItem(overrides: Partial<TodoItem>): TodoItem {
  return {
    key: 'assignment:1',
    plannableType: 'assignment',
    id: '1',
    assignmentId: '1',
    courseId: '101',
    title: 'Problem Set 1',
    dueAt: new Date(2026, 11, 11, 23, 59).toISOString(),
    url: 'https://canvas.example.edu/courses/101/assignments/1',
    overrideId: null,
    section: 'upcoming',
    checked: false,
    ...overrides,
  };
}

function makeReadyState(overrides: Partial<TodoStoreState> = {}): TodoStoreState {
  return {
    status: 'ready',
    model: { missing: [], upcoming: [] },
    courses: new Map([
      ['101', { courseId: '101', name: 'Intro to Biology', courseCode: 'BIO 101' }],
      ['102', { courseId: '102', name: 'World History', courseCode: '' }],
    ]),
    writeError: null,
    ...overrides,
  };
}

async function flushFrame(): Promise<void> {
  await new Promise<void>((r) => setTimeout(r, 0));
  await new Promise<void>((r) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => r());
    } else {
      setTimeout(r, 0);
    }
  });
  await new Promise<void>((r) => setTimeout(r, 0));
}

let stops: Array<() => void> = [];

beforeEach(() => {
  fakeBrowser.reset();
  resetTodoStoreForTest();
  document.documentElement.className = '';
  document.body.className = '';
  document.body.innerHTML = '';
  stops = [];
  vi.restoreAllMocks();
});

afterEach(() => {
  for (const stop of stops) stop();
  stops = [];
  resetTodoStoreForTest();
  document.documentElement.className = '';
  document.body.className = '';
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('renderTodoPanel', () => {
  test('renders loading state before data is ready', () => {
    const host = document.createElement('oc-todo-panel');
    document.body.appendChild(host);

    renderTodoPanel(
      host,
      { status: 'loading', model: { missing: [], upcoming: [] }, courses: new Map(), writeError: null },
      { onToggle: vi.fn(), onRefresh: vi.fn() },
      NOW,
    );

    expect(host.shadowRoot!.textContent).toContain(t.todo.loading);
    expect(host.shadowRoot!.querySelector('[role="status"][aria-live="polite"]')).not.toBeNull();
  });

  test('renders error state with Retry button that triggers onRefresh', () => {
    const host = document.createElement('oc-todo-panel');
    document.body.appendChild(host);
    const onRefresh = vi.fn();

    renderTodoPanel(
      host,
      { status: 'error', model: { missing: [], upcoming: [] }, courses: new Map(), writeError: null },
      { onToggle: vi.fn(), onRefresh },
      NOW,
    );

    expect(host.shadowRoot!.textContent).toContain(t.todo.loadError);
    const retryBtn = Array.from(host.shadowRoot!.querySelectorAll('button')).find(
      (b) => b.textContent === t.todo.retry,
    )!;
    retryBtn.click();
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  test('renders empty state ("You\'re all caught up.") when both sections are empty', () => {
    const host = document.createElement('oc-todo-panel');
    document.body.appendChild(host);

    renderTodoPanel(host, makeReadyState(), { onToggle: vi.fn(), onRefresh: vi.fn() }, NOW);

    expect(host.shadowRoot!.textContent).toContain(t.todo.empty);
  });

  test('renders Missing (N) then Upcoming (N) with accessible checkboxes, course fallback, safe textContent, and # link handling', () => {
    const host = document.createElement('oc-todo-panel');
    document.body.appendChild(host);
    const onToggle = vi.fn();

    const state = makeReadyState({
      model: {
        missing: [
          makeItem({
            key: 'assignment:m1',
            id: 'm1',
            courseId: '101',
            title: '<img src=x onerror=alert(1)> Lab',
            dueAt: new Date(2026, 11, 8, 23, 59).toISOString(),
            url: 'https://canvas.example.edu/courses/101/assignments/m1',
            section: 'missing',
          }),
        ],
        upcoming: [
          makeItem({
            key: 'assignment:u1',
            id: 'u1',
            courseId: '102',
            title: 'Reading Response',
            dueAt: new Date(2026, 11, 11, 18, 0).toISOString(),
            url: '#',
            section: 'upcoming',
            checked: true,
          }),
        ],
      },
    });

    renderTodoPanel(host, state, { onToggle, onRefresh: vi.fn() }, NOW);

    const shadow = host.shadowRoot!;
    const headings = Array.from(shadow.querySelectorAll('h3')).map((h) => h.textContent);
    expect(headings).toEqual(['Missing (1)', 'Upcoming (1)']);

    // XSS safety: no <img> injected, raw text preserved
    expect(shadow.querySelector('img')).toBeNull();
    expect(shadow.textContent).toContain('<img src=x onerror=alert(1)> Lab');
    expect(shadow.textContent).toContain('BIO 101');
    expect(shadow.textContent).toContain('missing · Dec 8');

    // Course without courseCode falls back to name; url === '#' renders span instead of anchor
    expect(shadow.textContent).toContain('World History');
    const rows = shadow.querySelectorAll('.row');
    expect(rows[0]!.querySelector('a.title')?.getAttribute('href')).toBe(
      'https://canvas.example.edu/courses/101/assignments/m1',
    );
    expect(rows[1]!.querySelector('a.title')).toBeNull();
    expect(rows[1]!.querySelector('span.title')?.textContent).toBe('Reading Response');
    expect(rows[1]!.classList.contains('checked')).toBe(true);

    // Checkbox click invokes onToggle
    const cb = rows[0]!.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(cb.getAttribute('aria-label')).toBe('<img src=x onerror=alert(1)> Lab');
    cb.checked = true;
    cb.dispatchEvent(new Event('change'));
    expect(onToggle).toHaveBeenCalledWith('assignment:m1', true);
  });

  test('truncates each section at 10 rows with a "Show N more" button that expands it', () => {
    const host = document.createElement('oc-todo-panel');
    document.body.appendChild(host);

    const upcoming = Array.from({ length: 13 }, (_, i) =>
      makeItem({
        key: `assignment:${i + 1}`,
        id: String(i + 1),
        title: `Assignment ${i + 1}`,
      }),
    );

    renderTodoPanel(
      host,
      makeReadyState({ model: { missing: [], upcoming } }),
      { onToggle: vi.fn(), onRefresh: vi.fn() },
      NOW,
    );

    const shadow = host.shadowRoot!;
    expect(shadow.querySelectorAll('.row')).toHaveLength(10);
    const moreBtn = shadow.querySelector<HTMLButtonElement>('button.show-more')!;
    expect(moreBtn.textContent).toBe('Show 3 more');

    moreBtn.click();
    expect(shadow.querySelectorAll('.row')).toHaveLength(13);
    expect(shadow.querySelector('button.show-more')).toBeNull();
  });

  test('renders write-error banner and aria-live status when writeError is set', () => {
    const host = document.createElement('oc-todo-panel');
    document.body.appendChild(host);

    renderTodoPanel(
      host,
      makeReadyState({ writeError: t.todo.writeError }),
      { onToggle: vi.fn(), onRefresh: vi.fn() },
      NOW,
    );

    const shadow = host.shadowRoot!;
    expect(shadow.querySelector('.write-error[role="alert"]')?.textContent).toBe(t.todo.writeError);
    expect(shadow.querySelector('.sr-status')?.textContent).toBe(t.todo.writeError);
  });
});

describe('startTodo lifecycle', () => {
  test('mounts by default, re-attaches via MutationObserver if #right-side is replaced, and cleans up when disabled', async () => {
    document.body.className = 'full-width';
    document.body.innerHTML =
      '<div data-widget-dashboard-dark-root=""></div><div id="right-side-wrapper"><aside id="right-side"></aside></div>';

    const future = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    vi.spyOn(endpoints, 'getActiveCourses').mockResolvedValue({
      items: [{ courseId: '101', name: 'Biology', courseCode: 'BIO 101' }],
      complete: true,
    });
    vi.spyOn(endpoints, 'getCalendarPlannerItems').mockResolvedValue({
      items: [makeUpcomingItem({ id: '1', assignmentId: '1', courseId: '101', dueAt: future, title: 'Lab 1' })],
      complete: true,
    });
    vi.spyOn(endpoints, 'getMissingSubmissions').mockResolvedValue({ items: [], complete: true });

    stops.push(startTodo(document));
    await flushFrame();

    // Enabled by default
    const host = document.querySelector('oc-todo-panel')!;
    expect(host).not.toBeNull();
    expect(host.shadowRoot!.textContent).toContain('Lab 1');

    // Simulate Canvas clearing #right-side -> MutationObserver re-attaches host
    document.getElementById('right-side')!.replaceChildren();
    await flushFrame();
    expect(document.getElementById('right-side')!.querySelector('oc-todo-panel')).not.toBeNull();

    // Disable in settings -> cleans up host, classes, and font link
    await updateTodoSettings({ enabled: false });
    await flushFrame();
    expect(document.querySelector('oc-todo-panel')).toBeNull();
    expect(document.documentElement.classList.contains('oc-todo-active')).toBe(false);
    expect(document.getElementById(TODO_FONT_LINK_ID)).toBeNull();

    // Re-enable in settings -> mounts again
    await updateTodoSettings({ enabled: true });
    await flushFrame();
    expect(document.querySelector('oc-todo-panel')).not.toBeNull();
  });

  test('applies custom to-do font and size and manages #oc-todo-font link lifecycle', async () => {
    document.body.className = 'full-width';
    document.body.innerHTML =
      '<div data-widget-dashboard-dark-root=""></div><div id="right-side-wrapper"><aside id="right-side"></aside></div>';

    vi.spyOn(endpoints, 'getActiveCourses').mockResolvedValue({ items: [], complete: true });
    vi.spyOn(endpoints, 'getCalendarPlannerItems').mockResolvedValue({ items: [], complete: true });
    vi.spyOn(endpoints, 'getMissingSubmissions').mockResolvedValue({ items: [], complete: true });

    await updateTodoSettings({ enabled: true, font: 'Lora', fontSize: 16 });
    stops.push(startTodo(document));
    await flushFrame();

    const host = document.querySelector<HTMLElement>('oc-todo-panel')!;
    expect(host.style.getPropertyValue('--oc-todo-font')).toBe('"Lora", serif');
    expect(host.style.getPropertyValue('--oc-todo-font-size')).toBe('16px');
    expect(document.getElementById(TODO_FONT_LINK_ID)?.getAttribute('href')).toBe(
      fontHref('Lora'),
    );

    // Switching to null removes the Google Fonts link and falls back to theme/Canvas font
    await updateTodoSettings({ font: null, fontSize: 12 });
    await flushFrame();

    expect(host.style.getPropertyValue('--oc-todo-font')).toBe('var(--oc-font, inherit)');
    expect(host.style.getPropertyValue('--oc-todo-font-size')).toBe('12px');
    expect(document.getElementById(TODO_FONT_LINK_ID)).toBeNull();
  });
});
