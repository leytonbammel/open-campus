import type { CourseScore } from '../../lib/canvas/types';
import type { CardSettings } from '../../lib/storage/settings';
import { t } from '../../lib/strings';
import { resolveWidgetFont } from '../../lib/themes/fonts';
import { countsByCourse, type TodoModel } from '../../lib/todo/model';
import type { CardRef } from './card-dom';
import {
  formatCardCounts,
  formatDue,
  formatMissingDue,
  formatScore,
  pickCardTodoItems,
} from './format';

const HOST_TAG = 'oc-card-extras';
const HOST_CARD_CLASS = 'oc-card-extras-host';
const renderedSignatures = new WeakMap<HTMLElement, string>();

/** Shadow-root styles for card extras (exported for the visual harness). */
export const CARD_EXTRAS_CSS = `
:host {
  display: block;
  color: inherit;
  font-family: var(--oc-card-extras-font, var(--oc-font, inherit));
  font-size: var(--oc-card-extras-font-size, 14px);
  line-height: 1.35;
}
.grade {
  position: absolute;
  top: 8px;
  left: 8px;
  z-index: 2;
  padding: 2px 7px;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.72);
  color: #ffffff;
  font-size: 1em;
  font-weight: 600;
  line-height: 1.4;
  pointer-events: none;
}
.grade.hover-only {
  opacity: var(--oc-grade-hover-opacity, 0);
  transition: opacity 0.15s ease;
}
.counts {
  margin: 0;
  padding: 6px 12px 6px;
  border-top: 1px solid var(--oc-border, rgba(128, 128, 128, 0.25));
  color: var(--oc-text-1, #4f4b44);
  font-size: 0.9167em;
  font-weight: 500;
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  align-items: baseline;
}
.counts-missing {
  color: var(--oc-overdue-color, #c62828);
  font-weight: 600;
}
.assignments {
  list-style: none;
  margin: 0;
  padding: 6px 12px 10px;
  border-top: 1px solid var(--oc-border, rgba(128, 128, 128, 0.25));
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.counts + .assignments {
  border-top: none;
  padding-top: 2px;
}
.assignment-link {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 8px;
  color: inherit;
  text-decoration: none;
}
.assignment-link:hover {
  text-decoration: underline;
}
.assignment-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
  flex: 1;
}
.assignment-due {
  flex-shrink: 0;
  font-size: 0.9167em;
  color: var(--oc-text-1, #4f4b44);
  white-space: nowrap;
}
.assignment-due.overdue {
  /* Dark themes set a lighter same-hue tone on html (base.css); custom properties cross the shadow boundary. */
  color: var(--oc-overdue-color, #c62828);
  font-weight: 600;
}
`;

export function removeCardExtras(card: CardRef): void {
  const existing = card.el.querySelector<HTMLElement>(HOST_TAG);
  if (existing) {
    renderedSignatures.delete(existing);
    existing.remove();
  }
  card.el.classList.remove(HOST_CARD_CLASS);
}

function getOrCreateRoot(card: CardRef): { host: HTMLElement; container: HTMLElement } {
  const doc = card.el.ownerDocument;
  let host = card.el.querySelector<HTMLElement>(HOST_TAG);
  if (!host) {
    host = doc.createElement(HOST_TAG);
    const shadow = host.attachShadow({ mode: 'open' });
    const style = doc.createElement('style');
    style.textContent = CARD_EXTRAS_CSS;
    const container = doc.createElement('div');
    container.className = 'extras';
    shadow.append(style, container);
    card.el.appendChild(host);
  }
  card.el.classList.add(HOST_CARD_CLASS);

  const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
  let container = shadow.querySelector<HTMLElement>('.extras');
  if (!container) {
    container = doc.createElement('div');
    container.className = 'extras';
    shadow.appendChild(container);
  }
  return { host, container };
}

export function mountCardExtras(
  card: CardRef,
  score: CourseScore | undefined,
  todoModel: TodoModel | null,
  cs: CardSettings,
  now: Date,
): void {
  if (!cs.showGrades && !cs.showAssignments && !cs.showCounts) {
    removeCardExtras(card);
    return;
  }

  const scoreText = cs.showGrades ? formatScore(score) : null;
  const hoverOnly = scoreText !== null && cs.gradesOnHover;

  const counts =
    cs.showCounts && todoModel !== null
      ? formatCardCounts(
          countsByCourse(todoModel).get(card.courseId) ?? { upcoming: 0, missing: 0 },
        )
      : null;

  const renderedItems: Array<{ title: string; url: string; dueText: string; overdue: boolean }> = [];
  if (cs.showAssignments && todoModel !== null) {
    const picked = pickCardTodoItems(todoModel, card.courseId, cs);
    for (const item of picked) {
      if (item.section === 'missing') {
        renderedItems.push({
          title: item.title,
          url: item.url,
          dueText: formatMissingDue(item.dueAt),
          overdue: true,
        });
      } else {
        const due = formatDue(item.dueAt, now);
        renderedItems.push({
          title: item.title,
          url: item.url,
          dueText: due.text,
          overdue: due.overdue,
        });
      }
    }
  }

  const { familyCss } = resolveWidgetFont(cs.font);
  const fontSizeCss = `${cs.fontSize}px`;
  const signature = JSON.stringify([scoreText, hoverOnly, counts, renderedItems, familyCss, fontSizeCss]);
  const { host, container } = getOrCreateRoot(card);
  host.style.setProperty('--oc-card-extras-font', familyCss);
  host.style.setProperty('--oc-card-extras-font-size', fontSizeCss);
  if (renderedSignatures.get(host) === signature) {
    return;
  }
  renderedSignatures.set(host, signature);

  const doc = card.el.ownerDocument;
  container.replaceChildren();

  if (scoreText !== null) {
    const badge = doc.createElement('span');
    badge.className = hoverOnly ? 'grade hover-only' : 'grade';
    badge.textContent = scoreText;
    badge.setAttribute('aria-label', `${t.cards.gradeLabel}: ${scoreText}`);
    container.appendChild(badge);
  }

  if (counts !== null) {
    const line = doc.createElement('div');
    line.className = 'counts';
    if (counts.emptyText !== null) {
      const span = doc.createElement('span');
      span.textContent = counts.emptyText;
      line.appendChild(span);
    } else {
      if (counts.upcomingText !== null) {
        const upcomingSpan = doc.createElement('span');
        upcomingSpan.textContent = counts.upcomingText;
        line.appendChild(upcomingSpan);
      }
      if (counts.upcomingText !== null && counts.missingText !== null) {
        const sep = doc.createElement('span');
        sep.setAttribute('aria-hidden', 'true');
        sep.textContent = '·';
        line.appendChild(sep);
      }
      if (counts.missingText !== null) {
        const missingSpan = doc.createElement('span');
        missingSpan.className = 'counts-missing';
        missingSpan.textContent = counts.missingText;
        line.appendChild(missingSpan);
      }
    }
    container.appendChild(line);
  }

  if (renderedItems.length > 0) {
    const list = doc.createElement('ul');
    list.className = 'assignments';

    for (const item of renderedItems) {
      const li = doc.createElement('li');
      const link = doc.createElement('a');
      link.className = 'assignment-link';
      link.href = item.url;
      link.rel = 'noopener';

      const titleSpan = doc.createElement('span');
      titleSpan.className = 'assignment-title';
      titleSpan.textContent = item.title;

      const dueSpan = doc.createElement('span');
      dueSpan.className = item.overdue ? 'assignment-due overdue' : 'assignment-due';
      dueSpan.textContent = item.dueText;

      link.append(titleSpan, dueSpan);
      li.appendChild(link);
      list.appendChild(li);
    }

    container.appendChild(list);
  }
}
