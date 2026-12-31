/**
 * What a pair of pieces put together is worth, for both methods. With
 * `information` (the default), a pair together in a small group counts more:
 * the cheap method adds the group's surprisal, and the exact method's loss is
 * the variation of information, in bits. With `pairs`, every pair together
 * counts the same: the cheap method adds 1, and the exact method's loss is the
 * chance a pair of pieces drawn by weight is together in one grouping and
 * apart in the other (VI with entropy replaced by `1 - sum p^2`).
 */
export type LossKind = "information" | "pairs";

/** Every loss kind, the default first. */
export const LOSS_KIND_IDS: readonly LossKind[] = ["information", "pairs"];

/**
 * The cheap method's fixed-size summary of every answer on a map: one running
 * total per pair of pieces (upper triangle, diagonal included).
 *
 * An answer adds `log2(W / W_g)` to every pair of pieces it puts in the same
 * group `g`, where `W_g` is that group's weight and `W` the map's. That is
 * the information, in bits, that learning one piece's group gives about
 * where the other is: a pair together in a small group counts for more than
 * a pair together in a big one. The diagonal collects each answer's
 * surprisal for the piece's own group, so its weighted mean is the answers'
 * mean entropy. With the `pairs` loss kind an answer adds 1 instead, so each
 * total counts the answers that put the pair together.
 *
 * Its size is fixed by the map, folding an answer in touches each pair at
 * most once, and the totals never need the answers again.
 */
export interface PairSummary {
  /** Number of pieces. */
  readonly pieceCount: number;
  /** Answers folded in so far. */
  answerCount: number;
  /** Totals, upper triangle row by row: `(i, j)` for `i <= j`. */
  readonly totals: Float64Array;
}

/** Number of entries in the upper triangle of an n-by-n matrix. */
export function triangleSize(pieceCount: number): number {
  return (pieceCount * (pieceCount + 1)) / 2;
}

/** Where row `row` starts in the upper triangle, minus `row` (so add the column). */
function rowOffset(pieceCount: number, row: number): number {
  return row * pieceCount - (row * (row - 1)) / 2 - row;
}

/** An empty summary for a map of `pieceCount` pieces. */
export function emptySummary(pieceCount: number): PairSummary {
  return {
    pieceCount,
    answerCount: 0,
    totals: new Float64Array(triangleSize(pieceCount)),
  };
}

/** Weights scaled to sum to one. */
export function shares(weights: ArrayLike<number>): Float64Array {
  let total = 0;
  for (let index = 0; index < weights.length; index++) total += weights[index];
  return Float64Array.from({ length: weights.length }, (_, index) =>
    total > 0 ? weights[index] / total : 1 / weights.length,
  );
}

/** Each group's surprisal, `log2(W / W_g)`, under the given piece shares. */
export function groupSurprisals(
  labels: ArrayLike<number>,
  pieceShares: ArrayLike<number>,
  labelCount: number,
): Float64Array {
  const groupShares = new Float64Array(labelCount);
  for (let piece = 0; piece < labels.length; piece++) {
    groupShares[labels[piece]] += pieceShares[piece];
  }
  return groupShares.map((share) => (share > 0 ? -Math.log2(share) : 0));
}

/**
 * Fold answers into summaries, one summary per weighting (all of the same
 * map), with `pieceShares[w]` the piece shares for `summaries[w]` and
 * `lossKinds[w]` its loss kind (`information` where absent). Folding
 * the same answers in the same order always gives the same totals, so a
 * summary updated batch by batch equals one rebuilt from scratch.
 */
export function foldAnswers(
  summaries: readonly PairSummary[],
  pieceShares: readonly Float64Array[],
  answers: Iterable<ArrayLike<number>>,
  lossKinds: readonly LossKind[] = [],
): void {
  const pieceCount = summaries[0]?.pieceCount ?? 0;
  const offsets = Float64Array.from({ length: pieceCount }, (_, row) =>
    rowOffset(pieceCount, row),
  );
  for (const labels of answers) {
    if (labels.length !== pieceCount) {
      throw new Error(
        `an answer has ${labels.length} pieces, not ${pieceCount}`,
      );
    }
    let labelCount = 0;
    for (let piece = 0; piece < pieceCount; piece++) {
      labelCount = Math.max(labelCount, labels[piece] + 1);
    }
    const members: number[][] = Array.from({ length: labelCount }, () => []);
    for (let piece = 0; piece < pieceCount; piece++) {
      members[labels[piece]].push(piece);
    }
    summaries.forEach((summary, kind) => {
      const surprisals =
        lossKinds[kind] === "pairs"
          ? new Float64Array(labelCount).fill(1)
          : groupSurprisals(labels, pieceShares[kind], labelCount);
      const totals = summary.totals;
      members.forEach((group, label) => {
        const value = surprisals[label];
        if (value === 0) return;
        for (let first = 0; first < group.length; first++) {
          const base = offsets[group[first]];
          for (let second = first; second < group.length; second++) {
            totals[base + group[second]] += value;
          }
        }
      });
      summary.answerCount++;
    });
  }
}

/**
 * The summary's mean over answers as a full symmetric n-by-n matrix, row
 * major: what the scorer and the positions read.
 */
export function meanMatrix(summary: PairSummary): Float64Array {
  const pieceCount = summary.pieceCount;
  const matrix = new Float64Array(pieceCount * pieceCount);
  const scale = summary.answerCount > 0 ? 1 / summary.answerCount : 0;
  let entry = 0;
  for (let row = 0; row < pieceCount; row++) {
    for (let column = row; column < pieceCount; column++) {
      const value = summary.totals[entry++] * scale;
      matrix[row * pieceCount + column] = value;
      matrix[column * pieceCount + row] = value;
    }
  }
  return matrix;
}
