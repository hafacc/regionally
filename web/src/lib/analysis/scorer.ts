import type { LossKind } from "./summary";

/**
 * A k-grouping of a map's pieces and its loss, kept current under
 * single-piece moves. Both methods' scorers implement it, so search and
 * sampling work on either.
 */
export interface Scorer {
  /** Number of groups. */
  readonly groupCount: number;
  /** Number of pieces. */
  readonly pieceCount: number;
  /** Group per piece. Read it; change it only through the methods. */
  readonly labels: Int8Array;
  /** Pieces per group, kept so no move empties a group. */
  readonly groupSizes: Int32Array;
  /** The delta of the move `bestMove` last returned, in bits. */
  readonly lastBestDelta: number;
  /** Replace the grouping wholesale (labels below `groupCount`) and recount. */
  load(labels: ArrayLike<number>): void;
  /** Recount from the labels, clearing any drift from incremental updates. */
  recompute(): void;
  /** The grouping's loss: bits for the `information` loss, a chance for `pairs`. */
  score(): number;
  /** Whether `piece` may leave its group without emptying it. */
  canMove(piece: number): boolean;
  /** Change in loss (bits) if `piece` moved to `target`. */
  moveDelta(piece: number, target: number): number;
  /**
   * The move of `piece` that lowers the loss most. Returns the target, or -1
   * if no move's delta is below `threshold` bits, and leaves its delta in
   * `lastBestDelta`.
   */
  bestMove(piece: number, threshold: number): number;
  /** Move `piece` to `target`, given the delta `moveDelta` returned for it. */
  move(piece: number, target: number, deltaBits: number): void;
}

/** One answer as the exact method sees it: a label per piece of the map. */
export interface ProblemAnswer {
  /** Group per piece. */
  labels: Int8Array;
  /** How many identical answers this one stands for. */
  multiplicity: number;
}

/** Everything the exact loss depends on, for one map and one weighting. */
export interface Problem {
  /** Weight per piece of the map (count, land area or population). */
  weights: Float64Array;
  /** The answers, deduplicated. */
  answers: readonly ProblemAnswer[];
}

/** A problem indexed for fast scoring; build once, share across scorers. */
export interface PreparedProblem {
  /** Which loss it scores. */
  readonly lossKind: LossKind;
  /** Number of pieces. */
  readonly pieceCount: number;
  /** Number of (deduplicated) answers. */
  readonly answerCount: number;
  /** Weights as whole units (see `integerWeights`). */
  readonly weights: Int32Array;
  /**
   * The cell function for every whole x up to the total weight: `x ln x`
   * for the `information` loss, `x^2` for `pairs`.
   */
  readonly cellTable: Float64Array;
  /** What the summed cells are divided by to give the loss: `ln 2` for bits, or 1. */
  readonly lossDivisor: number;
  /** One more than the largest answer label. */
  readonly labelStride: number;
  /** Where each piece's answer entries start; one past the end at the end. */
  readonly entryStart: Int32Array;
  /** Answer of each entry. */
  readonly entryAnswer: Int32Array;
  /** That answer's label for the piece of each entry. */
  readonly entryLabel: Int8Array;
  /**
   * Multiplicity share over the answer's total weight (`information`) or its
   * square (`pairs`).
   */
  readonly answerFactor: Float64Array;
  /** Sum of the cell function over each answer's own group weights. */
  readonly answerConstant: Float64Array;
}

/** Total weight non-count weightings are rounded to, in whole units. */
export const WEIGHT_UNITS = 1 << 18;

/**
 * Weights as whole units, so every contingency cell is an integer and x ln x
 * is a table lookup. Equal weights (piece count) stay exactly 1 each; any
 * other weighting is scaled to `WEIGHT_UNITS` in total and rounded, with every
 * piece worth at least one unit. Both losses only depend on weight ratios, so
 * the scale is free; the rounding moves a piece's share by under half a unit.
 */
export function integerWeights(weights: ArrayLike<number>): Int32Array {
  const first = weights[0];
  let allEqual = true;
  let total = 0;
  for (let index = 0; index < weights.length; index++) {
    total += weights[index];
    if (weights[index] !== first) allEqual = false;
  }
  if (allEqual || total <= 0) {
    return new Int32Array(weights.length).fill(1);
  } else {
    const scale = WEIGHT_UNITS / total;
    return Int32Array.from({ length: weights.length }, (_, index) =>
      Math.max(1, Math.round(weights[index] * scale)),
    );
  }
}

/**
 * Index a problem by piece, so a move touches only the answers covering it,
 * for the `information` loss (VI, the default) or the `pairs` loss.
 */
export function prepareProblem(
  problem: Problem,
  lossKind: LossKind = "information",
): PreparedProblem {
  const pieceCount = problem.weights.length;
  const weights = integerWeights(problem.weights);
  let totalWeight = 0;
  for (const weight of weights) totalWeight += weight;
  const cellTable = new Float64Array(totalWeight + 1);
  for (let value = 1; value <= totalWeight; value++) {
    cellTable[value] =
      lossKind === "pairs" ? value * value : value * Math.log(value);
  }
  const answerCount = problem.answers.length;
  let maxLabel = 0;
  const entryStart = new Int32Array(pieceCount + 1);
  for (const answer of problem.answers) {
    for (let piece = 0; piece < pieceCount; piece++) {
      const label = answer.labels[piece];
      if (label >= 0) {
        entryStart[piece + 1]++;
        if (label > maxLabel) maxLabel = label;
      }
    }
  }
  const labelStride = maxLabel + 1;
  for (let piece = 0; piece < pieceCount; piece++) {
    entryStart[piece + 1] += entryStart[piece];
  }
  const entryCount = entryStart[pieceCount];
  const entryAnswer = new Int32Array(entryCount);
  const entryLabel = new Int8Array(entryCount);
  const cursor = entryStart.slice(0, pieceCount);
  let totalMultiplicity = 0;
  for (const answer of problem.answers)
    totalMultiplicity += answer.multiplicity;
  const answerFactor = new Float64Array(answerCount);
  const answerConstant = new Float64Array(answerCount);
  problem.answers.forEach((answer, answerIndex) => {
    let answerWeight = 0;
    const labelWeights = new Int32Array(labelStride);
    for (let piece = 0; piece < pieceCount; piece++) {
      const label = answer.labels[piece];
      if (label >= 0) {
        const entry = cursor[piece]++;
        entryAnswer[entry] = answerIndex;
        entryLabel[entry] = label;
        answerWeight += weights[piece];
        labelWeights[label] += weights[piece];
      }
    }
    let constant = 0;
    for (const value of labelWeights) constant += cellTable[value];
    answerConstant[answerIndex] = constant;
    const normalizer =
      lossKind === "pairs" ? answerWeight * answerWeight : answerWeight;
    answerFactor[answerIndex] =
      answerWeight > 0
        ? answer.multiplicity / totalMultiplicity / normalizer
        : 0;
  });
  return {
    lossKind,
    pieceCount,
    answerCount,
    weights,
    cellTable,
    lossDivisor: lossKind === "pairs" ? 1 : Math.LN2,
    labelStride,
    entryStart,
    entryAnswer,
    entryLabel,
    answerFactor,
    answerConstant,
  };
}

/**
 * The exact method's scorer: a k-grouping's loss is its mean variation of
 * information (VI) against every answer used, updated in O(answers) per
 * single-piece move from the contingency counts.
 *
 * Per answer `a`, with `n` the joint weights, `m` the grouping's group weights
 * over the answer's pieces and `c` the answer's own group weights:
 * `VI_a = (sum c ln c + sum m ln m - 2 sum n ln n) / W_a`. Only the `n` and `m`
 * cells of the two groups a piece moves between change. The `pairs` loss is
 * the same with `x ln x` replaced by `x^2` and `W_a` by `W_a^2`: the weighted
 * pair-disagreement (Mirkin) distance.
 */
export class ExactScorer implements Scorer {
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

  private readonly weights: Int32Array;
  private readonly table: Float64Array;
  private readonly lossDivisor: number;
  private readonly answerCount: number;
  private readonly labelStride: number;
  private readonly entryStart: Int32Array;
  private readonly entryAnswer: Int32Array;
  private readonly entryLabel: Int8Array;
  private readonly answerFactor: Float64Array;
  private readonly answerConstant: Float64Array;
  private readonly joint: Int32Array;
  private readonly marginal: Int32Array;
  private readonly targetDeltas: Float64Array;
  // The score before dividing by `lossDivisor`: nats for VI.
  private cellTotal = 0;

  /** Set up for `groupCount` groups; call `load` before anything else. */
  constructor(prepared: PreparedProblem, groupCount: number) {
    this.groupCount = groupCount;
    this.pieceCount = prepared.pieceCount;
    this.weights = prepared.weights;
    this.table = prepared.cellTable;
    this.lossDivisor = prepared.lossDivisor;
    this.answerCount = prepared.answerCount;
    this.labelStride = prepared.labelStride;
    this.entryStart = prepared.entryStart;
    this.entryAnswer = prepared.entryAnswer;
    this.entryLabel = prepared.entryLabel;
    this.answerFactor = prepared.answerFactor;
    this.answerConstant = prepared.answerConstant;
    this.labels = new Int8Array(this.pieceCount);
    this.groupSizes = new Int32Array(groupCount);
    this.joint = new Int32Array(
      this.answerCount * groupCount * this.labelStride,
    );
    this.marginal = new Int32Array(this.answerCount * groupCount);
    this.targetDeltas = new Float64Array(groupCount);
  }

  /** Replace the grouping wholesale (labels below `groupCount`) and recount. */
  load(labels: ArrayLike<number>): void {
    this.labels.set(labels);
    this.recompute();
  }

  /** Recompute counts and score from the labels. */
  recompute(): void {
    this.joint.fill(0);
    this.marginal.fill(0);
    this.groupSizes.fill(0);
    for (let piece = 0; piece < this.pieceCount; piece++) {
      const group = this.labels[piece];
      const weight = this.weights[piece];
      this.groupSizes[group]++;
      for (
        let entry = this.entryStart[piece];
        entry < this.entryStart[piece + 1];
        entry++
      ) {
        const row = this.entryAnswer[entry] * this.groupCount + group;
        this.joint[row * this.labelStride + this.entryLabel[entry]] += weight;
        this.marginal[row] += weight;
      }
    }
    let total = 0;
    for (let answer = 0; answer < this.answerCount; answer++) {
      let terms = this.answerConstant[answer];
      for (let group = 0; group < this.groupCount; group++) {
        const row = answer * this.groupCount + group;
        terms += this.table[this.marginal[row]];
        for (let label = 0; label < this.labelStride; label++) {
          terms -= 2 * this.table[this.joint[row * this.labelStride + label]];
        }
      }
      total += this.answerFactor[answer] * terms;
    }
    this.cellTotal = total;
  }

  /** Mean VI against the answers, in bits, or mean pair disagreement. */
  score(): number {
    return Math.max(0, this.cellTotal / this.lossDivisor);
  }

  /** Whether `piece` may leave its group without emptying it. */
  canMove(piece: number): boolean {
    return this.groupSizes[this.labels[piece]] > 1;
  }

  /** Change in score (bits) if `piece` moved to `target`. */
  moveDelta(piece: number, target: number): number {
    const source = this.labels[piece];
    if (source === target) return 0;
    const weight = this.weights[piece];
    const stride = this.labelStride;
    const groups = this.groupCount;
    const joint = this.joint;
    const marginal = this.marginal;
    const table = this.table;
    const factors = this.answerFactor;
    const answers = this.entryAnswer;
    const labels = this.entryLabel;
    const end = this.entryStart[piece + 1];
    let total = 0;
    for (let entry = this.entryStart[piece]; entry < end; entry++) {
      const answer = answers[entry];
      const sourceRow = answer * groups + source;
      const targetRow = answer * groups + target;
      const sourceCell = joint[sourceRow * stride + labels[entry]];
      const targetCell = joint[targetRow * stride + labels[entry]];
      const sourceMarginal = marginal[sourceRow];
      const targetMarginal = marginal[targetRow];
      total +=
        factors[answer] *
        (2 *
          (table[sourceCell] -
            table[sourceCell - weight] +
            table[targetCell] -
            table[targetCell + weight]) +
          table[sourceMarginal - weight] -
          table[sourceMarginal] +
          table[targetMarginal + weight] -
          table[targetMarginal]);
    }
    return total / this.lossDivisor;
  }

  /**
   * The move of `piece` that lowers the score most, pricing every target in
   * one pass. Returns the target, or -1 if no move's delta is below
   * `threshold` bits, and leaves its delta in `lastBestDelta`.
   */
  bestMove(piece: number, threshold: number): number {
    const source = this.labels[piece];
    const weight = this.weights[piece];
    const stride = this.labelStride;
    const groups = this.groupCount;
    const joint = this.joint;
    const marginal = this.marginal;
    const table = this.table;
    const deltas = this.targetDeltas;
    deltas.fill(0);
    for (
      let entry = this.entryStart[piece];
      entry < this.entryStart[piece + 1];
      entry++
    ) {
      const answer = this.entryAnswer[entry];
      const label = this.entryLabel[entry];
      const factor = this.answerFactor[answer];
      const rowBase = answer * groups;
      const sourceCell = joint[(rowBase + source) * stride + label];
      const sourceMarginal = marginal[rowBase + source];
      const leaving =
        2 * (table[sourceCell] - table[sourceCell - weight]) +
        table[sourceMarginal - weight] -
        table[sourceMarginal];
      for (let target = 0; target < groups; target++) {
        if (target === source) continue;
        const targetCell = joint[(rowBase + target) * stride + label];
        const targetMarginal = marginal[rowBase + target];
        const arriving =
          2 * (table[targetCell] - table[targetCell + weight]) +
          table[targetMarginal + weight] -
          table[targetMarginal];
        deltas[target] += factor * (leaving + arriving);
      }
    }
    let bestTarget = -1;
    let bestDelta = threshold;
    for (let target = 0; target < groups; target++) {
      if (target === source) continue;
      const delta = deltas[target] / this.lossDivisor;
      if (delta < bestDelta) {
        bestDelta = delta;
        bestTarget = target;
      }
    }
    this.lastBestDelta = bestDelta;
    return bestTarget;
  }

  /** Move `piece` to `target`, given the delta `moveDelta` returned for it. */
  move(piece: number, target: number, deltaBits: number): void {
    const source = this.labels[piece];
    if (source === target) return;
    const weight = this.weights[piece];
    const stride = this.labelStride;
    const groups = this.groupCount;
    for (
      let entry = this.entryStart[piece];
      entry < this.entryStart[piece + 1];
      entry++
    ) {
      const answer = this.entryAnswer[entry];
      const label = this.entryLabel[entry];
      const sourceRow = answer * groups + source;
      const targetRow = answer * groups + target;
      this.joint[sourceRow * stride + label] -= weight;
      this.joint[targetRow * stride + label] += weight;
      this.marginal[sourceRow] -= weight;
      this.marginal[targetRow] += weight;
    }
    this.labels[piece] = target;
    this.groupSizes[source]--;
    this.groupSizes[target]++;
    this.cellTotal += deltaBits * this.lossDivisor;
  }
}
