import type { LossKind } from "./summary";

/** `x ln x`, with its limit 0 at 0 (and for rounding error just below it). */
export function xlogx(value: number): number {
  return value > 0 ? value * Math.log(value) : 0;
}

/** The weighted contingency table of two labelings, and its margins. */
interface Contingency {
  joint: Map<number, number>;
  leftTotals: Map<number, number>;
  rightTotals: Map<number, number>;
  total: number;
}

/** Tally two labelings' weights, skipping counties either labels negative. */
function contingency(
  left: ArrayLike<number>,
  right: ArrayLike<number>,
  weights: ArrayLike<number>,
): Contingency {
  const joint = new Map<number, number>();
  const leftTotals = new Map<number, number>();
  const rightTotals = new Map<number, number>();
  let total = 0;
  for (let county = 0; county < left.length; county++) {
    const leftLabel = left[county];
    const rightLabel = right[county];
    if (leftLabel < 0 || rightLabel < 0) continue;
    const weight = weights[county];
    const cell = leftLabel * 4096 + rightLabel;
    joint.set(cell, (joint.get(cell) ?? 0) + weight);
    leftTotals.set(leftLabel, (leftTotals.get(leftLabel) ?? 0) + weight);
    rightTotals.set(rightLabel, (rightTotals.get(rightLabel) ?? 0) + weight);
    total += weight;
  }
  return { joint, leftTotals, rightTotals, total };
}

/**
 * Variation of information between two labelings of the same counties, in
 * bits: `H(left | right) + H(right | left)`, from the weighted contingency
 * table. Counties either side labels negative (not in that labeling's map) are
 * not compared, and the weights are renormalized over the rest. Label-invariant:
 * renaming groups on either side leaves it unchanged.
 */
export function variationOfInformation(
  left: ArrayLike<number>,
  right: ArrayLike<number>,
  weights: ArrayLike<number>,
): number {
  const { joint, leftTotals, rightTotals, total } = contingency(
    left,
    right,
    weights,
  );
  if (total <= 0) {
    return 0;
  } else {
    // VI = 2 H(L,R) - H(L) - H(R); with H = ln W - (1/W) sum x ln x, the ln W
    // terms cancel.
    let terms = 0;
    for (const value of joint.values()) terms -= 2 * xlogx(value);
    for (const value of leftTotals.values()) terms += xlogx(value);
    for (const value of rightTotals.values()) terms += xlogx(value);
    return Math.max(0, terms / total / Math.LN2);
  }
}

/**
 * The chance that two counties drawn by weight (with replacement) are
 * together in one labeling and apart in the other: VI with each entropy
 * `-sum p ln p` replaced by `1 - sum p^2`, the weighted Mirkin distance
 * over the total weight squared. Same conventions as `variationOfInformation`.
 */
export function pairDisagreement(
  left: ArrayLike<number>,
  right: ArrayLike<number>,
  weights: ArrayLike<number>,
): number {
  const { joint, leftTotals, rightTotals, total } = contingency(
    left,
    right,
    weights,
  );
  if (total <= 0) {
    return 0;
  } else {
    let terms = 0;
    for (const value of joint.values()) terms -= 2 * value * value;
    for (const value of leftTotals.values()) terms += value * value;
    for (const value of rightTotals.values()) terms += value * value;
    return Math.max(0, terms / (total * total));
  }
}

/** One labeling's loss against another, for a loss kind. */
export function lossBetween(
  lossKind: LossKind,
  left: ArrayLike<number>,
  right: ArrayLike<number>,
  weights: ArrayLike<number>,
): number {
  return lossKind === "pairs"
    ? pairDisagreement(left, right, weights)
    : variationOfInformation(left, right, weights);
}

/** Mean VI of one labeling against several, each with a weight. */
export function meanVariationOfInformation(
  grouping: ArrayLike<number>,
  answers: readonly { labels: ArrayLike<number>; multiplicity: number }[],
  weights: ArrayLike<number>,
): number {
  let sum = 0;
  let count = 0;
  for (const answer of answers) {
    sum +=
      answer.multiplicity *
      variationOfInformation(grouping, answer.labels, weights);
    count += answer.multiplicity;
  }
  return count > 0 ? sum / count : 0;
}
