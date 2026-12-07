import type { CourseGradingData } from '../../lib/canvas/types';
import {
  calculateGradeTargets,
  type GradeCalculationResult,
} from '../../lib/grades/calculator';
import {
  DEFAULT_GRADE_CALCULATOR_SETTINGS,
  TARGET_PERCENT_MAX,
  TARGET_PERCENT_MIN,
  type GradeCalculatorSettings,
} from '../../lib/storage/grade-calculator-settings';
import { t } from '../../lib/strings';
import { resolveWidgetFont } from '../../lib/themes/fonts';
import { formatDue } from '../cards/format';

const INITIAL_ITEMS_LIMIT = 8;
const DEFAULT_PRESETS: readonly { label: string; value: number }[] = [
  { label: '93%', value: 93 },
  { label: '90%', value: 90 },
  { label: '85%', value: 85 },
  { label: '80%', value: 80 },
  { label: '70%', value: 70 },
];

export type GradePanelLoadStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface GradePanelState {
  status: GradePanelLoadStatus;
  data: CourseGradingData | null;
  targetPercent: number;
  pinnedScores: ReadonlyMap<string, number>;
}

export interface GradePanelCallbacks {
  onTargetChange: (targetPercent: number) => void;
  onPinScore: (assignmentId: string, score: number | null) => void;
  onClearPins: () => void;
  onRefresh: () => void;
}

interface HostState {
  expanded: boolean;
}

const hostStateMap = new WeakMap<HTMLElement, HostState>();
const lastRenderMap = new WeakMap<
  HTMLElement,
  {
    state: GradePanelState;
    settings: GradeCalculatorSettings;
    callbacks: GradePanelCallbacks;
    now: Date;
  }
>();

/** Shadow-root styles for `<oc-grade-calculator>` (exported for the visual harness). */
export const GRADE_CALC_CSS = `
:host {
  display: block;
  box-sizing: border-box;
  margin: 12px 0;
  font-family: var(--oc-grades-font, var(--oc-font, inherit));
  font-size: var(--oc-grades-font-size, 14px);
  line-height: 1.4;
  color: var(--oc-text-0, #1f1d1a);
}
*, *::before, *::after {
  box-sizing: border-box;
}
.panel {
  background: var(--oc-bg-1, #ffffff);
  color: var(--oc-text-0, #1f1d1a);
  border: 1px solid var(--oc-border, #c7cdd1);
  border-radius: 8px;
  padding: 12px;
}
.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 8px;
  margin-bottom: 8px;
  border-bottom: 1px solid var(--oc-border, #c7cdd1);
}
.heading {
  margin: 0;
  font-size: 1.1em;
  font-weight: 700;
  color: var(--oc-text-0, #1f1d1a);
}
.btn {
  appearance: none;
  background: var(--oc-bg-0, #f7f5f0);
  color: var(--oc-text-0, #1f1d1a);
  border: 1px solid var(--oc-border, #c7cdd1);
  border-radius: 6px;
  padding: 3px 8px;
  font-family: inherit;
  font-size: 0.857em;
  font-weight: 500;
  line-height: 1.35;
  cursor: pointer;
}
.btn:hover {
  background: var(--oc-bg-2, #edeae2);
}
.btn:focus-visible {
  outline: 2px solid var(--oc-link, #1b5e8a);
  outline-offset: 1px;
}
.notice {
  margin: 0 0 8px;
  padding: 6px 8px;
  border-radius: 6px;
  background: var(--oc-bg-2, #edeae2);
  border: 1px solid var(--oc-border, #c7cdd1);
  color: var(--oc-text-1, #4f4b44);
  font-size: 0.857em;
}
.current-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
  font-size: 0.928em;
}
.current-label {
  color: var(--oc-text-1, #4f4b44);
  font-weight: 500;
}
.current-value {
  color: var(--oc-text-0, #1f1d1a);
  font-weight: 700;
}
.target-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}
.target-label {
  font-size: 0.928em;
  font-weight: 600;
  color: var(--oc-text-0, #1f1d1a);
}
.target-input {
  width: 72px;
  padding: 4px 6px;
  border-radius: 6px;
  border: 1px solid var(--oc-border, #c7cdd1);
  background: var(--oc-bg-0, #f7f5f0);
  color: var(--oc-text-0, #1f1d1a);
  font-family: inherit;
  font-size: 0.928em;
  font-weight: 600;
  text-align: right;
}
.target-input:focus-visible {
  outline: 2px solid var(--oc-link, #1b5e8a);
  outline-offset: 1px;
}
.presets {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-bottom: 10px;
}
.preset-btn {
  appearance: none;
  background: transparent;
  color: var(--oc-text-1, #4f4b44);
  border: 1px solid var(--oc-border, #c7cdd1);
  border-radius: 999px;
  padding: 2px 7px;
  font-family: inherit;
  font-size: 0.785em;
  font-weight: 500;
  line-height: 1.35;
  cursor: pointer;
}
.preset-btn:hover {
  background: var(--oc-bg-0, #f7f5f0);
  color: var(--oc-text-0, #1f1d1a);
}
.preset-btn[aria-pressed="true"] {
  background: var(--oc-bg-2, #edeae2);
  color: var(--oc-text-0, #1f1d1a);
  border-color: var(--oc-link, #1b5e8a);
  font-weight: 700;
}
.preset-btn:focus-visible {
  outline: 2px solid var(--oc-link, #1b5e8a);
  outline-offset: 1px;
}
.result-box {
  padding: 8px 10px;
  margin-bottom: 10px;
  border-radius: 6px;
  background: var(--oc-bg-2, #edeae2);
  border: 1px solid var(--oc-border, #c7cdd1);
}
.result-primary {
  margin: 0;
  font-size: 0.95em;
  font-weight: 700;
  color: var(--oc-text-0, #1f1d1a);
}
.result-primary.secured {
  color: var(--oc-success-color, #0d6e35);
}
.result-primary.warning {
  color: var(--oc-overdue-color, #b71c1c);
}
.result-sub {
  margin: 3px 0 0;
  font-size: 0.82em;
  color: var(--oc-text-1, #4f4b44);
}
.section {
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px solid var(--oc-border, #c7cdd1);
}
.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
}
.section-heading {
  margin: 0;
  font-size: 0.857em;
  font-weight: 700;
  color: var(--oc-text-0, #1f1d1a);
}
.groups-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.group-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  font-size: 0.82em;
}
.group-name {
  color: var(--oc-text-0, #1f1d1a);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}
.group-meta {
  color: var(--oc-text-1, #4f4b44);
  flex-shrink: 0;
}
.items-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.item-row {
  padding-bottom: 8px;
  border-bottom: 1px solid var(--oc-border, #e2e5e9);
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.item-row:last-child {
  padding-bottom: 0;
  border-bottom: none;
}
.item-title {
  font-size: 0.928em;
  font-weight: 500;
  color: var(--oc-link, #1b5e8a);
  text-decoration: none;
  word-break: break-word;
}
a.item-title:hover {
  text-decoration: underline;
}
.item-meta {
  font-size: 0.785em;
  color: var(--oc-text-1, #4f4b44);
}
.item-calc-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  margin-top: 2px;
}
.needed-text {
  font-size: 0.857em;
  font-weight: 600;
  color: var(--oc-text-0, #1f1d1a);
}
.needed-text.pinned {
  color: var(--oc-success-color, #0d6e35);
}
.pin-controls {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}
.pin-input {
  width: 58px;
  padding: 2px 5px;
  border-radius: 5px;
  border: 1px solid var(--oc-border, #c7cdd1);
  background: var(--oc-bg-0, #f7f5f0);
  color: var(--oc-text-0, #1f1d1a);
  font-family: inherit;
  font-size: 0.82em;
  text-align: right;
}
.pin-input::placeholder {
  color: var(--oc-text-1, #4f4b44);
  opacity: 0.85;
}
.pin-input:focus-visible {
  outline: 2px solid var(--oc-link, #1b5e8a);
  outline-offset: 1px;
}
.pin-denom {
  font-size: 0.785em;
  color: var(--oc-text-1, #4f4b44);
}
.message {
  margin: 6px 0;
  color: var(--oc-text-1, #4f4b44);
  font-size: 0.9em;
}
.show-more {
  margin-top: 8px;
  width: 100%;
  text-align: center;
}
.sr-status {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
`;

function fmtNum(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

function getHostState(host: HTMLElement): HostState {
  let st = hostStateMap.get(host);
  if (!st) {
    st = { expanded: false };
    hostStateMap.set(host, st);
  }
  return st;
}

function getOrCreateShadowParts(host: HTMLElement): {
  body: HTMLElement;
  statusEl: HTMLElement;
} {
  const doc = host.ownerDocument;
  const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
  let style = shadow.querySelector<HTMLStyleElement>('style');
  if (!style) {
    style = doc.createElement('style');
    style.textContent = GRADE_CALC_CSS;
    shadow.appendChild(style);
  }
  let panel = shadow.querySelector<HTMLElement>('.panel');
  if (!panel) {
    panel = doc.createElement('section');
    panel.className = 'panel';
    panel.setAttribute('aria-label', t.grades.heading);
    shadow.appendChild(panel);
  }
  let statusEl = shadow.querySelector<HTMLElement>('.sr-status');
  if (!statusEl) {
    statusEl = doc.createElement('div');
    statusEl.className = 'sr-status';
    statusEl.setAttribute('role', 'status');
    statusEl.setAttribute('aria-live', 'polite');
    shadow.appendChild(statusEl);
  }
  return { body: panel, statusEl };
}

function buildPresets(data: CourseGradingData): Array<{ label: string; value: number }> {
  if (data.gradingScheme.length > 0) {
    const out: Array<{ label: string; value: number }> = [];
    for (const entry of data.gradingScheme) {
      if (entry.value < 60 || entry.value > 100) continue;
      out.push({ label: `${entry.name} ${fmtNum(entry.value)}%`, value: entry.value });
      if (out.length >= 6) break;
    }
    if (out.length > 0) return out;
  }
  return [...DEFAULT_PRESETS];
}

function renderResultSummary(
  doc: Document,
  body: HTMLElement,
  calc: GradeCalculationResult,
  targetPercent: number,
): void {
  const box = doc.createElement('div');
  box.className = 'result-box';

  const primary = doc.createElement('p');
  primary.className = 'result-primary';

  const sub = doc.createElement('p');
  sub.className = 'result-sub';

  switch (calc.status) {
    case 'achievable': {
      primary.textContent = `${fmtNum(calc.requiredPercent ?? 0)}% ${t.grades.statusAchievable}`;
      const parts: string[] = [];
      if (calc.minFinalPercent !== null) {
        parts.push(`${t.grades.minPossiblePrefix} ${fmtNum(calc.minFinalPercent)}%`);
      }
      if (calc.maxStandardPercent !== null) {
        parts.push(`${t.grades.maxPossiblePrefix} ${fmtNum(calc.maxStandardPercent)}%`);
      }
      sub.textContent = parts.join(' · ');
      break;
    }
    case 'already-secured': {
      primary.classList.add('secured');
      primary.textContent = t.grades.statusAlreadySecured;
      if (calc.minFinalPercent !== null) {
        sub.textContent = `${t.grades.minPossiblePrefix} ${fmtNum(calc.minFinalPercent)}%`;
      }
      break;
    }
    case 'needs-extra-credit': {
      primary.classList.add('warning');
      primary.textContent = `${fmtNum(calc.requiredPercent ?? 0)}% ${t.grades.statusNeedsExtraCredit}`;
      if (calc.maxStandardPercent !== null) {
        sub.textContent = `${t.grades.maxPossiblePrefix} ${fmtNum(calc.maxStandardPercent)}%`;
      }
      break;
    }
    case 'unreachable': {
      primary.classList.add('warning');
      primary.textContent = t.grades.statusUnreachable;
      if (calc.maxStandardPercent !== null) {
        sub.textContent = `${t.grades.maxPossiblePrefix} ${fmtNum(calc.maxStandardPercent)}%`;
      }
      break;
    }
    case 'no-remaining-work': {
      primary.textContent = t.grades.statusNoRemaining;
      if (calc.projectedPercent !== null) {
        sub.textContent = `${t.grades.projectedPrefix} ${fmtNum(calc.projectedPercent)}% (target ${fmtNum(targetPercent)}%)`;
      }
      break;
    }
  }

  box.appendChild(primary);
  if (sub.textContent) box.appendChild(sub);
  body.appendChild(box);
}

export function renderGradeCalculatorPanel(
  host: HTMLElement,
  state: GradePanelState,
  callbacks: GradePanelCallbacks,
  settings: GradeCalculatorSettings = DEFAULT_GRADE_CALCULATOR_SETTINGS,
  now: Date = new Date(),
): void {
  lastRenderMap.set(host, { state, settings, callbacks, now });
  const { familyCss } = resolveWidgetFont(settings.font);
  host.style.setProperty('--oc-grades-font', familyCss);
  host.style.setProperty('--oc-grades-font-size', `${settings.fontSize}px`);

  const doc = host.ownerDocument;
  const { body, statusEl } = getOrCreateShadowParts(host);
  const hostUi = getHostState(host);

  body.replaceChildren();

  const header = doc.createElement('div');
  header.className = 'header';

  const heading = doc.createElement('h2');
  heading.className = 'heading';
  heading.textContent = t.grades.heading;

  const refreshBtn = doc.createElement('button');
  refreshBtn.type = 'button';
  refreshBtn.className = 'btn';
  refreshBtn.textContent = t.grades.refresh;
  refreshBtn.addEventListener('click', () => {
    statusEl.textContent = t.grades.refreshedAnnouncement;
    callbacks.onRefresh();
  });

  header.append(heading, refreshBtn);
  body.appendChild(header);

  if (state.status === 'idle' || state.status === 'loading') {
    const msg = doc.createElement('p');
    msg.className = 'message';
    msg.textContent = t.grades.loading;
    body.appendChild(msg);
    return;
  }

  if (state.status === 'error' || !state.data) {
    const msg = doc.createElement('p');
    msg.className = 'message';
    msg.textContent = t.grades.loadError;

    const retryBtn = doc.createElement('button');
    retryBtn.type = 'button';
    retryBtn.className = 'btn';
    retryBtn.textContent = t.grades.retry;
    retryBtn.addEventListener('click', callbacks.onRefresh);

    body.append(msg, retryBtn);
    return;
  }

  const { data } = state;

  if (data.hideFinalGrades) {
    const notice = doc.createElement('p');
    notice.className = 'notice';
    notice.textContent = t.grades.hiddenGradesNotice;
    body.appendChild(notice);
  }

  const calc = calculateGradeTargets({
    groups: data.groups,
    applyGroupWeights: data.applyAssignmentGroupWeights,
    targetPercent: state.targetPercent,
    pinnedScores: state.pinnedScores,
  });

  const displayCurrent = calc.currentPercent ?? data.currentScore;
  if (displayCurrent !== null) {
    const currentRow = doc.createElement('div');
    currentRow.className = 'current-row';

    const curLabel = doc.createElement('span');
    curLabel.className = 'current-label';
    curLabel.textContent = t.grades.currentLabel;

    const curVal = doc.createElement('span');
    curVal.className = 'current-value';
    curVal.textContent = data.currentGrade
      ? `${fmtNum(displayCurrent)}% (${data.currentGrade})`
      : `${fmtNum(displayCurrent)}%`;

    currentRow.append(curLabel, curVal);
    body.appendChild(currentRow);
  }

  const targetRow = doc.createElement('div');
  targetRow.className = 'target-row';

  const targetLabel = doc.createElement('label');
  targetLabel.className = 'target-label';
  targetLabel.htmlFor = 'oc-grade-target-input';
  targetLabel.textContent = t.grades.targetLabel;

  const targetInput = doc.createElement('input');
  targetInput.id = 'oc-grade-target-input';
  targetInput.type = 'number';
  targetInput.className = 'target-input';
  targetInput.min = String(TARGET_PERCENT_MIN);
  targetInput.max = String(TARGET_PERCENT_MAX);
  targetInput.step = '0.5';
  targetInput.value = fmtNum(state.targetPercent);
  targetInput.addEventListener('change', () => {
    const parsed = Number(targetInput.value.trim());
    if (Number.isFinite(parsed)) {
      const clamped = Math.min(TARGET_PERCENT_MAX, Math.max(TARGET_PERCENT_MIN, parsed));
      callbacks.onTargetChange(Math.round(clamped * 10) / 10);
    }
  });

  targetRow.append(targetLabel, targetInput);
  body.appendChild(targetRow);

  if (settings.showPresets) {
    const presetsWrap = doc.createElement('div');
    presetsWrap.className = 'presets';
    presetsWrap.setAttribute('role', 'group');
    presetsWrap.setAttribute('aria-label', t.grades.presetsLabel);

    for (const preset of buildPresets(data)) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'preset-btn';
      const isSelected = Math.abs(state.targetPercent - preset.value) < 0.05;
      btn.setAttribute('aria-pressed', String(isSelected));
      btn.textContent = preset.label;
      btn.addEventListener('click', () => {
        callbacks.onTargetChange(preset.value);
      });
      presetsWrap.appendChild(btn);
    }
    body.appendChild(presetsWrap);
  }

  renderResultSummary(doc, body, calc, state.targetPercent);

  if (data.applyAssignmentGroupWeights && settings.showGroupBreakdown && calc.groupSummaries.length > 0) {
    const section = doc.createElement('div');
    section.className = 'section';

    const head = doc.createElement('div');
    head.className = 'section-head';
    const h3 = doc.createElement('h3');
    h3.className = 'section-heading';
    h3.textContent = t.grades.groupsHeading;
    head.appendChild(h3);
    section.appendChild(head);

    const list = doc.createElement('ul');
    list.className = 'groups-list';
    for (const group of calc.groupSummaries) {
      if (group.weight <= 0) continue;
      const li = doc.createElement('li');
      li.className = 'group-row';

      const nameEl = doc.createElement('span');
      nameEl.className = 'group-name';
      nameEl.textContent = `${group.name} (${fmtNum(group.weight)}%)`;

      const metaEl = doc.createElement('span');
      metaEl.className = 'group-meta';
      const curStr = group.currentPercent !== null ? `${fmtNum(group.currentPercent)}%` : '—';
      metaEl.textContent =
        group.ungradedCount > 0 ? `${curStr} · ${group.ungradedCount} left` : curStr;

      li.append(nameEl, metaEl);
      list.appendChild(li);
    }

    if (list.childElementCount > 0) {
      section.appendChild(list);
      body.appendChild(section);
    }
  }

  const itemsSection = doc.createElement('div');
  itemsSection.className = 'section';

  const itemsHead = doc.createElement('div');
  itemsHead.className = 'section-head';

  const itemsH3 = doc.createElement('h3');
  itemsH3.className = 'section-heading';
  itemsH3.textContent = `${t.grades.ungradedHeading} (${calc.ungradedItems.length})`;
  itemsHead.appendChild(itemsH3);

  if (state.pinnedScores.size > 0) {
    const clearAllBtn = doc.createElement('button');
    clearAllBtn.type = 'button';
    clearAllBtn.className = 'btn';
    clearAllBtn.textContent = t.grades.clearAllPins;
    clearAllBtn.addEventListener('click', callbacks.onClearPins);
    itemsHead.appendChild(clearAllBtn);
  }
  itemsSection.appendChild(itemsHead);

  if (calc.ungradedItems.length === 0) {
    const empty = doc.createElement('p');
    empty.className = 'message';
    empty.textContent = t.grades.emptyUngraded;
    itemsSection.appendChild(empty);
    body.appendChild(itemsSection);
    return;
  }

  const visible = hostUi.expanded
    ? calc.ungradedItems
    : calc.ungradedItems.slice(0, INITIAL_ITEMS_LIMIT);

  const list = doc.createElement('ul');
  list.className = 'items-list';

  for (const item of visible) {
    const li = doc.createElement('li');
    li.className = 'item-row';

    if (item.url && item.url !== '#') {
      const link = doc.createElement('a');
      link.className = 'item-title';
      link.href = item.url;
      link.rel = 'noopener';
      link.textContent = item.title;
      li.appendChild(link);
    } else {
      const span = doc.createElement('span');
      span.className = 'item-title';
      span.textContent = item.title;
      li.appendChild(span);
    }

    const metaParts: string[] = [];
    if (data.applyAssignmentGroupWeights && item.groupName) metaParts.push(item.groupName);
    if (item.dueAt) {
      const due = formatDue(item.dueAt, now);
      if (due.text) metaParts.push(due.text);
    }
    if (metaParts.length > 0) {
      const meta = doc.createElement('span');
      meta.className = 'item-meta';
      meta.textContent = metaParts.join(' · ');
      li.appendChild(meta);
    }

    const calcRow = doc.createElement('div');
    calcRow.className = 'item-calc-row';

    const neededEl = doc.createElement('span');
    neededEl.className = item.pinnedScore !== null ? 'needed-text pinned' : 'needed-text';
    if (item.pinnedScore !== null) {
      const pct = (item.pinnedScore / item.pointsPossible) * 100;
      neededEl.textContent = `${t.grades.pinnedBadge}: ${fmtNum(item.pinnedScore)}/${fmtNum(item.pointsPossible)} (${fmtNum(pct)}%)`;
    } else if (item.neededPoints !== null && item.neededPercent !== null) {
      neededEl.textContent = `${t.grades.needPrefix} ${fmtNum(item.neededPoints)}/${fmtNum(item.pointsPossible)} (${fmtNum(item.neededPercent)}%)`;
    } else {
      neededEl.textContent = `— / ${fmtNum(item.pointsPossible)}`;
    }

    const pinWrap = doc.createElement('div');
    pinWrap.className = 'pin-controls';

    const pinInput = doc.createElement('input');
    pinInput.type = 'number';
    pinInput.className = 'pin-input';
    pinInput.min = '0';
    pinInput.step = '0.5';
    pinInput.placeholder = t.grades.pinPlaceholder;
    pinInput.setAttribute('aria-label', `${t.grades.pinAriaPrefix} ${item.title}`);
    if (item.pinnedScore !== null) {
      pinInput.value = fmtNum(item.pinnedScore);
    }
    pinInput.addEventListener('change', () => {
      const raw = pinInput.value.trim();
      if (raw === '') {
        callbacks.onPinScore(item.id, null);
        return;
      }
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed >= 0) {
        callbacks.onPinScore(item.id, Math.round(parsed * 10) / 10);
      }
    });

    const denom = doc.createElement('span');
    denom.className = 'pin-denom';
    denom.textContent = `/${fmtNum(item.pointsPossible)}`;

    pinWrap.append(pinInput, denom);

    if (item.pinnedScore !== null) {
      const clearBtn = doc.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'btn';
      clearBtn.textContent = t.grades.clearPin;
      clearBtn.addEventListener('click', () => callbacks.onPinScore(item.id, null));
      pinWrap.appendChild(clearBtn);
    }

    calcRow.append(neededEl, pinWrap);
    li.appendChild(calcRow);
    list.appendChild(li);
  }

  itemsSection.appendChild(list);

  const remaining = calc.ungradedItems.length - visible.length;
  if (remaining > 0) {
    const moreBtn = doc.createElement('button');
    moreBtn.type = 'button';
    moreBtn.className = 'btn show-more';
    moreBtn.textContent = `${t.grades.showMorePrefix} ${remaining} ${t.grades.showMoreSuffix}`;
    moreBtn.addEventListener('click', () => {
      hostUi.expanded = true;
      const latest = lastRenderMap.get(host);
      if (latest) {
        renderGradeCalculatorPanel(host, latest.state, latest.callbacks, latest.settings, latest.now);
      }
    });
    itemsSection.appendChild(moreBtn);
  }

  body.appendChild(itemsSection);
}
