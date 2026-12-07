import { beforeEach, describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  startCalendarSync: vi.fn(() => () => {}),
  startThemeRuntime: vi.fn(async () => {}),
  startRichContent: vi.fn(),
  startCards: vi.fn(),
  startTodo: vi.fn(),
  startGradeCalculator: vi.fn(),
  pruneCache: vi.fn(async () => {}),
}));
vi.mock('../../../src/content/calendar-sync', () => ({ startCalendarSync: mocks.startCalendarSync }));
vi.mock('../../../src/content/theme-runtime', () => ({ startThemeRuntime: mocks.startThemeRuntime }));
vi.mock('../../../src/content/rich-content', () => ({ startRichContent: mocks.startRichContent }));
vi.mock('../../../src/content/cards/start-cards', () => ({ startCards: mocks.startCards }));
vi.mock('../../../src/content/todo/start-todo', () => ({ startTodo: mocks.startTodo }));
vi.mock('../../../src/content/grades/start-grades', () => ({
  startGradeCalculator: mocks.startGradeCalculator,
}));
vi.mock('../../../src/lib/canvas/cache', () => ({ pruneCache: mocks.pruneCache }));

import canvasContent from '../../../src/entrypoints/canvas.content/index';

const ORIGIN = 'https://school.instructure.com';

function setUrl(path: string): void {
  (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(`${ORIGIN}${path}`);
}

function runMain(): void {
  (canvasContent.main as (ctx: unknown) => void)({});
}

describe('canvas content script entry', () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockClear();
    document.body.innerHTML = '';
  });

  test('registers the calendar snapshot listener at start, before the page has loaded or looks like Canvas', () => {
    setUrl('/courses/1');
    const readyState = vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading');
    try {
      runMain();
    } finally {
      readyState.mockRestore();
    }
    expect(mocks.startThemeRuntime).toHaveBeenCalledTimes(1);
    expect(mocks.startCalendarSync).toHaveBeenCalledTimes(1);
    expect(mocks.startCalendarSync).toHaveBeenCalledWith(document, window);
  });

  test('never starts on quiz-taking pages', () => {
    setUrl('/courses/1/quizzes/5/take');
    runMain();
    expect(mocks.startCalendarSync).not.toHaveBeenCalled();
    expect(mocks.startThemeRuntime).not.toHaveBeenCalled();
    expect(mocks.startTodo).not.toHaveBeenCalled();
    expect(mocks.startGradeCalculator).not.toHaveBeenCalled();
  });

  test('starts startTodo on dashboard pages and startGradeCalculator only on course grades pages', () => {
    document.body.innerHTML = '<div id="application" class="ic-app"><div id="wrapper"></div></div>';

    setUrl('/');
    runMain();
    expect(mocks.startCards).toHaveBeenCalledWith(document);
    expect(mocks.startTodo).toHaveBeenCalledWith(document);
    expect(mocks.startGradeCalculator).not.toHaveBeenCalled();

    mocks.startCards.mockClear();
    mocks.startTodo.mockClear();

    setUrl('/courses/1');
    runMain();
    expect(mocks.startCards).not.toHaveBeenCalled();
    expect(mocks.startTodo).not.toHaveBeenCalled();
    expect(mocks.startGradeCalculator).not.toHaveBeenCalled();

    setUrl('/courses/1/grades');
    runMain();
    expect(mocks.startCards).not.toHaveBeenCalled();
    expect(mocks.startTodo).not.toHaveBeenCalled();
    expect(mocks.startGradeCalculator).toHaveBeenCalledWith(
      document,
      new URL(`${ORIGIN}/courses/1/grades`),
    );
  });
});
