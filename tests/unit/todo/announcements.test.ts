import { describe, expect, test } from 'vitest';
import type { CourseAnnouncement } from '../../../src/lib/canvas/types';
import { buildAnnouncementsList } from '../../../src/lib/todo/announcements';

const ORIGIN = 'https://school.instructure.com';

function makeAnnouncement(overrides: Partial<CourseAnnouncement> = {}): CourseAnnouncement {
  return {
    id: '1',
    courseId: '101',
    title: 'Welcome',
    postedAt: '2026-12-05T15:00:00Z',
    url: `${ORIGIN}/courses/101/discussion_topics/1`,
    snippet: 'Hello class',
    unread: false,
    authorName: 'Prof',
    ...overrides,
  };
}

describe('buildAnnouncementsList', () => {
  const now = new Date('2026-12-06T12:00:00-06:00');

  test('filters disabled courses, deduplicates, enforces window, and sorts newest-first', () => {
    const list = buildAnnouncementsList({
      announcements: [
        makeAnnouncement({ id: 'old', postedAt: '2026-11-10T12:00:00Z', title: 'Too old' }),
        makeAnnouncement({ id: 'a1', courseId: '101', postedAt: '2026-12-03T10:00:00Z', title: 'Older' }),
        makeAnnouncement({ id: 'a2', courseId: '102', postedAt: '2026-12-05T18:00:00Z', title: 'Disabled course' }),
        makeAnnouncement({ id: 'a3', courseId: '101', postedAt: '2026-12-06T08:00:00Z', title: 'Newest' }),
        makeAnnouncement({ id: 'a3', courseId: '101', postedAt: '2026-12-06T08:00:00Z', title: 'Duplicate' }),
      ],
      origin: ORIGIN,
      disabledCourseKeys: [`${ORIGIN}|102`],
      announcementsDays: 14,
      now,
    });

    expect(list.map((a) => a.id)).toEqual(['a3', 'a1']);

    // Day window keeps only announcements posted today (Dec 6)
    const dayList = buildAnnouncementsList({
      announcements: [
        makeAnnouncement({ id: 'a1', courseId: '101', postedAt: '2026-12-03T10:00:00Z', title: 'Older' }),
        makeAnnouncement({ id: 'a3', courseId: '101', postedAt: '2026-12-06T14:00:00Z', title: 'Today' }),
      ],
      origin: ORIGIN,
      disabledCourseKeys: [],
      progressTimeframe: 'day',
      now,
    });
    expect(dayList.map((a) => a.id)).toEqual(['a3']);
  });
});
