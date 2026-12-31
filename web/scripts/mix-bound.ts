import type { MixProblem } from "../src/lib/analysis/point-consensus";

/**
 * A number no map of `groupCount` colors has a lower mean absolute loss than,
 * against answers that each count once, for telling how good a found map is.
 *
 * The loss adds up, over every two places, the mean gap between the map's
 * shared mix there (`sharedMix`) and the answers', and that gap is least at
 * the answers' median. So the medians' gaps alone are a bound, though maybe no
 * map has all those mixes at once. One thing any map must do raises it: with
 * k colors, two random places share at least 1/k of their mix on average, as
 * `Σ_c min(f_c(y), f_c(z)) ≥ Σ_c f_c(y) f_c(z)`, whose average is
 * `Σ_c (∫ f_c)² ≥ 1/k`. For any `reward` of 0 or more, then, the least of
 * `gap − reward · mix` at each pair, summed, plus `reward / k`, is a bound
 * too. That least is at one of the answers' values, the same rank for every
 * pair, so trying each rank's rewards finds the highest such bound.
 */
export function mixBound(problem: MixProblem, groupCount: number): number {
  const { weights, rowCount, mixes, sums, weighted } = problem;
  if (weighted) throw new Error("every answer must count once");
  let withSelf = 0;
  const pairWeights: number[] = [];
  weights.forEach((weight, first) => {
    withSelf += weight * weight;
    for (const other of weights.subarray(first + 1))
      pairWeights.push(2 * weight * other);
  });
  let highest = 0;
  for (let rank = Math.ceil(rowCount / 2) - 1; rank < rowCount; rank++) {
    // The gaps, and how much is shared, with each pair at its `rank`-th value.
    let gaps = 0;
    let shared = withSelf;
    pairWeights.forEach((pairWeight, pair) => {
      const from = pair * rowCount;
      const mix = mixes[from + rank];
      const below = rank > 0 ? sums[from + rank - 1] : 0;
      const above = sums[from + rowCount - 1] - below;
      gaps +=
        (pairWeight * (mix * (2 * rank - rowCount) + above - below)) / rowCount;
      shared += pairWeight * mix;
    });
    // The rewards for which this rank is every pair's least.
    for (const slope of [2 * rank - rowCount, 2 * (rank + 1) - rowCount]) {
      const reward = Math.max(0, slope / rowCount);
      highest = Math.max(highest, gaps + reward * (1 / groupCount - shared));
    }
  }
  return highest;
}
