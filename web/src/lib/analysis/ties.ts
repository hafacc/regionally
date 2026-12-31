import { alignTo, groupingDistance, type Way } from "./search";
import type { LossKind } from "./summary";
import { lossBetween } from "./vi";

/** Most states a way may differ from its group's best and still join it. */
export const MAX_TIE_DISTANCE = 3;

/** A listed way with the ways too close to it to tell apart. */
export interface TieGroup {
  /** Index of the group's best way in the listed ways. */
  leader: number;
  /** Indexes of the ways tied with it, best first. */
  ties: number[];
  /**
   * Per piece, the groups it falls in across the leader and its ties (ties
   * renamed to match the leader), lowest first; one entry where all agree.
   */
  options: number[][];
}

/** One way's exact loss to each answer. */
function perAnswer(
  labels: ArrayLike<number>,
  answers: readonly ArrayLike<number>[],
  weights: ArrayLike<number>,
  lossKind: LossKind,
): Float64Array {
  return Float64Array.from(answers, (answer) =>
    lossBetween(lossKind, labels, answer, weights),
  );
}

/**
 * Whether the mean of `candidate − best` over the answers, each counted
 * `multiplicity` times (once where absent), is within two standard errors of
 * zero; never with no answers.
 */
function sameWithinError(
  candidate: Float64Array,
  best: Float64Array,
  multiplicity?: ArrayLike<number>,
): boolean {
  let count = 0;
  let sum = 0;
  for (let index = 0; index < candidate.length; index++) {
    const copies = multiplicity?.[index] ?? 1;
    count += copies;
    sum += copies * (candidate[index] - best[index]);
  }
  const gap = sum / count;
  let squares = 0;
  for (let index = 0; index < candidate.length; index++) {
    squares +=
      (multiplicity?.[index] ?? 1) *
      (candidate[index] - best[index] - gap) ** 2;
  }
  const error = count > 1 ? Math.sqrt(squares / (count - 1) / count) : 0;
  return Math.abs(gap) <= 2 * error;
}

/**
 * Group the listed ways (lowest loss first) so each way joins the best way
 * `tied` says it ties, both by index; every way is compared with its group's
 * best, never with another tied way, so groups can't chain.
 */
function groupWays(
  ways: readonly Way[],
  groupCount: number,
  tied: (way: number, leader: number) => boolean,
): TieGroup[] {
  const claimed = new Set<number>();
  const groups: TieGroup[] = [];
  ways.forEach(({ labels }, leader) => {
    if (claimed.has(leader)) return;
    claimed.add(leader);
    const ties = [...ways.keys()].filter(
      (way) => !claimed.has(way) && tied(way, leader),
    );
    for (const way of ties) claimed.add(way);
    const aligned = ties.map((way) =>
      alignTo(ways[way].labels, labels, groupCount),
    );
    const options = Array.from(labels, (label, piece) =>
      [...new Set([label, ...aligned.map((names) => names[piece])])].sort(
        (left, right) => left - right,
      ),
    );
    groups.push({ leader, ties, options });
  });
  return groups;
}

/**
 * Group the listed ways (lowest loss first) so each near-identical way joins
 * the best way it is close to. A way ties a better one when it differs in at
 * most `MAX_TIE_DISTANCE` states and its mean exact loss to the answers (VI,
 * or pair disagreement for the `pairs` loss kind) is within two standard
 * errors of the better one's, either way: another set of answers of the same
 * size could plausibly put them the other way round. The fast method's ways
 * are compared by the exact loss too. Every way is compared with its group's
 * best, never with another tied way, so groups can't chain. Each answer counts
 * `multiplicity` times, once where absent.
 */
export function groupTies(
  ways: readonly Way[],
  answers: readonly ArrayLike<number>[],
  weights: ArrayLike<number>,
  groupCount: number,
  lossKind: LossKind = "information",
  multiplicity?: ArrayLike<number>,
): TieGroup[] {
  const losses = new Map<number, Float64Array>();
  const lossesOf = (way: number) => {
    const known =
      losses.get(way) ??
      perAnswer(ways[way].labels, answers, weights, lossKind);
    losses.set(way, known);
    return known;
  };
  return groupWays(
    ways,
    groupCount,
    (way, leader) =>
      groupingDistance(ways[way].labels, ways[leader].labels, groupCount) <=
        MAX_TIE_DISTANCE &&
      sameWithinError(lossesOf(way), lossesOf(leader), multiplicity),
  );
}

/** Most of the map's weight a way may differ from its group's best in, on a map of many pieces. */
export const MAX_TIE_SHARE = 0.01;

/**
 * Group the ways found on a map of many pieces (the counties), where ways
 * that differ in a handful of pieces abound: a way joins a better one
 * whenever it differs from it in at most `MAX_TIE_SHARE` of the map's
 * weight, groups matched, whatever the answers say.
 */
export function groupNearIdentical(
  ways: readonly Way[],
  weights: ArrayLike<number>,
  groupCount: number,
): TieGroup[] {
  let total = 0;
  for (let piece = 0; piece < weights.length; piece++) total += weights[piece];
  return groupWays(
    ways,
    groupCount,
    (way, leader) =>
      groupingDistance(
        ways[way].labels,
        ways[leader].labels,
        groupCount,
        weights,
      ) <=
      MAX_TIE_SHARE * total,
  );
}
