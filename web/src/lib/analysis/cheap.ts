import type { Scorer } from "./scorer";

/**
 * The cheap method's scorer: a k-grouping's loss read off the pair summary
 * alone, so scoring and search cost the same however many answers there are.
 *
 * With `S` the summary's mean (bits per pair), `p_i` the piece shares, `P_h`
 * the grouping's group shares and `m_h = sum_{i in h} p_i S_i.`:
 *
 * `loss = sum_i p_i S_ii - sum_h (1 / P_h) sum_{i, j in h} p_i p_j S_ij`
 *
 * For one answer `A` this is `sum_h P_h sum_g q(g|h) (1 - q(g|h)) log2(1 /
 * p_g)`, with `q(g|h)` the share of the grouping's group `h` that `A` puts in
 * its group `g`: pick a piece and a partner from the same candidate group;
 * the loss is the chance the answer separates them, each separation charged
 * the information of the answer's group it breaks. It is zero exactly when
 * every candidate group sits inside one of the answer's groups, and the first
 * term is the answers' mean entropy, so the loss is never negative.
 *
 * Why it fits the job:
 * - It is weighted kernel k-means on the summary (which is a sum of
 *   positive semidefinite matrices, so a valid kernel): the loss is the
 *   weighted spread of each group around its own center in the space where
 *   pieces people group together sit close. Merging two groups never lowers
 *   it, so with k fixed it never rewards lumping pieces together.
 * - Each `|m_h|^2 / P_h` is a perspective of a convex function, so the second
 *   term is convex in how a set of alike pieces is divided between groups and
 *   the loss is concave: moving all of them together always beats splitting
 *   them. In a clean two-camp case it picks one camp's cut whole, never a
 *   line partway between the two.
 * - It uses every answer, whatever its number of colors: a 2-color answer
 *   still says which pairs belong apart, which the 3- and 4-group results use.
 *
 * With the `pairs` loss kind the summary counts each pair together as 1, so
 * the same formula gives the chance that the answer separates the two pieces,
 * every separation charged the same; the reasons above still hold.
 *
 * A move updates the per-piece group sums in O(pieces); pricing one is O(1).
 */
export class SummaryScorer implements Scorer {
  /** Number of groups. */
  readonly groupCount: number;
  /** Number of pieces. */
  readonly pieceCount: number;
  /** Group per piece. Read it; change it only through the methods. */
  readonly labels: Int8Array;
  /** Pieces per group, kept so no move empties a group. */
  readonly groupSizes: Int32Array;
  /** The delta of the move `bestMove` last returned, in bits. */
  lastBestDelta = 0;
  /** The answers' mean entropy, in bits: the loss of every piece alone. */
  readonly trace: number;

  private readonly matrix: Float64Array;
  private readonly pieceShares: Float64Array;
  private readonly diagonal: Float64Array;
  // sums[i * k + h]: sum over j in h of p_j S_ij.
  private readonly sums: Float64Array;
  // within[h]: sum over i, j in h of p_i p_j S_ij.
  private readonly within: Float64Array;
  private readonly groupShares: Float64Array;

  /**
   * Set up for `groupCount` groups over the summary's mean matrix (see
   * `meanMatrix`) and the piece shares it was folded with; call `load` next.
   */
  constructor(
    matrix: Float64Array,
    pieceShares: Float64Array,
    groupCount: number,
  ) {
    this.groupCount = groupCount;
    this.pieceCount = pieceShares.length;
    this.matrix = matrix;
    this.pieceShares = pieceShares;
    this.labels = new Int8Array(this.pieceCount);
    this.groupSizes = new Int32Array(groupCount);
    this.diagonal = Float64Array.from(
      { length: this.pieceCount },
      (_, piece) => matrix[piece * this.pieceCount + piece],
    );
    let trace = 0;
    for (let piece = 0; piece < this.pieceCount; piece++) {
      trace += pieceShares[piece] * this.diagonal[piece];
    }
    this.trace = trace;
    this.sums = new Float64Array(this.pieceCount * groupCount);
    this.within = new Float64Array(groupCount);
    this.groupShares = new Float64Array(groupCount);
  }

  /** Replace the grouping wholesale (labels below `groupCount`) and recount. */
  load(labels: ArrayLike<number>): void {
    this.labels.set(labels);
    const count = this.pieceCount;
    const groups = this.groupCount;
    const sums = this.sums;
    sums.fill(0);
    for (let row = 0; row < count; row++) {
      const base = row * count;
      const sumBase = row * groups;
      for (let column = 0; column < count; column++) {
        sums[sumBase + this.labels[column]] +=
          this.pieceShares[column] * this.matrix[base + column];
      }
    }
    this.recompute();
  }

  /**
   * Recount the group totals from the per-piece sums, in O(pieces). The sums
   * themselves only ever gain and lose the same terms, so they don't drift
   * enough to need a full recount.
   */
  recompute(): void {
    const count = this.pieceCount;
    const groups = this.groupCount;
    const sums = this.sums;
    this.within.fill(0);
    this.groupShares.fill(0);
    this.groupSizes.fill(0);
    for (let piece = 0; piece < count; piece++) {
      const group = this.labels[piece];
      this.groupSizes[group]++;
      this.groupShares[group] += this.pieceShares[piece];
      this.within[group] +=
        this.pieceShares[piece] * sums[piece * groups + group];
    }
  }

  /** The loss, in bits. */
  score(): number {
    let together = 0;
    for (let group = 0; group < this.groupCount; group++) {
      if (this.groupShares[group] > 0) {
        together += this.within[group] / this.groupShares[group];
      }
    }
    return Math.max(0, this.trace - together);
  }

  /** Whether `piece` may leave its group without emptying it. */
  canMove(piece: number): boolean {
    return this.groupSizes[this.labels[piece]] > 1;
  }

  /** Change in loss (bits) if `piece` moved to `target`. */
  moveDelta(piece: number, target: number): number {
    const source = this.labels[piece];
    if (source === target) return 0;
    const share = this.pieceShares[piece];
    const self = share * share * this.diagonal[piece];
    const base = piece * this.groupCount;
    const sourceShare = this.groupShares[source];
    const targetShare = this.groupShares[target];
    const sourceWithin = this.within[source];
    const targetWithin = this.within[target];
    const sourceAfter =
      (sourceWithin - 2 * share * this.sums[base + source] + self) /
      (sourceShare - share);
    const targetAfter =
      (targetWithin + 2 * share * this.sums[base + target] + self) /
      (targetShare + share);
    const before =
      sourceWithin / sourceShare +
      (targetShare > 0 ? targetWithin / targetShare : 0);
    return before - sourceAfter - targetAfter;
  }

  /**
   * The move of `piece` that lowers the loss most, to any group or only to
   * those `allowed` marks, below `threshold` bits.
   */
  bestMove(piece: number, threshold: number, allowed?: Uint8Array): number {
    const source = this.labels[piece];
    let bestTarget = -1;
    let bestDelta = threshold;
    for (let target = 0; target < this.groupCount; target++) {
      if (target === source || (allowed && !allowed[target])) continue;
      const delta = this.moveDelta(piece, target);
      if (delta < bestDelta) {
        bestDelta = delta;
        bestTarget = target;
      }
    }
    this.lastBestDelta = bestDelta;
    return bestTarget;
  }

  /** Move `piece` to `target`; the delta is recomputed exactly, so it is unused. */
  move(piece: number, target: number, _deltaBits: number): void {
    const source = this.labels[piece];
    if (source === target) return;
    const count = this.pieceCount;
    const groups = this.groupCount;
    const share = this.pieceShares[piece];
    const self = share * share * this.diagonal[piece];
    const base = piece * groups;
    this.within[source] += self - 2 * share * this.sums[base + source];
    this.within[target] += self + 2 * share * this.sums[base + target];
    this.groupShares[source] -= share;
    this.groupShares[target] += share;
    const row = piece * count;
    const sums = this.sums;
    for (let other = 0; other < count; other++) {
      const change = share * this.matrix[row + other];
      sums[other * groups + source] -= change;
      sums[other * groups + target] += change;
    }
    this.labels[piece] = target;
    this.groupSizes[source]--;
    this.groupSizes[target]++;
  }
}
