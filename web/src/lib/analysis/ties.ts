import { alignTo, groupingDistance, type Way } from "./search";
import { variationOfInformation } from "./vi";

/** Most states a way may differ from its group's best and still join it. */
export const MAX_TIE_DISTANCE = 3;

/** How far a tied way's loss is from its group's best, over the answers. */
export interface TieGap {
  /** Index of the tied way in the listed ways. */
  way: number;
  /** Mean over the answers of its VI minus the best's, in bits. */
  gap: number;
  /** Standard error of that mean, in bits. */
  error: number;
}

/** A listed way with the ways too close to it to tell apart. */
export interface TieGroup {
  /** Index of the group's best way in the listed ways. */
  leader: number;
  /** The ways tied with it, best first. */
  ties: TieGap[];
  /**
   * Per piece, the groups it falls in across the leader and its ties (ties
   * renamed to match the leader), lowest first; one entry where all agree.
   */
  options: number[][];
}

/** One way's VI to each answer. */
function perAnswer(
  labels: ArrayLike<number>,
  answers: readonly ArrayLike<number>[],
  weights: ArrayLike<number>,
): Float64Array {
  return Float64Array.from(answers, (answer) =>
    variationOfInformation(labels, answer, weights),
  );
}

/** Mean and standard error of `candidate − best` over the answers. */
function pairedGap(
  candidate: Float64Array,
  best: Float64Array,
): { gap: number; error: number } {
  const count = candidate.length;
  let sum = 0;
  for (let index = 0; index < count; index++) {
    sum += candidate[index] - best[index];
  }
  const gap = sum / count;
  let squares = 0;
  for (let index = 0; index < count; index++) {
    squares += (candidate[index] - best[index] - gap) ** 2;
  }
  const error = count > 1 ? Math.sqrt(squares / (count - 1) / count) : 0;
  return { gap, error };
}

/**
 * Group the listed ways (lowest loss first) so each near-identical way joins
 * the best way it is close to. A way ties a better one when it differs in at
 * most `MAX_TIE_DISTANCE` states and its mean VI to the answers is within two
 * standard errors of the better one's, either way: another set of answers of
 * the same size could plausibly put them the other way round. VI is the exact
 * method's loss; the fast method's ways are compared by it too. Every way is compared
 * with its group's best, never with another tied way, so groups can't chain.
 */
export function groupTies(
  ways: readonly Way[],
  answers: readonly ArrayLike<number>[],
  weights: ArrayLike<number>,
  groupCount: number,
): TieGroup[] {
  const losses = ways.map((way) => perAnswer(way.labels, answers, weights));
  const claimed = new Set<number>();
  const groups: TieGroup[] = [];
  ways.forEach((leader, leaderIndex) => {
    if (claimed.has(leaderIndex)) return;
    claimed.add(leaderIndex);
    const ties: TieGap[] = [];
    ways.forEach((way, index) => {
      if (claimed.has(index) || answers.length === 0) return;
      if (
        groupingDistance(way.labels, leader.labels, groupCount) >
        MAX_TIE_DISTANCE
      ) {
        return;
      }
      const { gap, error } = pairedGap(losses[index], losses[leaderIndex]);
      if (Math.abs(gap) <= 2 * error) {
        claimed.add(index);
        ties.push({ way: index, gap, error });
      }
    });
    const aligned = ties.map(({ way }) =>
      alignTo(ways[way].labels, leader.labels, groupCount),
    );
    const options = Array.from(leader.labels, (label, piece) =>
      [...new Set([label, ...aligned.map((labels) => labels[piece])])].sort(
        (left, right) => left - right,
      ),
    );
    groups.push({ leader: leaderIndex, ties, options });
  });
  return groups;
}
