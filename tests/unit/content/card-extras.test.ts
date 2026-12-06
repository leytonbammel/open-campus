import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { findCards } from '../../../src/content/cards/card-dom';
import { mountCardExtras } from '../../../src/content/cards/card-extras';
import { startCards } from '../../../src/content/cards/start-cards';
import { CARDS_FONT_LINK_ID } from '../../../src/content/font-loader';
import { getTodoStore, resetTodoStoreForTest } from '../../../src/content/todo/todo-store';
import * as cache from '../../../src/lib/canvas/cache';
import * as endpoints from '../../../src/lib/canvas/endpoints';
import * as write from '../../../src/lib/canvas/write';
import type { CourseScore, UpcomingItem } from '../../../src/lib/canvas/types';
import { DEFAULT_CARD_SETTINGS, type CardSettings } from '../../../src/lib/storage/settings';
import { fontHref } from '../../../src/lib/themes/fonts';
import type { TodoItem, TodoModel } from '../../../src/lib/todo/model';
import { makeUpcomingItem } from '../helpers/upcoming-item';

const FIXTURE_PATH = resolve(process.cwd(), 'tests/fixtures/dom/dashboard-cards.html');
const FIXTURE_HTML = readFileSync(FIXTURE_PATH, 'utf8');
const NOW = new Date(2026, 11, 3, 10, 0); // Thu Dec 3 2026 10:00
const EMPTY_MODEL: TodoModel = { missing: [], upcoming: [] };

let stops: Array<() => void> = [];

interface HappyDomWindow {
  happyDOM?: {
    settings: {
      handleDisabledFileLoadingAsSuccess: boolean;
    };
  };
}

let prevHandleDisabledFileLoading: boolean | undefined;

beforeAll(() => {
  const settings = (window as unknown as HappyDomWindow).happyDOM?.settings;
  if (settings) {
    prevHandleDisabledFileLoading = settings.handleDisabledFileLoadingAsSuccess;
    settings.handleDisabledFileLoadingAsSuccess = true;
  }
});

afterAll(() => {
  const settings = (window as unknown as HappyDomWindow).happyDOM?.settings;
  if (settings && prevHandleDisabledFileLoading !== undefined) {
    settings.handleDisabledFileLoadingAsSuccess = prevHandleDisabledFileLoading;
  }
});

function track(stop: () => void): () => void {
  stops.push(stop);
  return stop;
}

function makeTodoItem(overrides: Partial<TodoItem>): TodoItem {
  return {
    key: 'assignment:1',
    plannableType: 'assignment',
    id: '1',
    assignmentId: '1',
    courseId: '101',
    title: 'Problem Set 1',
    dueAt: new Date(2026, 11, 4, 17, 0).toISOString(),
    url: 'https://canvas.example.edu/courses/101/assignments/1',
    overrideId: null,
    section: 'upcoming',
    checked: false,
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

beforeEach(() => {
  fakeBrowser.reset();
  resetTodoStoreForTest();
  document.documentElement.className = '';
  document.body.innerHTML = FIXTURE_HTML;
  stops = [];
  vi.restoreAllMocks();
});

afterEach(() => {
  for (const stop of stops) stop();
  stops = [];
  resetTodoStoreForTest();
  document.documentElement.className = '';
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('mountCardExtras', () => {
  test('mount twice → one host, updated content', () => {
    const [card] = findCards(document);
    const cs: CardSettings = { ...DEFAULT_CARD_SETTINGS, showGrades: true };

    mountCardExtras(card!, { courseId: card!.courseId, score: 80, grade: null }, EMPTY_MODEL, cs, NOW);
    mountCardExtras(card!, { courseId: card!.courseId, score: 81, grade: null }, EMPTY_MODEL, cs, NOW);

    expect(card!.el.querySelectorAll('oc-card-extras')).toHaveLength(1);
    expect(card!.el.querySelector('oc-card-extras')!.shadowRoot!.textContent).toContain('81%');
    expect(card!.el.querySelector('oc-card-extras')!.shadowRoot!.textContent).not.toContain('80%');
  });

  test('no badge when score hidden', () => {
    const [card] = findCards(document);
    const cs: CardSettings = {
      ...DEFAULT_CARD_SETTINGS,
      showGrades: true,
      showCounts: false,
      showAssignments: false,
    };

    mountCardExtras(card!, { courseId: card!.courseId, score: null, grade: null }, EMPTY_MODEL, cs, NOW);

    const shadow = card!.el.querySelector('oc-card-extras')!.shadowRoot!;
    expect(shadow.querySelector('.grade')).toBeNull();
    expect(shadow.textContent).not.toContain('null');
    expect(shadow.textContent).not.toContain('NaN');
  });

  test('applies hover-only class when gradesOnHover is true and sets accessible label', () => {
    const [card] = findCards(document);
    const cs: CardSettings = {
      ...DEFAULT_CARD_SETTINGS,
      showGrades: true,
      gradesOnHover: true,
    };

    mountCardExtras(card!, { courseId: card!.courseId, score: 93.5, grade: 'A' }, EMPTY_MODEL, cs, NOW);

    const badge = card!.el.querySelector('oc-card-extras')!.shadowRoot!.querySelector('.grade')!;
    expect(badge.textContent).toBe('93.5%');
    expect(badge.classList.contains('hover-only')).toBe(true);
    expect(badge.getAttribute('aria-label')).toContain('93.5%');
    expect(card!.el.classList.contains('oc-card-extras-host')).toBe(true);
  });

  test('renders missing-first assignments safely with textContent, noopener links, and red missing label', () => {
    const [card] = findCards(document);
    const cs: CardSettings = {
      ...DEFAULT_CARD_SETTINGS,
      showAssignments: true,
      showPastDue: true,
      assignmentCount: 3,
    };
    const model: TodoModel = {
      missing: [
        makeTodoItem({
          key: 'assignment:1',
          id: '1',
          courseId: card!.courseId,
          title: '<b>Lab & 1</b>',
          dueAt: new Date(2026, 11, 2, 23, 59).toISOString(),
          url: 'https://canvas.example.edu/courses/101/assignments/1',
          section: 'missing',
        }),
      ],
      upcoming: [
        makeTodoItem({
          key: 'assignment:2',
          id: '2',
          courseId: card!.courseId,
          title: 'Quiz 2',
          dueAt: new Date(2026, 11, 3, 23, 59).toISOString(),
          url: 'https://canvas.example.edu/courses/101/assignments/2',
          section: 'upcoming',
        }),
      ],
    };

    mountCardExtras(card!, undefined, model, cs, NOW);

    const shadow = card!.el.querySelector('oc-card-extras')!.shadowRoot!;
    const links = shadow.querySelectorAll<HTMLAnchorElement>('a.assignment-link');
    expect(links).toHaveLength(2);
    expect(links[0]!.href).toBe('https://canvas.example.edu/courses/101/assignments/1');
    expect(links[0]!.rel).toBe('noopener');
    expect(links[0]!.hasAttribute('target')).toBe(false);
    expect(links[0]!.querySelector('b')).toBeNull();
    expect(links[0]!.textContent).toContain('<b>Lab & 1</b>');
    expect(links[0]!.textContent).toContain('missing · Dec 2');
    expect(links[0]!.querySelector('.overdue')).not.toBeNull();

    expect(links[1]!.textContent).toContain('Quiz 2');
    expect(links[1]!.textContent).toContain('due today 11:59 PM');
    expect(links[1]!.querySelector('.overdue')).toBeNull();
  });

  test('renders due and missing count line when showCounts is true and omits counts while model is null', () => {
    const [card] = findCards(document);
    const cs: CardSettings = { ...DEFAULT_CARD_SETTINGS, showCounts: true };

    // Not ready yet: must not flash "Nothing due"
    mountCardExtras(card!, undefined, null, cs, NOW);
    const shadow = card!.el.querySelector('oc-card-extras')!.shadowRoot!;
    expect(shadow.querySelector('.counts')).toBeNull();

    // Ready with 0 items: shows "Nothing due"
    mountCardExtras(card!, undefined, EMPTY_MODEL, cs, NOW);
    expect(shadow.querySelector('.counts')?.textContent).toBe('Nothing due');

    // Ready with 2 upcoming and 1 missing
    const model: TodoModel = {
      missing: [makeTodoItem({ key: 'assignment:m1', courseId: card!.courseId, section: 'missing' })],
      upcoming: [
        makeTodoItem({ key: 'assignment:u1', courseId: card!.courseId, section: 'upcoming' }),
        makeTodoItem({ key: 'assignment:u2', courseId: card!.courseId, section: 'upcoming' }),
      ],
    };
    mountCardExtras(card!, undefined, model, cs, NOW);
    const countsEl = shadow.querySelector('.counts')!;
    expect(countsEl.textContent).toContain('2 upcoming');
    expect(countsEl.textContent).toContain('1 missing');
    expect(countsEl.querySelector('.counts-missing')?.textContent).toBe('1 missing');
  });

  test('removes existing host when showGrades, showAssignments, and showCounts are all off', () => {
    const [card] = findCards(document);
    mountCardExtras(
      card!,
      { courseId: card!.courseId, score: 90, grade: null },
      EMPTY_MODEL,
      { ...DEFAULT_CARD_SETTINGS, showGrades: true },
      NOW,
    );
    expect(card!.el.querySelector('oc-card-extras')).not.toBeNull();

    mountCardExtras(
      card!,
      { courseId: card!.courseId, score: 90, grade: null },
      EMPTY_MODEL,
      { ...DEFAULT_CARD_SETTINGS, showGrades: false, showAssignments: false, showCounts: false },
      NOW,
    );
    expect(card!.el.querySelector('oc-card-extras')).toBeNull();
    expect(card!.el.classList.contains('oc-card-extras-host')).toBe(false);
  });

  test('skips rebuild when content is unchanged, preserving link focus', () => {
    const [card] = findCards(document);
    const cs: CardSettings = {
      ...DEFAULT_CARD_SETTINGS,
      showGrades: true,
      showAssignments: true,
    };
    const score: CourseScore = { courseId: card!.courseId, score: 91, grade: 'A-' };
    const model: TodoModel = {
      missing: [],
      upcoming: [
        makeTodoItem({
          key: 'assignment:5',
          id: '5',
          courseId: card!.courseId,
          title: 'Problem Set 1',
          dueAt: new Date(2026, 11, 4, 17, 0).toISOString(),
          url: 'https://canvas.example.edu/courses/101/assignments/5',
        }),
      ],
    };

    mountCardExtras(card!, score, model, cs, NOW);
    const shadow = card!.el.querySelector('oc-card-extras')!.shadowRoot!;
    const link = shadow.querySelector<HTMLAnchorElement>('a.assignment-link')!;
    link.focus();
    expect(shadow.activeElement).toBe(link);

    mountCardExtras(card!, score, model, cs, NOW);

    const linkAfter = shadow.querySelector<HTMLAnchorElement>('a.assignment-link')!;
    expect(linkAfter).toBe(link);
    expect(shadow.activeElement).toBe(link);
  });
});

describe('startCards extras integration', () => {
  function mockTodoEndpoints(plannerItems: UpcomingItem[], missingItems: UpcomingItem[] = []) {
    const coursesSpy = vi.spyOn(endpoints, 'getActiveCourses').mockResolvedValue({
      items: [
        { courseId: '101', name: 'Intro CS', courseCode: 'CS 101' },
        { courseId: '102', name: 'Calc II', courseCode: 'MATH 202' },
      ],
      complete: true,
    });
    const plannerSpy = vi.spyOn(endpoints, 'getCalendarPlannerItems').mockResolvedValue({
      items: plannerItems,
      complete: true,
    });
    const missingSpy = vi.spyOn(endpoints, 'getMissingSubmissions').mockResolvedValue({
      items: missingItems,
      complete: true,
    });
    return { coursesSpy, plannerSpy, missingSpy };
  }

  test('does not fetch when showGrades, showAssignments, and showCounts are all off', async () => {
    const scoresSpy = vi.spyOn(endpoints, 'getCourseScores').mockResolvedValue(new Map());
    const { plannerSpy } = mockTodoEndpoints([]);

    await fakeBrowser.storage.sync.set({
      cardSettings: {
        ...DEFAULT_CARD_SETTINGS,
        showGrades: false,
        showAssignments: false,
        showCounts: false,
      },
    });

    track(startCards(document));
    await flushFrame();

    expect(scoresSpy).not.toHaveBeenCalled();
    expect(plannerSpy).not.toHaveBeenCalled();
    expect(document.querySelectorAll('oc-card-extras')).toHaveLength(0);
  });

  test('fetches once via shared todo-store and updates card counts immediately when an item is checked off', async () => {
    const scores = new Map<string, CourseScore>([
      ['101', { courseId: '101', score: 92.5, grade: 'A-' }],
    ]);
    const pastDue = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
    const futureDue = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();

    const scoresSpy = vi.spyOn(endpoints, 'getCourseScores').mockResolvedValue(scores);
    const { plannerSpy } = mockTodoEndpoints([
      makeUpcomingItem({
        id: '10',
        assignmentId: '10',
        courseId: '101',
        title: 'Homework 1',
        dueAt: futureDue,
        url: 'https://canvas.example.edu/courses/101/assignments/10',
      }),
      makeUpcomingItem({
        id: '11',
        assignmentId: '11',
        courseId: '101',
        title: 'Late Lab',
        dueAt: pastDue,
        missing: true,
        url: 'https://canvas.example.edu/courses/101/assignments/11',
      }),
    ]);
    vi.spyOn(write, 'setPlannerComplete').mockResolvedValue({ overrideId: '77' });
    vi.spyOn(cache, 'invalidateCached').mockResolvedValue();

    await fakeBrowser.storage.sync.set({
      cardSettings: {
        ...DEFAULT_CARD_SETTINGS,
        showGrades: true,
        showCounts: true,
        showAssignments: true,
        showPastDue: true,
      },
    });

    track(startCards(document));
    await flushFrame();

    expect(scoresSpy).toHaveBeenCalledTimes(1);
    expect(plannerSpy).toHaveBeenCalledTimes(1);

    const [c0] = findCards(document);
    const getText = () => c0!.el.querySelector('oc-card-extras')!.shadowRoot!.textContent ?? '';
    expect(getText()).toContain('92.5%');
    expect(getText()).toContain('1 upcoming');
    expect(getText()).toContain('1 missing');
    expect(getText()).toContain('Late Lab');
    expect(getText()).toContain('Homework 1');

    // Checking off the missing item in the shared store immediately updates the card count and list
    await getTodoStore().toggle('assignment:11', true);
    await flushFrame();

    expect(getText()).toContain('1 upcoming');
    expect(getText()).not.toContain('1 missing');
    expect(getText()).not.toContain('Late Lab');
  });

  test('still renders grades if todo-store fails to load', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(endpoints, 'getCourseScores').mockResolvedValue(
      new Map([['101', { courseId: '101', score: 95, grade: 'A' }]]),
    );
    vi.spyOn(endpoints, 'getActiveCourses').mockRejectedValue(new Error('network error'));
    vi.spyOn(endpoints, 'getCalendarPlannerItems').mockResolvedValue({ items: [], complete: true });

    await fakeBrowser.storage.sync.set({
      cardSettings: {
        ...DEFAULT_CARD_SETTINGS,
        showGrades: true,
        showCounts: true,
        showAssignments: true,
      },
    });

    track(startCards(document));
    await flushFrame();

    const [c0] = findCards(document);
    const shadow = c0!.el.querySelector('oc-card-extras')!.shadowRoot!;
    expect(shadow.querySelector('.grade')!.textContent).toBe('95%');
    expect(shadow.querySelector('.counts')).toBeNull();
    expect(shadow.querySelector('.assignments')).toBeNull();
  });

  test('applies custom card font and size properties and manages #oc-cards-font link lifecycle', async () => {
    vi.spyOn(endpoints, 'getCourseScores').mockResolvedValue(
      new Map([['101', { courseId: '101', score: 91, grade: 'A-' }]]),
    );
    vi.spyOn(endpoints, 'getActiveCourses').mockResolvedValue({ items: [], complete: true });
    vi.spyOn(endpoints, 'getCalendarPlannerItems').mockResolvedValue({ items: [], complete: true });
    vi.spyOn(endpoints, 'getMissingSubmissions').mockResolvedValue({ items: [], complete: true });

    await fakeBrowser.storage.sync.set({
      cardSettings: {
        ...DEFAULT_CARD_SETTINGS,
        showGrades: true,
        showCounts: false,
        showAssignments: false,
        font: 'Inter',
        fontSize: 15,
      },
    });

    const stop = track(startCards(document));
    await flushFrame();

    const [c0] = findCards(document);
    const host = c0!.el.querySelector<HTMLElement>('oc-card-extras')!;
    expect(host.style.getPropertyValue('--oc-card-extras-font')).toBe('"Inter", sans-serif');
    expect(host.style.getPropertyValue('--oc-card-extras-font-size')).toBe('15px');
    expect(document.getElementById(CARDS_FONT_LINK_ID)?.getAttribute('href')).toBe(
      fontHref('Inter'),
    );

    // Switching to offline system font removes the Google Fonts link
    await fakeBrowser.storage.sync.set({
      cardSettings: {
        ...DEFAULT_CARD_SETTINGS,
        showGrades: true,
        font: 'system-mono',
        fontSize: 14,
      },
    });
    await flushFrame();

    expect(host.style.getPropertyValue('--oc-card-extras-font')).toContain('monospace');
    expect(host.style.getPropertyValue('--oc-card-extras-font-size')).toBe('14px');
    expect(document.getElementById(CARDS_FONT_LINK_ID)).toBeNull();

    stop();
  });
});
