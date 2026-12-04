export interface CardRef {
  courseId: string;
  el: HTMLElement;
  index: number;
}

const CARD_SELECTOR = '.ic-DashboardCard';
const PRIMARY_LINK_SELECTOR = 'a.ic-DashboardCard__link[href]';
const FALLBACK_LINK_SELECTOR = 'a[href*="/courses/"]';
const COURSE_ID_RE = /\/courses\/([^/?#]+)/;
const CONTAINER_SELECTOR =
  '.ic-DashboardCard__box, .ic-DashboardCard__box__container, #DashboardCard_Container';

function extractCourseId(card: HTMLElement): string | null {
  const link =
    card.querySelector<HTMLAnchorElement>(PRIMARY_LINK_SELECTOR) ??
    card.querySelector<HTMLAnchorElement>(FALLBACK_LINK_SELECTOR);
  const href = link?.getAttribute('href');
  if (!href) return null;
  const match = COURSE_ID_RE.exec(href);
  return match?.[1] ?? null;
}

export function findCards(root: ParentNode): CardRef[] {
  const cards: CardRef[] = [];
  for (const el of root.querySelectorAll<HTMLElement>(CARD_SELECTOR)) {
    const courseId = extractCourseId(el);
    if (!courseId) continue;
    cards.push({ courseId, el, index: cards.length });
  }
  return cards;
}

export function findDashboardContainer(root: ParentNode): HTMLElement | null {
  return root.querySelector<HTMLElement>(CONTAINER_SELECTOR);
}
