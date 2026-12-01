/** `x ln x`, with its limit 0 at 0 (and for rounding error just below it). */
export function xlogx(value: number): number {
  return value > 0 ? value * Math.log(value) : 0;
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
