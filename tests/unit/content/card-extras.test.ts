import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { findCards } from '../../../src/content/cards/card-dom';
import { mountCardExtras } from '../../../src/content/cards/card-extras';
import { startCards } from '../../../src/content/cards/start-cards';
import * as endpoints from '../../../src/lib/canvas/endpoints';
import type { CourseScore, UpcomingItem } from '../../../src/lib/canvas/types';
import { DEFAULT_CARD_SETTINGS, type CardSettings } from '../../../src/lib/storage/settings';
import { makeUpcomingItem } from '../helpers/upcoming-item';

const FIXTURE_PATH = resolve(process.cwd(), 'tests/fixtures/dom/dashboard-cards.html');
const FIXTURE_HTML = readFileSync(FIXTURE_PATH, 'utf8');
const NOW = new Date(2026, 11, 3, 10, 0); // Thu Dec 3 2026 10:00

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
  document.documentElement.className = '';
  document.body.innerHTML = FIXTURE_HTML;
  stops = [];
  vi.restoreAllMocks();
});

afterEach(() => {
  for (const stop of stops) stop();
  stops = [];
  document.documentElement.className = '';
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('mountCardExtras', () => {
  test('mount twice → one host, updated content', () => {
    const [card] = findCards(document);
    const cs: CardSettings = { ...DEFAULT_CARD_SETTINGS, showGrades: true };

    mountCardExtras(card!, { courseId: card!.courseId, score: 80, grade: null }, [], cs, NOW);
    mountCardExtras(card!, { courseId: card!.courseId, score: 81, grade: null }, [], cs, NOW);

    expect(card!.el.querySelectorAll('oc-card-extras')).toHaveLength(1);
    expect(card!.el.querySelector('oc-card-extras')!.shadowRoot!.textContent).toContain('81%');
    expect(card!.el.querySelector('oc-card-extras')!.shadowRoot!.textContent).not.toContain('80%');
  });

  test('no badge when score hidden', () => {
    const [card] = findCards(document);
    const cs: CardSettings = { ...DEFAULT_CARD_SETTINGS, showGrades: true };

    mountCardExtras(card!, { courseId: card!.courseId, score: null, grade: null }, [], cs, NOW);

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

    mountCardExtras(card!, { courseId: card!.courseId, score: 93.5, grade: 'A' }, [], cs, NOW);

    const badge = card!.el.querySelector('oc-card-extras')!.shadowRoot!.querySelector('.grade')!;
    expect(badge.textContent).toBe('93.5%');
    expect(badge.classList.contains('hover-only')).toBe(true);
    expect(badge.getAttribute('aria-label')).toContain('93.5%');
    expect(card!.el.classList.contains('oc-card-extras-host')).toBe(true);
  });

  test('renders upcoming assignments safely with textContent and noopener links', () => {
    const [card] = findCards(document);
    const cs: CardSettings = {
      ...DEFAULT_CARD_SETTINGS,
      showAssignments: true,
      showPastDue: true,
      assignmentCount: 3,
    };
    const items: UpcomingItem[] = [
      makeUpcomingItem({
        id: '1',
        courseId: card!.courseId,
        title: '<b>Lab & 1</b>',
        dueAt: new Date(2026, 11, 2, 23, 59).toISOString(),
        url: 'https://canvas.example.edu/courses/101/assignments/1',
        done: false,
        missing: true,
      }),
      makeUpcomingItem({
        id: '2',
        courseId: card!.courseId,
        title: 'Quiz 2',
        dueAt: new Date(2026, 11, 3, 23, 59).toISOString(),
        url: 'https://canvas.example.edu/courses/101/assignments/2',
        done: false,
        missing: false,
      }),
    ];

    mountCardExtras(card!, undefined, items, cs, NOW);

    const shadow = card!.el.querySelector('oc-card-extras')!.shadowRoot!;
    const links = shadow.querySelectorAll<HTMLAnchorElement>('a.assignment-link');
    expect(links).toHaveLength(2);
    expect(links[0]!.href).toBe('https://canvas.example.edu/courses/101/assignments/1');
    expect(links[0]!.rel).toBe('noopener');
    expect(links[0]!.hasAttribute('target')).toBe(false);
    expect(links[0]!.querySelector('b')).toBeNull();
    expect(links[0]!.textContent).toContain('<b>Lab & 1</b>');
    expect(links[0]!.textContent).toContain('overdue · Dec 2');
    expect(links[0]!.querySelector('.overdue')).not.toBeNull();

    expect(links[1]!.textContent).toContain('Quiz 2');
    expect(links[1]!.textContent).toContain('due today 11:59 PM');
    expect(links[1]!.querySelector('.overdue')).toBeNull();
  });

  test('removes existing host when both showGrades and showAssignments are off', () => {
    const [card] = findCards(document);
    mountCardExtras(
      card!,
      { courseId: card!.courseId, score: 90, grade: null },
      [],
      { ...DEFAULT_CARD_SETTINGS, showGrades: true },
      NOW,
    );
    expect(card!.el.querySelector('oc-card-extras')).not.toBeNull();

    mountCardExtras(
      card!,
      { courseId: card!.courseId, score: 90, grade: null },
      [],
      { ...DEFAULT_CARD_SETTINGS, showGrades: false, showAssignments: false },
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
    const items: UpcomingItem[] = [
      makeUpcomingItem({
        id: '5',
        courseId: card!.courseId,
        title: 'Problem Set 1',
        dueAt: new Date(2026, 11, 4, 17, 0).toISOString(),
        url: 'https://canvas.example.edu/courses/101/assignments/5',
        done: false,
        missing: false,
      }),
    ];

    mountCardExtras(card!, score, items, cs, NOW);
    const shadow = card!.el.querySelector('oc-card-extras')!.shadowRoot!;
    const link = shadow.querySelector<HTMLAnchorElement>('a.assignment-link')!;
    link.focus();
    expect(shadow.activeElement).toBe(link);

    mountCardExtras(card!, score, items, cs, NOW);

    const linkAfter = shadow.querySelector<HTMLAnchorElement>('a.assignment-link')!;
    expect(linkAfter).toBe(link);
    expect(shadow.activeElement).toBe(link);
  });
});

describe('startCards extras integration', () => {
  test('does not fetch when both showGrades and showAssignments are off', async () => {
    const scoresSpy = vi.spyOn(endpoints, 'getCourseScores').mockResolvedValue(new Map());
    const itemsSpy = vi.spyOn(endpoints, 'getUpcomingItems').mockResolvedValue([]);

    await fakeBrowser.storage.sync.set({
      cardSettings: {
        ...DEFAULT_CARD_SETTINGS,
        showGrades: false,
        showAssignments: false,
      },
    });

    track(startCards(document));
    await flushFrame();

    expect(scoresSpy).not.toHaveBeenCalled();
    expect(itemsSpy).not.toHaveBeenCalled();
    expect(document.querySelectorAll('oc-card-extras')).toHaveLength(0);
  });

  test('fetches once per page load and renders grades and assignments', async () => {
    const scores = new Map<string, CourseScore>([
      ['101', { courseId: '101', score: 92.5, grade: 'A-' }],
    ]);
    const futureDue = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const items: UpcomingItem[] = [
      makeUpcomingItem({
        id: '10',
        courseId: '101',
        title: 'Homework 1',
        dueAt: futureDue,
        url: 'https://canvas.example.edu/courses/101/assignments/10',
        done: false,
        missing: false,
      }),
    ];

    const scoresSpy = vi.spyOn(endpoints, 'getCourseScores').mockResolvedValue(scores);
    const itemsSpy = vi.spyOn(endpoints, 'getUpcomingItems').mockResolvedValue(items);

    await fakeBrowser.storage.sync.set({
      cardSettings: {
        ...DEFAULT_CARD_SETTINGS,
        showGrades: true,
        showAssignments: true,
        showPastDue: false,
      },
    });

    track(startCards(document));
    await flushFrame();

    expect(scoresSpy).toHaveBeenCalledTimes(1);
    expect(itemsSpy).toHaveBeenCalledTimes(1);

    const fromArg = itemsSpy.mock.calls[0]![0]!;
    expect(fromArg.getHours()).toBe(0);
    expect(fromArg.getMinutes()).toBe(0);
    expect(fromArg.getSeconds()).toBe(0);
    expect(fromArg.getMilliseconds()).toBe(0);

    const [c0] = findCards(document);
    const shadow = c0!.el.querySelector('oc-card-extras')!.shadowRoot!;
    expect(shadow.textContent).toContain('92.5%');
    expect(shadow.textContent).toContain('Homework 1');

    // Trigger a DOM mutation — should not refetch
    const dummy = document.createElement('div');
    document.body.appendChild(dummy);
    await flushFrame();

    expect(scoresSpy).toHaveBeenCalledTimes(1);
    expect(itemsSpy).toHaveBeenCalledTimes(1);
  });

  test('fetches items once with (today - 14 days) even as showPastDue toggles on/off/on', async () => {
    const pastDue = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
    const futureDue = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
    const itemsSpy = vi.spyOn(endpoints, 'getUpcomingItems').mockResolvedValue([
      makeUpcomingItem({
        id: '1',
        courseId: '101',
        title: 'Late Lab',
        dueAt: pastDue,
        url: 'https://canvas.example.edu/courses/101/assignments/1',
        done: false,
        missing: true,
      }),
      makeUpcomingItem({
        id: '2',
        courseId: '101',
        title: 'Upcoming Quiz',
        dueAt: futureDue,
        url: 'https://canvas.example.edu/courses/101/assignments/2',
        done: false,
        missing: false,
      }),
    ]);
    vi.spyOn(endpoints, 'getCourseScores').mockResolvedValue(new Map());

    const today = new Date();
    const expectedFrom = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 14);

    await fakeBrowser.storage.sync.set({
      cardSettings: {
        ...DEFAULT_CARD_SETTINGS,
        showAssignments: true,
        showPastDue: false,
      },
    });

    track(startCards(document));
    await flushFrame();

    expect(itemsSpy).toHaveBeenCalledTimes(1);
    expect(itemsSpy.mock.calls[0]![0]!.getTime()).toBe(expectedFrom.getTime());

    const [c0] = findCards(document);
    const getText = () => c0!.el.querySelector('oc-card-extras')!.shadowRoot!.textContent ?? '';
    expect(getText()).toContain('Upcoming Quiz');
    expect(getText()).not.toContain('Late Lab');

    // Turn showPastDue on
    await fakeBrowser.storage.sync.set({
      cardSettings: {
        ...DEFAULT_CARD_SETTINGS,
        showAssignments: true,
        showPastDue: true,
      },
    });
    await flushFrame();

    expect(itemsSpy).toHaveBeenCalledTimes(1);
    expect(getText()).toContain('Late Lab');
    expect(getText()).toContain('Upcoming Quiz');

    // Turn showPastDue off
    await fakeBrowser.storage.sync.set({
      cardSettings: {
        ...DEFAULT_CARD_SETTINGS,
        showAssignments: true,
        showPastDue: false,
      },
    });
    await flushFrame();

    expect(itemsSpy).toHaveBeenCalledTimes(1);
    expect(getText()).not.toContain('Late Lab');
    expect(getText()).toContain('Upcoming Quiz');

    // Turn showPastDue on again
    await fakeBrowser.storage.sync.set({
      cardSettings: {
        ...DEFAULT_CARD_SETTINGS,
        showAssignments: true,
        showPastDue: true,
      },
    });
    await flushFrame();

    expect(itemsSpy).toHaveBeenCalledTimes(1);
    expect(getText()).toContain('Late Lab');
  });

  test('fetches when a setting turns on later and removes hosts when both turn off', async () => {
    const scoresSpy = vi
      .spyOn(endpoints, 'getCourseScores')
      .mockResolvedValue(new Map([['101', { courseId: '101', score: 88, grade: 'B+' }]]));
    const itemsSpy = vi.spyOn(endpoints, 'getUpcomingItems').mockResolvedValue([]);

    await fakeBrowser.storage.sync.set({
      cardSettings: {
        ...DEFAULT_CARD_SETTINGS,
        showGrades: false,
        showAssignments: false,
      },
    });

    track(startCards(document));
    await flushFrame();
    expect(scoresSpy).not.toHaveBeenCalled();

    await fakeBrowser.storage.sync.set({
      cardSettings: {
        ...DEFAULT_CARD_SETTINGS,
        showGrades: true,
        showAssignments: false,
      },
    });
    await flushFrame();

    expect(scoresSpy).toHaveBeenCalledTimes(1);
    expect(itemsSpy).not.toHaveBeenCalled();
    const [c0] = findCards(document);
    expect(c0!.el.querySelector('oc-card-extras')!.shadowRoot!.textContent).toContain('88%');

    await fakeBrowser.storage.sync.set({
      cardSettings: {
        ...DEFAULT_CARD_SETTINGS,
        showGrades: false,
        showAssignments: false,
      },
    });
    await flushFrame();

    expect(document.querySelectorAll('oc-card-extras')).toHaveLength(0);
  });

  test('still renders assignments if getCourseScores fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(endpoints, 'getCourseScores').mockRejectedValue(new Error('network error'));
    const futureDue = new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString();
    vi.spyOn(endpoints, 'getUpcomingItems').mockResolvedValue([
      makeUpcomingItem({
        id: '20',
        courseId: '101',
        title: 'Essay Draft',
        dueAt: futureDue,
        url: 'https://canvas.example.edu/courses/101/assignments/20',
        done: false,
        missing: false,
      }),
    ]);

    await fakeBrowser.storage.sync.set({
      cardSettings: {
        ...DEFAULT_CARD_SETTINGS,
        showGrades: true,
        showAssignments: true,
      },
    });

    track(startCards(document));
    await flushFrame();

    const [c0] = findCards(document);
    const shadow = c0!.el.querySelector('oc-card-extras')!.shadowRoot!;
    expect(shadow.querySelector('.grade')).toBeNull();
    expect(shadow.textContent).toContain('Essay Draft');
  });

  test('still renders grades if getUpcomingItems fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(endpoints, 'getCourseScores').mockResolvedValue(
      new Map([['101', { courseId: '101', score: 95, grade: 'A' }]]),
    );
    vi.spyOn(endpoints, 'getUpcomingItems').mockRejectedValue(new Error('network error'));

    await fakeBrowser.storage.sync.set({
      cardSettings: {
        ...DEFAULT_CARD_SETTINGS,
        showGrades: true,
        showAssignments: true,
      },
    });

    track(startCards(document));
    await flushFrame();

    const [c0] = findCards(document);
    const shadow = c0!.el.querySelector('oc-card-extras')!.shadowRoot!;
    expect(shadow.querySelector('.grade')!.textContent).toBe('95%');
    expect(shadow.querySelector('.assignments')).toBeNull();
  });

  test('handles synchronous throw from getUpcomingItems without breaking grades', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(endpoints, 'getCourseScores').mockResolvedValue(
      new Map([['101', { courseId: '101', score: 97, grade: 'A+' }]]),
    );
    vi.spyOn(endpoints, 'getUpcomingItems').mockImplementation(() => {
      throw new Error('sync failure');
    });

    await fakeBrowser.storage.sync.set({
      cardSettings: {
        ...DEFAULT_CARD_SETTINGS,
        showGrades: false,
        showAssignments: false,
      },
    });

    expect(() => track(startCards(document))).not.toThrow();
    await flushFrame();

    await fakeBrowser.storage.sync.set({
      cardSettings: {
        ...DEFAULT_CARD_SETTINGS,
        showGrades: true,
        showAssignments: true,
      },
    });
    await flushFrame();

    const [c0] = findCards(document);
    const shadow = c0!.el.querySelector('oc-card-extras')!.shadowRoot!;
    expect(shadow.querySelector('.grade')!.textContent).toBe('97%');
    expect(shadow.querySelector('.assignments')).toBeNull();
  });
});
