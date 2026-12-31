import type { AnswerIndex } from "./answer-index";
import type { KernelProduct } from "./positions";
import type { Scorer } from "./scorer";
import type { LossKind } from "./summary";

/**
 * The fast method's pair summary in factor form, for maps too big for the
 * dense one: `S = sum_col weight_col x_col x_col^T`, one column per answer
 * and group, with `x_col[i]` 1 for a piece in that group and 0 otherwise, and
 * `weight_col` the group's surprisal `log2(1 / P_g)` (or 1 for the `pairs`
 * loss) times the answer's share of the sample. Column `col` of answer `a` and
 * group `g` is `a * labelStride + g`.
 */
export function columnWeights(
  index: AnswerIndex,
  pieceShares: ArrayLike<number>,
  lossKind: LossKind,
): Float64Array {
  const stride = index.labelStride;
  const groupShares = new Float64Array(index.answerCount * stride);
  const covered = new Float64Array(index.answerCount);
  for (let piece = 0; piece < index.pieceCount; piece++) {
    const share = pieceShares[piece];
    for (
      let entry = index.entryStart[piece];
      entry < index.entryStart[piece + 1];
      entry++
    ) {
      const answer = index.entryAnswer[entry];
      groupShares[answer * stride + index.entryLabel[entry]] += share;
      covered[answer] += share;
    }
  }
  let totalMultiplicity = 0;
  for (const multiplicity of index.multiplicity) {
    totalMultiplicity += multiplicity;
  }
  return groupShares.map((share, column) => {
    const answer = Math.floor(column / stride);
    if (share <= 0 || covered[answer] <= 0) {
      return 0;
    } else {
      const value =
        lossKind === "pairs" ? 1 : -Math.log2(share / covered[answer]);
      return (value * index.multiplicity[answer]) / totalMultiplicity;
    }
  });
}

/**
 * `S v` for a block of vectors, with `S` in factor form: answer by answer,
 * the block's inner products with each of its columns, then those back to
 * the column's pieces. Twice the index's entries times the block, never n^2.
 * With `answerLimit`, only the first that many answers are read: `S` up to
 * scale, from fewer answers.
 */
export function factorProduct(
  index: AnswerIndex,
  weights: Float64Array,
  answerLimit = index.answerCount,
): KernelProduct {
  const { pieceCount, entryStart, entryAnswer } = index;
  const answerCount = Math.min(answerLimit, index.answerCount);
  const stride = index.labelStride;
  // The entries again, answer by answer, so one answer's columns stay in
  // cache while its pieces stream past.
  const answerStart = new Int32Array(answerCount + 1);
  for (const answer of entryAnswer) {
    if (answer < answerCount) answerStart[answer + 1]++;
  }
  for (let answer = 0; answer < answerCount; answer++) {
    answerStart[answer + 1] += answerStart[answer];
  }
  const cursor = answerStart.slice(0, answerCount);
  const used = answerStart[answerCount];
  const piecesInOrder = new Int32Array(used);
  const labelsInOrder = new Int8Array(used);
  for (let piece = 0; piece < pieceCount; piece++) {
    for (
      let entry = entryStart[piece];
      entry < entryStart[piece + 1];
      entry++
    ) {
      if (entryAnswer[entry] >= answerCount) continue;
      const slot = cursor[entryAnswer[entry]]++;
      piecesInOrder[slot] = piece;
      labelsInOrder[slot] = index.entryLabel[entry];
    }
  }
  return (input, output, block) => {
    const sums = new Float64Array(stride * block);
    output.fill(0);
    for (let answer = 0; answer < answerCount; answer++) {
      sums.fill(0);
      const first = answerStart[answer];
      const end = answerStart[answer + 1];
      for (let slot = first; slot < end; slot++) {
        const base = piecesInOrder[slot] * block;
        const sumBase = labelsInOrder[slot] * block;
        for (let vector = 0; vector < block; vector++) {
          sums[sumBase + vector] += input[base + vector];
        }
      }
      for (let label = 0; label < stride; label++) {
        const weight = weights[answer * stride + label];
        for (let vector = 0; vector < block; vector++) {
          sums[label * block + vector] *= weight;
        }
      }
      for (let slot = first; slot < end; slot++) {
        const base = piecesInOrder[slot] * block;
        const sumBase = labelsInOrder[slot] * block;
        for (let vector = 0; vector < block; vector++) {
          output[base + vector] += sums[sumBase + vector];
        }
      }
    }
  };
}

/**
 * The fast method's scorer on the summary in factor form (see
 * `columnWeights`): the same loss as `SummaryScorer`,
 *
 * `loss = sum_i p_i S_ii - sum_h (1 / P_h) sum_{i, j in h} p_i p_j S_ij`,
 *
 * without the n-by-n matrix. Per candidate group `h` it keeps the group's
 * mass in each column, `M_h[col] = sum_{i in h} p_i x_col[i]`, so that
 * `sum_{i, j in h} p_i p_j S_ij = sum_col weight_col M_h[col]^2`. Pricing a
 * piece's move reads its columns' masses, O(answers); applying it updates
 * them, also O(answers).
 */
export class FactorScorer implements Scorer {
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
  /** `sum_i p_i S_ii`: the loss of every piece alone. */
  readonly trace: number;

  private readonly index: AnswerIndex;
  private readonly weights: Float64Array;
  private readonly pieceShares: Float64Array;
  // S_ii per piece.
  private readonly diagonal: Float64Array;
  // mass[col * groupCount + h]: M_h[col].
  private readonly mass: Float64Array;
  // within[h]: sum_col weight_col M_h[col]^2.
  private readonly within: Float64Array;
  private readonly groupShares: Float64Array;
  // dots[h]: sum over the piece's columns of weight_col x_col[i] M_h[col].
  private readonly dots: Float64Array;

  /**
   * Set up for `groupCount` groups over indexed answers, their column
   * weights and the piece shares those were worked out with; call `load` next.
   */
  constructor(
    index: AnswerIndex,
    weights: Float64Array,
    pieceShares: Float64Array,
    groupCount: number,
  ) {
    this.index = index;
    this.weights = weights;
    this.pieceShares = pieceShares;
    this.groupCount = groupCount;
    this.pieceCount = index.pieceCount;
    this.labels = new Int8Array(this.pieceCount);
    this.groupSizes = new Int32Array(groupCount);
    const stride = index.labelStride;
    this.diagonal = new Float64Array(this.pieceCount);
    let trace = 0;
    for (let piece = 0; piece < this.pieceCount; piece++) {
      let sum = 0;
      for (
        let entry = index.entryStart[piece];
        entry < index.entryStart[piece + 1];
        entry++
      ) {
        sum +=
          weights[index.entryAnswer[entry] * stride + index.entryLabel[entry]];
      }
      this.diagonal[piece] = sum;
      trace += pieceShares[piece] * sum;
    }
    this.trace = trace;
    this.mass = new Float64Array(index.answerCount * stride * groupCount);
    this.within = new Float64Array(groupCount);
    this.groupShares = new Float64Array(groupCount);
    this.dots = new Float64Array(groupCount);
  }

  /** Replace the grouping wholesale (labels below `groupCount`) and recount. */
  load(labels: ArrayLike<number>): void {
    this.labels.set(labels);
    const index = this.index;
    const stride = index.labelStride;
    const groups = this.groupCount;
    const mass = this.mass;
    mass.fill(0);
    for (let piece = 0; piece < this.pieceCount; piece++) {
      const group = this.labels[piece];
      const share = this.pieceShares[piece];
      for (
        let entry = index.entryStart[piece];
        entry < index.entryStart[piece + 1];
        entry++
      ) {
        const column =
          index.entryAnswer[entry] * stride + index.entryLabel[entry];
        mass[column * groups + group] += share;
      }
    }
    this.recompute();
  }

  /** Recount the group totals from the column masses. */
  recompute(): void {
    const groups = this.groupCount;
    this.within.fill(0);
    this.groupShares.fill(0);
    this.groupSizes.fill(0);
    for (let piece = 0; piece < this.pieceCount; piece++) {
      const group = this.labels[piece];
      this.groupSizes[group]++;
      this.groupShares[group] += this.pieceShares[piece];
    }
    const columnCount = this.weights.length;
    for (let column = 0; column < columnCount; column++) {
      const weight = this.weights[column];
      if (weight === 0) continue;
      const base = column * groups;
      for (let group = 0; group < groups; group++) {
        const value = this.mass[base + group];
        this.within[group] += weight * value * value;
      }
    }
  }

  /** The loss, in bits (a chance for the `pairs` loss). */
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

  /** Fill `dots` for `piece`: its columns' masses in every group, weighted. */
  private fillDots(piece: number): void {
    const index = this.index;
    const stride = index.labelStride;
    const groups = this.groupCount;
    const weights = this.weights;
    const mass = this.mass;
    const dots = this.dots;
    dots.fill(0);
    const end = index.entryStart[piece + 1];
    for (let entry = index.entryStart[piece]; entry < end; entry++) {
      const column =
        index.entryAnswer[entry] * stride + index.entryLabel[entry];
      const factor = weights[column];
      const base = column * groups;
      for (let group = 0; group < groups; group++) {
        dots[group] += factor * mass[base + group];
      }
    }
  }

  /** The change in loss from moving `piece` to `target`, given `dots`. */
  private deltaFromDots(piece: number, target: number): number {
    const source = this.labels[piece];
    const share = this.pieceShares[piece];
    const self = share * share * this.diagonal[piece];
    const sourceShare = this.groupShares[source];
    const targetShare = this.groupShares[target];
    const sourceWithin = this.within[source];
    const targetWithin = this.within[target];
    const sourceAfter =
      sourceShare - share > 0
        ? (sourceWithin - 2 * share * this.dots[source] + self) /
          (sourceShare - share)
        : 0;
    const targetAfter =
      (targetWithin + 2 * share * this.dots[target] + self) /
      (targetShare + share);
    const before =
      (sourceShare > 0 ? sourceWithin / sourceShare : 0) +
      (targetShare > 0 ? targetWithin / targetShare : 0);
    return before - sourceAfter - targetAfter;
  }

  /** Change in loss (bits) if `piece` moved to `target`. */
  moveDelta(piece: number, target: number): number {
    if (this.labels[piece] === target) return 0;
    this.fillDots(piece);
    return this.deltaFromDots(piece, target);
  }

  /**
   * The move of `piece` that lowers the loss most, to any group or only to
   * those `allowed` marks, below `threshold` bits.
   */
  bestMove(piece: number, threshold: number, allowed?: Uint8Array): number {
    const source = this.labels[piece];
    this.fillDots(piece);
    let bestTarget = -1;
    let bestDelta = threshold;
    for (let target = 0; target < this.groupCount; target++) {
      if (target === source || (allowed && !allowed[target])) continue;
      const delta = this.deltaFromDots(piece, target);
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
    const index = this.index;
    const stride = index.labelStride;
    const groups = this.groupCount;
    const weights = this.weights;
    const mass = this.mass;
    const share = this.pieceShares[piece];
    const self = share * share * this.diagonal[piece];
    let sourceDot = 0;
    let targetDot = 0;
    const end = index.entryStart[piece + 1];
    for (let entry = index.entryStart[piece]; entry < end; entry++) {
      const column =
        index.entryAnswer[entry] * stride + index.entryLabel[entry];
      const weight = weights[column];
      const sourceCell = column * groups + source;
      const targetCell = column * groups + target;
      sourceDot += weight * mass[sourceCell];
      targetDot += weight * mass[targetCell];
      mass[sourceCell] -= share;
      mass[targetCell] += share;
    }
    this.within[source] += self - 2 * share * sourceDot;
    this.within[target] += self + 2 * share * targetDot;
    this.groupShares[source] -= share;
    this.groupShares[target] += share;
    this.labels[piece] = target;
    this.groupSizes[source]--;
    this.groupSizes[target]++;
  }
}
