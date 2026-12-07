import type { AssignmentGroupRules, CourseAssignment, CourseAssignmentGroup } from '../canvas/types';

export type GradeCalculationStatus =
  | 'achievable'
  | 'already-secured'
  | 'needs-extra-credit'
  | 'unreachable'
  | 'no-remaining-work';

export interface GradeGroupSummary {
  id: string;
  name: string;
  weight: number;
  currentPercent: number | null;
  ungradedCount: number;
}

export interface GradeCalculatorItem {
  id: string;
  title: string;
  url: string;
  dueAt: string | null;
  groupId: string;
  groupName: string;
  pointsPossible: number;
  pinnedScore: number | null;
  neededPoints: number | null;
  neededPercent: number | null;
}

export interface GradeCalculationInput {
  groups: readonly CourseAssignmentGroup[];
  applyGroupWeights: boolean;
  targetPercent: number;
  pinnedScores?: ReadonlyMap<string, number>;
}

export interface GradeCalculationResult {
  status: GradeCalculationStatus;
  currentPercent: number | null;
  projectedPercent: number | null;
  minFinalPercent: number | null;
  maxStandardPercent: number | null;
  requiredPercent: number | null;
  unpinnedCount: number;
  groupSummaries: GradeGroupSummary[];
  ungradedItems: GradeCalculatorItem[];
}

interface ScoreEntry {
  id: string;
  earned: number;
  possible: number;
}

interface PreparedGroup {
  id: string;
  name: string;
  weight: number;
  rules: AssignmentGroupRules;
  graded: ScoreEntry[];
  ungraded: CourseAssignment[];
}

const EPS = 1e-6;
const MAX_SOLVER_FRACTION = 10; // up to 1000% to detect extra-credit needs vs 0%-weight groups

function isEligibleAssignment(a: CourseAssignment): boolean {
  if (a.omitFromFinalGrade) return false;
  if (a.gradingType === 'not_graded' || a.gradingType === 'pass_fail') return false;
  if (a.submission?.excused === true) return false;
  return true;
}

function isGradedAssignment(a: CourseAssignment): boolean {
  return a.submission !== null && a.submission.score !== null && Number.isFinite(a.submission.score);
}

/**
 * Applies Canvas-style `dropLowest` / `dropHighest` / `neverDropIds` rules to a group's scored items.
 * Extra-credit items (`possible <= 0`) and `neverDropIds` are never dropped.
 */
function applyGroupDropRules(
  entries: readonly ScoreEntry[],
  rules: AssignmentGroupRules,
): { earned: number; possible: number } {
  const neverDrop = new Set(rules.neverDropIds);
  const kept = [...entries];

  const dropOne = (mode: 'lowest' | 'highest'): boolean => {
    const droppableIndices: number[] = [];
    let totalEarned = 0;
    let totalPossible = 0;
    for (let i = 0; i < kept.length; i++) {
      const e = kept[i]!;
      totalEarned += e.earned;
      totalPossible += e.possible;
      if (e.possible > 0 && !neverDrop.has(e.id)) {
        droppableIndices.push(i);
      }
    }
    if (droppableIndices.length <= 1) return false;

    let bestIndex = -1;
    let bestScore = mode === 'lowest' ? -Infinity : Infinity;
    for (const idx of droppableIndices) {
      const item = kept[idx]!;
      const remPossible = totalPossible - item.possible;
      if (remPossible <= 0) continue;
      const ratio = (totalEarned - item.earned) / remPossible;
      if (mode === 'lowest' ? ratio > bestScore : ratio < bestScore) {
        bestScore = ratio;
        bestIndex = idx;
      }
    }
    if (bestIndex === -1) return false;
    kept.splice(bestIndex, 1);
    return true;
  };

  for (let i = 0; i < rules.dropLowest; i++) {
    if (!dropOne('lowest')) break;
  }
  for (let i = 0; i < rules.dropHighest; i++) {
    if (!dropOne('highest')) break;
  }

  let earned = 0;
  let possible = 0;
  for (const e of kept) {
    earned += e.earned;
    possible += e.possible;
  }
  return { earned, possible };
}

function aggregateCoursePercent(
  groups: readonly PreparedGroup[],
  applyGroupWeights: boolean,
  getEntries: (group: PreparedGroup) => ScoreEntry[],
): number | null {
  if (!applyGroupWeights) {
    let earned = 0;
    let possible = 0;
    for (const group of groups) {
      const totals = applyGroupDropRules(getEntries(group), group.rules);
      earned += totals.earned;
      possible += totals.possible;
    }
    return possible > 0 ? (earned / possible) * 100 : null;
  }

  let weightedSum = 0;
  let activeWeight = 0;
  for (const group of groups) {
    if (group.weight <= 0) continue;
    const totals = applyGroupDropRules(getEntries(group), group.rules);
    if (totals.possible <= 0) continue;
    weightedSum += group.weight * (totals.earned / totals.possible);
    activeWeight += group.weight;
  }
  return activeWeight > 0 ? (weightedSum / activeWeight) * 100 : null;
}

function compareDueDates(a: CourseAssignment, b: CourseAssignment): number {
  const aMs = a.dueAt ? Date.parse(a.dueAt) : Number.POSITIVE_INFINITY;
  const bMs = b.dueAt ? Date.parse(b.dueAt) : Number.POSITIVE_INFINITY;
  const aFinite = Number.isFinite(aMs) ? aMs : Number.POSITIVE_INFINITY;
  const bFinite = Number.isFinite(bMs) ? bMs : Number.POSITIVE_INFINITY;
  if (aFinite !== bFinite) return aFinite - bFinite;
  const titleCmp = a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
  if (titleCmp !== 0) return titleCmp;
  return a.id.localeCompare(b.id);
}

export function calculateGradeTargets(input: GradeCalculationInput): GradeCalculationResult {
  const { groups, applyGroupWeights, targetPercent, pinnedScores } = input;
  const pinned = pinnedScores ?? new Map<string, number>();

  const prepared: PreparedGroup[] = [];
  const allUngraded: Array<{ assignment: CourseAssignment; groupId: string; groupName: string }> =
    [];

  for (const group of groups) {
    const graded: ScoreEntry[] = [];
    const ungraded: CourseAssignment[] = [];

    for (const a of group.assignments) {
      if (!isEligibleAssignment(a)) continue;
      if (isGradedAssignment(a)) {
        const possible =
          a.pointsPossible !== null && Number.isFinite(a.pointsPossible) && a.pointsPossible >= 0
            ? a.pointsPossible
            : 0;
        const earned = a.submission!.score!;
        if (possible === 0 && earned === 0) continue;
        graded.push({ id: a.id, earned, possible });
      } else if (
        a.pointsPossible !== null &&
        Number.isFinite(a.pointsPossible) &&
        a.pointsPossible > 0
      ) {
        ungraded.push(a);
        allUngraded.push({ assignment: a, groupId: group.id, groupName: group.name });
      }
    }

    prepared.push({
      id: group.id,
      name: group.name,
      weight: group.groupWeight,
      rules: group.rules,
      graded,
      ungraded,
    });
  }

  const currentPercent = aggregateCoursePercent(prepared, applyGroupWeights, (g) => g.graded);

  const groupSummaries: GradeGroupSummary[] = prepared.map((g) => {
    const totals = applyGroupDropRules(g.graded, g.rules);
    return {
      id: g.id,
      name: g.name,
      weight: g.weight,
      currentPercent: totals.possible > 0 ? (totals.earned / totals.possible) * 100 : null,
      ungradedCount: g.ungraded.length,
    };
  });

  const evaluate = (uniformFraction: number): number | null =>
    aggregateCoursePercent(prepared, applyGroupWeights, (g) => {
      const entries: ScoreEntry[] = [...g.graded];
      for (const a of g.ungraded) {
        const possible = a.pointsPossible!;
        const override = pinned.get(a.id);
        const earned =
          override !== undefined && Number.isFinite(override)
            ? Math.max(0, override)
            : uniformFraction * possible;
        entries.push({ id: a.id, earned, possible });
      }
      return entries;
    });

  const unpinnedCount = allUngraded.filter(({ assignment }) => {
    const val = pinned.get(assignment.id);
    return val === undefined || !Number.isFinite(val);
  }).length;

  const minFinalPercent = evaluate(0);
  const maxStandardPercent = evaluate(1);

  let status: GradeCalculationStatus;
  let requiredFraction: number | null = null;
  let projectedPercent: number | null = currentPercent;

  if (unpinnedCount === 0) {
    status = 'no-remaining-work';
    projectedPercent = minFinalPercent;
  } else if (minFinalPercent !== null && minFinalPercent >= targetPercent - EPS) {
    status = 'already-secured';
    requiredFraction = 0;
    projectedPercent = minFinalPercent;
  } else {
    const upperPercent = evaluate(MAX_SOLVER_FRACTION);
    const hasLeverage =
      upperPercent !== null &&
      (minFinalPercent === null || upperPercent > minFinalPercent + EPS);

    if (!hasLeverage || upperPercent === null || upperPercent < targetPercent - EPS) {
      status = 'unreachable';
      projectedPercent = maxStandardPercent;
    } else {
      let lo = 0;
      let hi = MAX_SOLVER_FRACTION;
      for (let i = 0; i < 50; i++) {
        const mid = (lo + hi) / 2;
        const val = evaluate(mid);
        if (val !== null && val >= targetPercent) {
          hi = mid;
        } else {
          lo = mid;
        }
      }
      requiredFraction = hi;
      const reqPct = requiredFraction * 100;
      status = reqPct <= 100.005 ? 'achievable' : 'needs-extra-credit';
      projectedPercent = evaluate(requiredFraction);
    }
  }

  const requiredPercent = requiredFraction !== null ? requiredFraction * 100 : null;

  allUngraded.sort((a, b) => compareDueDates(a.assignment, b.assignment));

  const ungradedItems: GradeCalculatorItem[] = allUngraded.map(
    ({ assignment, groupId, groupName }) => {
      const possible = assignment.pointsPossible!;
      const rawPinned = pinned.get(assignment.id);
      const pinnedScore =
        rawPinned !== undefined && Number.isFinite(rawPinned) ? Math.max(0, rawPinned) : null;
      const isPinned = pinnedScore !== null;
      return {
        id: assignment.id,
        title: assignment.title,
        url: assignment.url,
        dueAt: assignment.dueAt,
        groupId,
        groupName,
        pointsPossible: possible,
        pinnedScore,
        neededPoints:
          !isPinned && requiredFraction !== null ? requiredFraction * possible : null,
        neededPercent: !isPinned && requiredPercent !== null ? requiredPercent : null,
      };
    },
  );

  return {
    status,
    currentPercent,
    projectedPercent,
    minFinalPercent,
    maxStandardPercent,
    requiredPercent,
    unpinnedCount,
    groupSummaries,
    ungradedItems,
  };
}
