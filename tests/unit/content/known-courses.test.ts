import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  knownCoursesKey,
  mergeKnownCoursesFromActive,
  recordKnownCourses,
  resetKnownCoursesState,
} from '../../../src/content/cards/known-courses';
import { startCards } from '../../../src/content/cards/start-cards';
import * as endpoints from '../../../src/lib/canvas/endpoints';
import type { DashboardCard } from '../../../src/lib/canvas/types';

const FIXTURE_PATH = resolve(process.cwd(), 'tests/fixtures/dom/dashboard-cards.html');
const FIXTURE_HTML = readFileSync(FIXTURE_PATH, 'utf8');
const ORIGIN = 'https://school.instructure.com';

interface HappyDomWindow {
  happyDOM?: {
    setURL: (url: string) => void;
    settings: {
      handleDisabledFileLoadingAsSuccess: boolean;
    };
  };
}

let prevHandleDisabledFileLoading: boolean | undefined;
let stops: Array<() => void> = [];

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

function makeCard(courseId: string, shortName: string): DashboardCard {
  return {
    courseId,
    shortName,
    courseCode: shortName,
    href: `/courses/${courseId}`,
    image: null,
  };
}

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

beforeEach(() => {
  fakeBrowser.reset();
  resetKnownCoursesState();
  document.body.innerHTML = FIXTURE_HTML;
  stops = [];
  vi.restoreAllMocks();
});

afterEach(() => {
  for (const stop of stops) stop();
  stops = [];
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('recordKnownCourses', () => {
  test('writes knownCourses:<origin> with id and name from getDashboardCards', async () => {
    vi.spyOn(endpoints, 'getDashboardCards').mockResolvedValue([
      makeCard('101', 'Biology 101'),
      makeCard('102', 'Calculus II'),
    ]);

    await recordKnownCourses(ORIGIN);

    const stored = await browser.storage.local.get(knownCoursesKey(ORIGIN));
    expect(stored[knownCoursesKey(ORIGIN)]).toEqual([
      { id: '101', name: 'Biology 101' },
      { id: '102', name: 'Calculus II' },
    ]);
  });

  test('does not write again when the course list is unchanged on the same page load', async () => {
    vi.spyOn(endpoints, 'getDashboardCards').mockResolvedValue([makeCard('101', 'Biology 101')]);
    const setSpy = vi.spyOn(browser.storage.local, 'set');

    await recordKnownCourses(ORIGIN);
    await recordKnownCourses(ORIGIN);

    expect(setSpy).toHaveBeenCalledTimes(1);
  });

  test('writes again when the course list changes', async () => {
    const getCards = vi
      .spyOn(endpoints, 'getDashboardCards')
      .mockResolvedValueOnce([makeCard('101', 'Biology 101')])
      .mockResolvedValueOnce([makeCard('101', 'Biology 101'), makeCard('102', 'Calculus II')]);
    const setSpy = vi.spyOn(browser.storage.local, 'set');

    await recordKnownCourses(ORIGIN);
    await recordKnownCourses(ORIGIN);

    expect(getCards).toHaveBeenCalledTimes(2);
    expect(setSpy).toHaveBeenCalledTimes(2);
    const stored = await browser.storage.local.get(knownCoursesKey(ORIGIN));
    expect(stored[knownCoursesKey(ORIGIN)]).toEqual([
      { id: '101', name: 'Biology 101' },
      { id: '102', name: 'Calculus II' },
    ]);
  });

  test('writes nothing when getDashboardCards fails', async () => {
    vi.spyOn(endpoints, 'getDashboardCards').mockRejectedValue(new Error('network down'));
    const setSpy = vi.spyOn(browser.storage.local, 'set');

    await recordKnownCourses(ORIGIN);

    expect(setSpy).not.toHaveBeenCalled();
    const stored = await browser.storage.local.get(null);
    expect(stored).toEqual({});
  });

  test('skips invalid/null origins without fetching', async () => {
    const getCards = vi.spyOn(endpoints, 'getDashboardCards');

    await recordKnownCourses('null');
    await recordKnownCourses('');

    expect(getCards).not.toHaveBeenCalled();
  });
});

describe('mergeKnownCoursesFromActive', () => {
  test('merges missing active courses without overwriting card shortNames', async () => {
    await browser.storage.local.set({
      [knownCoursesKey(ORIGIN)]: [{ id: '101', name: 'Bio Short' }],
    });

    await mergeKnownCoursesFromActive(ORIGIN, [
      { courseId: '101', name: 'Biology 101 Full Name', courseCode: 'BIO 101' },
      { courseId: '102', name: 'Calculus II', courseCode: 'MATH 202' },
    ]);

    const stored = await browser.storage.local.get(knownCoursesKey(ORIGIN));
    expect(stored[knownCoursesKey(ORIGIN)]).toEqual([
      { id: '101', name: 'Bio Short' },
      { id: '102', name: 'Calculus II' },
    ]);
  });
});

describe('startCards knownCourses integration', () => {
  test('records knownCourses once on first successful card application', async () => {
    (window as unknown as HappyDomWindow).happyDOM?.setURL(`${ORIGIN}/`);
    const getCards = vi
      .spyOn(endpoints, 'getDashboardCards')
      .mockResolvedValue([makeCard('101', 'Intro CS'), makeCard('102', 'Linear Algebra')]);

    track(startCards(document));
    await flushFrame();

    // Trigger a DOM mutation to cause a re-application
    const extra = document.createElement('div');
    document.body.appendChild(extra);
    await flushFrame();

    expect(getCards).toHaveBeenCalledTimes(1);
    const stored = await browser.storage.local.get(knownCoursesKey(ORIGIN));
    expect(stored[knownCoursesKey(ORIGIN)]).toEqual([
      { id: '101', name: 'Intro CS' },
      { id: '102', name: 'Linear Algebra' },
    ]);
  });
});
