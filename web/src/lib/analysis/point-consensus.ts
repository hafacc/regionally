import { gridCounts } from "../field";
import { cellCenter, type LandGrid } from "../land-grid";
import { MAX_COLORS } from "../maps";
import { type MapPoint, PART_IDS, partAt } from "../points";
import { type Random, randomInt, seededRandom } from "./random";
import { matchOverlaps } from "./search";

/** The side of the cells the consensus reads the answers on, in map units. */
export const CONSENSUS_SPACING = 16;

/**
 * How much land an Alaska cell stands for against one of the lower 48 or
 * Hawaii: the map draws Alaska at 0.35 of their scale.
 */
export const ALASKA_AREA = 1 / 0.35 ** 2;

/** The land cells of a grid that the consensus reads, each weighted by the land it stands for. */
export interface Spots {
  /** The grid they are cells of. */
  grid: LandGrid;
  /** Each spot's cell. */
  cells: Int32Array;
  /** Each spot's part, as its index in `PART_IDS`. */
  parts: Uint8Array;
  /** Each spot's share of all the land, summing to 1. */
  weights: Float64Array;
  /** Each cell's spot, or -1 off the land. */
  spotOf: Int32Array;
}

/** The land cells of `grid` as spots, Alaska's weighted by `ALASKA_AREA`. */
export function landSpots(grid: LandGrid): Spots {
  const cells = Int32Array.from(grid.landCells.flatMap((part) => [...part]));
  const parts = new Uint8Array(cells.length);
  const weights = new Float64Array(cells.length);
  const spotOf = new Int32Array(grid.columns * grid.rows).fill(-1);
  let spot = 0;
  let total = 0;
  grid.landCells.forEach((partCells, part) => {
    const weight = PART_IDS[part] === "alaska" ? ALASKA_AREA : 1;
    for (const cell of partCells) {
      parts[spot] = part;
      weights[spot] = weight;
      spotOf[cell] = spot;
      total += weight;
      spot++;
    }
  });
  for (let index = 0; index < weights.length; index++) weights[index] /= total;
  return { grid, cells, parts, weights, spotOf };
}

const countsScratch = new WeakMap<LandGrid, Int32Array>();

/**
 * Each spot's shares of the colors a points map gives it, as `gridShares`
 * does, `MAX_COLORS` per spot, written into `into` when given.
 */
export function spotShares(
  spots: Spots,
  points: readonly MapPoint[],
  into: Float64Array = new Float64Array(spots.cells.length * MAX_COLORS),
): Float64Array {
  const { grid, cells, parts } = spots;
  let counts = countsScratch.get(grid);
  if (!counts) {
    counts = new Int32Array(grid.columns * grid.rows * MAX_COLORS);
    countsScratch.set(grid, counts);
  }
  gridCounts(grid, points, counts);
  const pointParts = points.map((point) =>
    PART_IDS.indexOf(partAt(point.x, point.y)),
  );
  for (let spot = 0; spot < cells.length; spot++) {
    const from = cells[spot] * MAX_COLORS;
    const base = spot * MAX_COLORS;
    let total = 0;
    for (let color = 0; color < MAX_COLORS; color++)
      total += counts[from + color];
    if (total > 0) {
      for (let color = 0; color < MAX_COLORS; color++)
        into[base + color] = counts[from + color] / total;
    } else {
      // On a point: no land is nearer the spot than to it.
      into.fill(0, base, base + MAX_COLORS);
      const [x, y] = cellCenter(grid, cells[spot]);
      let closest = -1;
      let closestDistance = Number.POSITIVE_INFINITY;
      for (const [index, point] of points.entries()) {
        if (pointParts[index] !== parts[spot]) continue;
        const distance = (point.x - x) ** 2 + (point.y - y) ** 2;
        if (distance < closestDistance) {
          closestDistance = distance;
          closest = point.color;
        }
      }
      if (closest >= 0) into[base + closest] = 1;
    }
  }
  return into;
}

/**
 * `∫ left_h right_c dμ` for every pair of colors, `MAX_COLORS` by
 * `MAX_COLORS`, from two maps' shares at each spot (`MAX_COLORS` per spot).
 */
export function overlaps(
  weights: ArrayLike<number>,
  left: ArrayLike<number>,
  right: ArrayLike<number>,
): Float64Array {
  const table = new Float64Array(MAX_COLORS * MAX_COLORS);
  for (let spot = 0; spot < weights.length; spot++) {
    const weight = weights[spot];
    const leftBase = spot * MAX_COLORS;
    for (let leftColor = 0; leftColor < MAX_COLORS; leftColor++) {
      const leftShare = weight * left[leftBase + leftColor];
      if (leftShare === 0) continue;
      for (let rightColor = 0; rightColor < MAX_COLORS; rightColor++) {
        table[leftColor * MAX_COLORS + rightColor] +=
          leftShare * right[leftBase + rightColor];
      }
    }
  }
  return table;
}

/** The sum of a table's squares. */
function squaredSum(table: ArrayLike<number>): number {
  let sum = 0;
  for (let index = 0; index < table.length; index++)
    sum += table[index] * table[index];
  return sum;
}

/**
 * The loss between two maps' shares: the squared gap between the chances
 * that two places drawn by land get the same color on each,
 * `∬ (G_left − G_right)² dμ dμ` with `G(x, y) = Σ_c share_c(x) share_c(y)`,
 * from the overlaps alone, with no pairs built:
 * `Σ (∫ left_h left_k)² − 2 Σ (∫ left_h right_c)² + Σ (∫ right_c right_d)²`.
 * Renaming either map's colors leaves it unchanged, and it is 0 between a
 * map and itself.
 */
export function pairLoss(
  weights: ArrayLike<number>,
  left: ArrayLike<number>,
  right: ArrayLike<number>,
): number {
  return (
    squaredSum(overlaps(weights, left, left)) -
    2 * squaredSum(overlaps(weights, left, right)) +
    squaredSum(overlaps(weights, right, right))
  );
}

/**
 * What the consensus search needs from the answers: their mean co-coloring
 * between every pair of spots, weighted, `W(y, z) = μ_y μ_z mean_i Σ_c
 * q_ic(y) q_ic(z)`, so that a map's mean loss against them is
 * `Σ (∫ f_h f_k)² − 2 Σ_h f_hᵀ W f_h + constant`.
 */
export interface ConsensusProblem {
  /** Marks the squared loss's problem apart from the absolute one's. */
  kind: "squared";
  /** Where the answers are read. */
  spots: Spots;
  /** `W`, spot by spot, row by row. */
  kernel: Float64Array;
  /** The mean over answers of `Σ (∫ q_c q_d)²`. */
  constant: number;
  /** Answers read. */
  answerCount: number;
}

/**
 * Fold every answer's co-coloring into one `ConsensusProblem`, the first
 * answer's `firstCountsAs` times, calling `onAnswer` after each.
 */
export function prepareConsensus(
  spots: Spots,
  answers: readonly (readonly MapPoint[])[],
  onAnswer: () => void = () => {},
  firstCountsAs = 1,
): ConsensusProblem {
  const spotCount = spots.cells.length;
  const kernel = new Float64Array(spotCount * spotCount);
  const shares = new Float64Array(spotCount * MAX_COLORS);
  const members = new Int32Array(spotCount);
  const values = new Float64Array(spotCount);
  let constant = 0;
  for (const [index, answer] of answers.entries()) {
    const countsAs = index === 0 ? firstCountsAs : 1;
    spotShares(spots, answer, shares);
    constant += countsAs * squaredSum(overlaps(spots.weights, shares, shares));
    for (let color = 0; color < MAX_COLORS; color++) {
      let count = 0;
      for (let spot = 0; spot < spotCount; spot++) {
        const share = shares[spot * MAX_COLORS + color];
        if (share > 0) {
          members[count] = spot;
          values[count] = share;
          count++;
        }
      }
      // The upper triangle only; mirrored below.
      for (let first = 0; first < count; first++) {
        const row = members[first] * spotCount;
        const value = countsAs * values[first];
        for (let second = first; second < count; second++)
          kernel[row + members[second]] += value * values[second];
      }
    }
    onAnswer();
  }
  const count = answers.length > 0 ? firstCountsAs + answers.length - 1 : 1;
  const { weights } = spots;
  for (let row = 0; row < spotCount; row++) {
    for (let column = row; column < spotCount; column++) {
      const value =
        (kernel[row * spotCount + column] * weights[row] * weights[column]) /
        count;
      kernel[row * spotCount + column] = value;
      kernel[column * spotCount + row] = value;
    }
  }
  return {
    kind: "squared",
    spots,
    kernel,
    constant: constant / count,
    answerCount: answers.length,
  };
}

/**
 * The mean loss (`pairLoss`) of a map's shares (`MAX_COLORS` per spot)
 * against the answers a problem was prepared from.
 */
export function meanLoss(
  problem: ConsensusProblem,
  shares: ArrayLike<number>,
): number {
  const { spots, kernel, constant } = problem;
  const spotCount = spots.cells.length;
  let together = 0;
  for (let color = 0; color < MAX_COLORS; color++) {
    for (let row = 0; row < spotCount; row++) {
      const share = shares[row * MAX_COLORS + color];
      if (share === 0) continue;
      let sum = 0;
      for (let column = 0; column < spotCount; column++)
        sum +=
          kernel[row * spotCount + column] *
          shares[column * MAX_COLORS + color];
      together += share * sum;
    }
  }
  return (
    squaredSum(overlaps(spots.weights, shares, shares)) -
    2 * together +
    constant
  );
}

/**
 * Which loss the consensus lowers. `absolute`: the absolute gap between the
 * maps' shared mix of two places, `Σ_c min(share_c(y), share_c(z))`;
 * `squared`: the squared gap between their chances of the same color,
 * `Σ_c share_c(y) share_c(z)` (`pairLoss`).
 */
export type PointsLossKind = "absolute" | "squared";

/** Every points loss kind, the default first. */
export const POINTS_LOSS_KIND_IDS: readonly PointsLossKind[] = [
  "absolute",
  "squared",
];

/**
 * The absolute loss reads only the spots whose grid column and row are both
 * multiples of this, about one in four.
 */
export const MIX_SPOT_STEP = 2;

/** Most answers the absolute loss reads: the first of the hashed sample. */
export const MIX_SAMPLE_SIZE = 512;

/**
 * How much two spots' colors are the same mix: `Σ_c min(share_c(first),
 * share_c(second))`, from shares `colorCount` per spot. It is 1 for two
 * spots wholly one color, and for a spot with itself.
 */
export function sharedMix(
  shares: ArrayLike<number>,
  first: number,
  second: number,
  colorCount = MAX_COLORS,
): number {
  let sum = 0;
  const firstAt = first * colorCount;
  const secondAt = second * colorCount;
  for (let color = 0; color < colorCount; color++)
    sum += Math.min(shares[firstAt + color], shares[secondAt + color]);
  return sum;
}

/**
 * The absolute loss between two maps' shares (`MAX_COLORS` per spot):
 * `∬ |T_left − T_right| dμ dμ` with `T(y, z) = Σ_c min(share_c(y),
 * share_c(z))`, over every two spots. Renaming either map's colors leaves it
 * unchanged, and it is 0 between a map and itself. Works out every pair, so
 * it is for checking; the search reads `MixProblem`'s table.
 */
export function mixLoss(
  weights: ArrayLike<number>,
  left: ArrayLike<number>,
  right: ArrayLike<number>,
): number {
  let sum = 0;
  for (let first = 0; first < weights.length; first++) {
    for (let second = first + 1; second < weights.length; second++) {
      sum +=
        weights[first] *
        weights[second] *
        Math.abs(
          sharedMix(left, first, second) - sharedMix(right, first, second),
        );
    }
  }
  return 2 * sum;
}

/**
 * What the search needs for the absolute loss: each answer's shared mix
 * (`sharedMix`) at every two spots of a sample, as it has no shortcut
 * through overlaps.
 */
export interface MixProblem {
  /** Marks the absolute loss's problem apart from the squared one's. */
  kind: "absolute";
  /** Where the answers are read. */
  spots: Spots;
  /** The spots the loss reads, by index in `spots`: those `MIX_SPOT_STEP` apart. */
  sampled: Int32Array;
  /** Each sampled spot's share of the sampled land, summing to 1. */
  weights: Float64Array;
  /** Each spot's index in `sampled`, or -1 when it isn't read. */
  sampleOf: Int32Array;
  /** Answers read. */
  answerCount: number;
  /** What the answers read count as together. */
  totalCount: number;
  /** The answer that counts as `countsAs` others, and its shared mix per pair, when there is one. */
  weighted: { mixes: Float32Array; countsAs: number } | null;
  /** The other answers, as many as each pair has `mixes`. */
  rowCount: number;
  /**
   * For each two sampled spots `first < second`, in `mixPair` order, those
   * answers' shared mixes there, lowest first, `rowCount` each.
   */
  mixes: Float32Array;
  /** The running sums of `mixes` within each pair, so a pair's mean gap takes a binary search. */
  sums: Float32Array;
  /**
   * For each answer, a number its own mean loss is at least, 0 until
   * `closestAnswer` works one out and keeps it here for the next number of colors.
   */
  lossFloors: Float64Array;
}

/** How many of a pair's `rowCount` answers have `T_q` below `mix`, or with `orEqual`, at most `mix`. */
function mixRank(
  problem: MixProblem,
  pair: number,
  mix: number,
  orEqual: boolean,
): number {
  const { rowCount, mixes } = problem;
  const from = pair * rowCount;
  let low = 0;
  let high = rowCount;
  while (low < high) {
    const middle = (low + high) >> 1;
    const value = mixes[from + middle];
    if (value < mix || (orEqual && value === mix)) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}

/** The mean over a problem's answers of `|mix − T_q|` at a pair. */
function mixGap(problem: MixProblem, pair: number, mix: number): number {
  const { rowCount, sums, totalCount, weighted } = problem;
  if (totalCount === 0) return 0;
  let gap = weighted
    ? weighted.countsAs * Math.abs(mix - weighted.mixes[pair])
    : 0;
  if (rowCount > 0) {
    const from = pair * rowCount;
    const below = mixRank(problem, pair, mix, false);
    const belowSum = below > 0 ? sums[from + below - 1] : 0;
    const total = sums[from + rowCount - 1];
    gap +=
      mix * below - belowSum + (total - belowSum) - mix * (rowCount - below);
  }
  return gap / totalCount;
}

/** The index of two sampled spots `first < second` among the `count` sampled. */
function mixPair(count: number, first: number, second: number): number {
  return (first * (2 * count - first - 1)) / 2 + second - first - 1;
}

/**
 * Work out every answer's shared mix between every two sampled spots,
 * calling `onAnswer` after each. The first answer counts as `firstCountsAs`.
 */
export function prepareMix(
  spots: Spots,
  answers: readonly (readonly MapPoint[])[],
  onAnswer: () => void = () => {},
  firstCountsAs = 1,
): MixProblem {
  const { columns } = spots.grid;
  const sampledList: number[] = [];
  spots.cells.forEach((cell, spot) => {
    const column = cell % columns;
    const row = (cell - column) / columns;
    if (column % MIX_SPOT_STEP === 0 && row % MIX_SPOT_STEP === 0)
      sampledList.push(spot);
  });
  const sampled = Int32Array.from(sampledList);
  const count = sampled.length;
  const sampleOf = new Int32Array(spots.cells.length).fill(-1);
  sampled.forEach((spot, index) => {
    sampleOf[spot] = index;
  });
  const weights = Float64Array.from(sampled, (spot) => spots.weights[spot]);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  for (let index = 0; index < count; index++) weights[index] /= total;
  const pairCount = (count * (count - 1)) / 2;
  const weighted =
    firstCountsAs !== 1 && answers.length > 0
      ? { mixes: new Float32Array(pairCount), countsAs: firstCountsAs }
      : null;
  const rowCount = answers.length - (weighted ? 1 : 0);
  const mixes = new Float32Array(pairCount * rowCount);
  const shares = new Float64Array(spots.cells.length * MAX_COLORS);
  const sampledShares = new Float64Array(count * MAX_COLORS);
  answers.forEach((answer, answerIndex) => {
    spotShares(spots, answer, shares);
    sampled.forEach((spot, index) => {
      sampledShares.set(
        shares.subarray(spot * MAX_COLORS, (spot + 1) * MAX_COLORS),
        index * MAX_COLORS,
      );
    });
    const row = answerIndex - (weighted ? 1 : 0);
    let pair = 0;
    for (let first = 0; first < count; first++) {
      for (let second = first + 1; second < count; second++) {
        const mix = sharedMix(sampledShares, first, second);
        if (weighted && row < 0) {
          weighted.mixes[pair] = mix;
        } else {
          mixes[pair * rowCount + row] = mix;
        }
        pair++;
      }
    }
    onAnswer();
  });
  const sums = new Float32Array(mixes.length);
  for (let pair = 0; pair < pairCount; pair++) {
    const from = pair * rowCount;
    mixes.subarray(from, from + rowCount).sort();
    let sum = 0;
    for (let answer = from; answer < from + rowCount; answer++) {
      sum += mixes[answer];
      sums[answer] = sum;
    }
  }
  return {
    kind: "absolute",
    spots,
    sampled,
    weights,
    sampleOf,
    answerCount: answers.length,
    totalCount: rowCount + (weighted?.countsAs ?? 0),
    weighted,
    rowCount,
    mixes,
    sums,
    lossFloors: new Float64Array(answers.length),
  };
}

/**
 * The mean absolute loss (`mixLoss` on the sampled spots) of a map's shares
 * (`MAX_COLORS` per spot) against the answers a problem was prepared from,
 * worked out over every pair; or once that is sure to be `limit` or more,
 * some number from `limit` up to it.
 */
export function meanMixLoss(
  problem: MixProblem,
  shares: ArrayLike<number>,
  limit = Number.POSITIVE_INFINITY,
): number {
  const { sampled, weights } = problem;
  const count = sampled.length;
  let sum = 0;
  let pair = 0;
  for (let first = 0; first < count && 2 * sum < limit; first++) {
    for (let second = first + 1; second < count; second++) {
      const mix = sharedMix(shares, sampled[first], sampled[second]);
      sum += weights[first] * weights[second] * mixGap(problem, pair, mix);
      pair++;
    }
  }
  return 2 * sum;
}

/** The consensus for one number of colors. */
export interface ConsensusResult {
  /** Its points, at spots' centers. */
  points: MapPoint[];
  /** Its mean loss against the answers. */
  loss: number;
}

/** One consensus point: where it is, the spot whose cell holds it, and its color. */
interface Placed {
  x: number;
  y: number;
  spot: number;
  color: number;
}

/** A change to a map: the spots whose shares change, and their new shares. */
export interface Change {
  /** The spots, by index. */
  changed: Int32Array;
  /** Their new shares, `groupCount` each. */
  after: Float64Array;
}

/**
 * A loss the search lowers a change at a time, kept up to date with the
 * search's shares (`groupCount` per spot), which it reads but doesn't write.
 */
interface Objective {
  /** The current loss. */
  readonly loss: number;
  /** Changes in the loss smaller than this are rounding, not gains. */
  readonly rounding: number;
  /** A quick score of a change, to rank candidates by; never below the true loss for `squared`. */
  estimate(change: Change): number;
  /**
   * Quick scores of a new point in each color, where each changed spot's
   * shares become `base` plus `gained` of the new point's color. Only for a
   * loss whose search adds points.
   */
  estimateAdditions?(
    changed: readonly number[],
    base: Float64Array,
    gained: Float64Array,
  ): Float64Array;
  /** The loss after a change. */
  evaluate(change: Change): number;
  /** Bring the running terms up to a change, before the search's shares take it. */
  take(change: Change): void;
  /**
   * Call `visit` with every two different spots the loss reads, once each,
   * and how much higher the loss is with both wholly one color than with
   * them wholly two.
   */
  forEachSolidPair(
    visit: (first: number, second: number, cost: number) => void,
  ): void;
}

/**
 * The squared loss (`meanLoss`) through the answers' kernel: the Gram
 * matrix `∫ f_h f_k`, `W f` and `Σ_h f_hᵀ W f_h`.
 */
class SquaredObjective implements Objective {
  readonly #problem: ConsensusProblem;
  readonly #groupCount: number;
  readonly #shares: Float64Array;
  // `W f`, `groupCount` per spot.
  readonly #kernelShares: Float64Array;
  // `∫ f_h f_k`.
  readonly #gram: Float64Array;
  // `Σ_h f_hᵀ W f_h`.
  #together = 0;
  #loss: number;
  readonly rounding: number;

  constructor(
    problem: ConsensusProblem,
    groupCount: number,
    shares: Float64Array,
  ) {
    this.#problem = problem;
    this.#groupCount = groupCount;
    this.#shares = shares;
    this.#kernelShares = new Float64Array(shares.length);
    this.#gram = new Float64Array(groupCount * groupCount);
    this.#loss = problem.constant;
    this.rounding = 1e-12 * Math.max(problem.constant, 1e-12);
  }

  get loss(): number {
    return this.#loss;
  }

  /** The Gram matrix after a change, and the change's term linear in it, `Σ Δ · W f`. */
  #gramAndLinear({ changed, after }: Change): {
    gram: Float64Array;
    linear: number;
  } {
    const groupCount = this.#groupCount;
    const { weights } = this.#problem.spots;
    const shares = this.#shares;
    const gram = this.#gram.slice();
    let linear = 0;
    changed.forEach((spot, index) => {
      const weight = weights[spot];
      for (let color = 0; color < groupCount; color++) {
        const before = shares[spot * groupCount + color];
        const now = after[index * groupCount + color];
        linear +=
          (now - before) * this.#kernelShares[spot * groupCount + color];
        for (let other = 0; other < groupCount; other++) {
          gram[color * groupCount + other] +=
            weight *
            (now * after[index * groupCount + other] -
              before * shares[spot * groupCount + other]);
        }
      }
    });
    return { gram, linear };
  }

  /** Without the answers' term in the change squared (`Δ_hᵀ W Δ_h`, never negative). */
  estimate(change: Change): number {
    const { gram, linear } = this.#gramAndLinear(change);
    return (
      squaredSum(gram) -
      2 * (this.#together + 2 * linear) +
      this.#problem.constant
    );
  }

  /**
   * A changed spot's new shares are `base + gained e_c` for the new point's
   * color c, so the Gram matrix's and the linear term's changes split into a
   * part for any color and a part along c.
   */
  estimateAdditions(
    changed: readonly number[],
    base: Float64Array,
    gained: Float64Array,
  ): Float64Array {
    const groupCount = this.#groupCount;
    const { weights } = this.#problem.spots;
    const gramChange = new Float64Array(groupCount * groupCount);
    const along = new Float64Array(groupCount);
    const alongKernel = new Float64Array(groupCount);
    let alongSelf = 0;
    let linear = 0;
    changed.forEach((target, index) => {
      const weight = weights[target];
      const gain = gained[index];
      for (let first = 0; first < groupCount; first++) {
        const before = this.#shares[target * groupCount + first];
        const kernelShare = this.#kernelShares[target * groupCount + first];
        const baseShare = base[index * groupCount + first];
        linear += (baseShare - before) * kernelShare;
        alongKernel[first] += gain * kernelShare;
        along[first] += weight * gain * baseShare;
        for (let second = 0; second < groupCount; second++) {
          gramChange[first * groupCount + second] +=
            weight *
            (baseShare * base[index * groupCount + second] -
              before * this.#shares[target * groupCount + second]);
        }
      }
      alongSelf += weight * gain * gain;
    });
    const scores = new Float64Array(groupCount);
    const gram = new Float64Array(groupCount * groupCount);
    for (let color = 0; color < groupCount; color++) {
      for (let first = 0; first < groupCount; first++) {
        for (let second = 0; second < groupCount; second++) {
          const at = first * groupCount + second;
          gram[at] = this.#gram[at] + gramChange[at];
          if (first === color) gram[at] += along[second];
          if (second === color) gram[at] += along[first];
        }
      }
      gram[color * groupCount + color] += alongSelf;
      scores[color] =
        squaredSum(gram) -
        2 * (this.#together + 2 * (linear + alongKernel[color])) +
        this.#problem.constant;
    }
    return scores;
  }

  evaluate(change: Change): number {
    const groupCount = this.#groupCount;
    const spotCount = this.#problem.spots.cells.length;
    const kernel = this.#problem.kernel;
    const { changed, after } = change;
    const { gram, linear } = this.#gramAndLinear(change);
    const changedCount = changed.length;
    const delta = new Float64Array(changedCount * groupCount);
    changed.forEach((spot, index) => {
      for (let color = 0; color < groupCount; color++) {
        delta[index * groupCount + color] =
          after[index * groupCount + color] -
          this.#shares[spot * groupCount + color];
      }
    });
    // `Σ_h Δ_hᵀ W Δ_h`, each pair once.
    const sums = new Float64Array(groupCount);
    let quadratic = 0;
    for (let first = 0; first < changedCount; first++) {
      const row = changed[first] * spotCount;
      const firstAt = first * groupCount;
      sums.fill(0);
      for (let second = first + 1; second < changedCount; second++) {
        const link = kernel[row + changed[second]];
        const secondAt = second * groupCount;
        for (let color = 0; color < groupCount; color++)
          sums[color] += link * delta[secondAt + color];
      }
      const self = kernel[row + changed[first]];
      for (let color = 0; color < groupCount; color++) {
        const amount = delta[firstAt + color];
        quadratic += amount * (2 * sums[color] + self * amount);
      }
    }
    return (
      squaredSum(gram) -
      2 * (this.#together + 2 * linear + quadratic) +
      this.#problem.constant
    );
  }

  take(change: Change): void {
    const groupCount = this.#groupCount;
    const spotCount = this.#problem.spots.cells.length;
    const kernel = this.#problem.kernel;
    const kernelShares = this.#kernelShares;
    this.#gram.set(this.#gramAndLinear(change).gram);
    change.changed.forEach((spot, index) => {
      const row = kernel.subarray(spot * spotCount, (spot + 1) * spotCount);
      for (let color = 0; color < groupCount; color++) {
        const amount =
          change.after[index * groupCount + color] -
          this.#shares[spot * groupCount + color];
        if (amount === 0) continue;
        for (let other = 0; other < spotCount; other++)
          kernelShares[other * groupCount + color] += row[other] * amount;
      }
    });
    // Worked out afresh so rounding can't build up over many changes.
    let together = 0;
    const changedAt = new Map<number, number>();
    change.changed.forEach((spot, index) => {
      changedAt.set(spot, index);
    });
    for (let spot = 0; spot < spotCount; spot++) {
      const index = changedAt.get(spot);
      for (let color = 0; color < groupCount; color++) {
        const share =
          index === undefined
            ? this.#shares[spot * groupCount + color]
            : change.after[index * groupCount + color];
        together += share * kernelShares[spot * groupCount + color];
      }
    }
    this.#together = together;
    this.#loss = squaredSum(this.#gram) - 2 * together + this.#problem.constant;
  }

  /**
   * On solid colors `G` is 1 or 0, so a pair together adds `μ_y μ_z − 2 W(y,
   * z)` to the loss, both ways round.
   */
  forEachSolidPair(
    visit: (first: number, second: number, cost: number) => void,
  ): void {
    const { spots, kernel } = this.#problem;
    const { weights } = spots;
    const count = weights.length;
    for (let first = 0; first < count; first++) {
      for (let second = first + 1; second < count; second++) {
        visit(
          first,
          second,
          2 *
            (weights[first] * weights[second] -
              2 * kernel[first * count + second]),
        );
      }
    }
  }
}

/**
 * The absolute loss (`meanMixLoss`) on a `MixProblem`'s sampled spots. It
 * keeps each two spots' mean gap over the answers, so a change works out
 * only the pairs touching the sampled spots it changes, each against every
 * answer. For quick scores it keeps the loss's slope in each sampled spot's
 * shares and adds up the change along it.
 */
export class MixObjective implements Objective {
  readonly #problem: MixProblem;
  readonly #groupCount: number;
  // Shares at the sampled spots, `groupCount` each, as taken; `#next` is
  // the same but while a change is worked out.
  readonly #current: Float64Array;
  readonly #next: Float64Array;
  // Per pair of sampled spots, the mean over answers of `|T_f − T_q|`, and
  // its slopes in `T_f` going up and going down, which differ where `T_f`
  // equals answers' (often both 0 or 1).
  readonly #gaps: Float64Array;
  // Per pair, the shared mix its gap is for.
  readonly #mixes: Float64Array;
  readonly #slopesUp: Float64Array;
  readonly #slopesDown: Float64Array;
  // The loss's slopes in each sampled spot's shares, `groupCount` each,
  // for a share going up and for one going down.
  readonly #gradientUp: Float64Array;
  readonly #gradientDown: Float64Array;
  readonly #isChanged: Uint8Array;
  #loss = 0;
  readonly rounding = 1e-12;

  /** Start from a map with no points, whose shares are all 0. */
  constructor(problem: MixProblem, groupCount: number) {
    this.#problem = problem;
    this.#groupCount = groupCount;
    const count = problem.sampled.length;
    this.#current = new Float64Array(count * groupCount);
    this.#next = new Float64Array(count * groupCount);
    const pairCount = (count * (count - 1)) / 2;
    this.#gaps = new Float64Array(pairCount);
    this.#mixes = new Float64Array(pairCount);
    this.#slopesUp = new Float64Array(pairCount);
    this.#slopesDown = new Float64Array(pairCount);
    this.#gradientUp = new Float64Array(count * groupCount);
    this.#gradientDown = new Float64Array(count * groupCount);
    this.#isChanged = new Uint8Array(count);
    // With no points every shared mix is 0.
    for (let pair = 0; pair < pairCount; pair++) this.#refresh(pair, 0);
    this.#settle();
  }

  get loss(): number {
    return this.#loss;
  }

  /** Set a pair's gap and slopes for the consensus's mix there. */
  #refresh(pair: number, mix: number): void {
    const { rowCount, totalCount, weighted } = this.#problem;
    let below = mixRank(this.#problem, pair, mix, false);
    const atMost = mixRank(this.#problem, pair, mix, true);
    const count = totalCount || 1;
    let equal = atMost - below;
    let above = rowCount - atMost;
    if (weighted) {
      const theirs = weighted.mixes[pair];
      if (theirs < mix) below += weighted.countsAs;
      else if (theirs > mix) above += weighted.countsAs;
      else equal += weighted.countsAs;
    }
    this.#gaps[pair] = mixGap(this.#problem, pair, mix);
    this.#mixes[pair] = mix;
    this.#slopesUp[pair] = (below + equal - above) / count;
    this.#slopesDown[pair] = (below - equal - above) / count;
  }

  /**
   * The loss and its slopes from the pairs' gaps, worked out afresh. A
   * pair's `min` for a color moves with a share going up only where it is
   * the smaller, and with one going down also where the two are equal.
   */
  #settle(): void {
    const groupCount = this.#groupCount;
    const { weights } = this.#problem;
    const count = weights.length;
    const current = this.#current;
    const up = this.#gradientUp;
    const down = this.#gradientDown;
    up.fill(0);
    down.fill(0);
    let sum = 0;
    let pair = 0;
    for (let first = 0; first < count; first++) {
      for (let second = first + 1; second < count; second++) {
        const weight = 2 * weights[first] * weights[second];
        sum += weight * this.#gaps[pair];
        const slopeUp = weight * this.#slopesUp[pair];
        const slopeDown = weight * this.#slopesDown[pair];
        pair++;
        for (let color = 0; color < groupCount; color++) {
          const firstAt = first * groupCount + color;
          const secondAt = second * groupCount + color;
          if (current[firstAt] < current[secondAt]) {
            up[firstAt] += slopeUp;
            down[firstAt] += slopeDown;
          } else if (current[secondAt] < current[firstAt]) {
            up[secondAt] += slopeUp;
            down[secondAt] += slopeDown;
          } else {
            down[firstAt] += slopeDown;
            down[secondAt] += slopeDown;
          }
        }
      }
    }
    this.#loss = sum;
  }

  /** The first-order change in the loss from a sampled spot's shares moving by `amount` in one color. */
  #slopeTimes(sample: number, color: number, amount: number): number {
    const at = sample * this.#groupCount + color;
    return (
      amount * (amount > 0 ? this.#gradientUp[at] : this.#gradientDown[at])
    );
  }

  /** The sampled spots a change touches, with its shares put in `#next`. */
  #stage({ changed, after }: Change): number[] {
    const groupCount = this.#groupCount;
    const touched: number[] = [];
    changed.forEach((spot, index) => {
      const sample = this.#problem.sampleOf[spot];
      if (sample < 0) return;
      touched.push(sample);
      this.#isChanged[sample] = 1;
      this.#next.set(
        after.subarray(index * groupCount, (index + 1) * groupCount),
        sample * groupCount,
      );
    });
    return touched;
  }

  /** Undo `#stage`, or with `keep`, take its shares as current. */
  #unstage(touched: readonly number[], keep: boolean): void {
    const groupCount = this.#groupCount;
    for (const sample of touched) {
      this.#isChanged[sample] = 0;
      const from = sample * groupCount;
      if (keep) {
        this.#current.set(this.#next.subarray(from, from + groupCount), from);
      } else {
        this.#next.set(this.#current.subarray(from, from + groupCount), from);
      }
    }
  }

  /**
   * Call `visit` with each pair touching a staged spot, once each, and its
   * weight `2 μ_y μ_z`.
   */
  #eachTouchedPair(
    touched: readonly number[],
    visit: (pair: number, mix: number, weight: number) => void,
  ): void {
    const { weights } = this.#problem;
    const count = weights.length;
    const groupCount = this.#groupCount;
    for (const sample of touched) {
      for (let other = 0; other < count; other++) {
        if (other === sample || (this.#isChanged[other] && other < sample))
          continue;
        const pair =
          other < sample
            ? mixPair(count, other, sample)
            : mixPair(count, sample, other);
        visit(
          pair,
          sharedMix(this.#next, sample, other, groupCount),
          2 * weights[sample] * weights[other],
        );
      }
    }
  }

  /**
   * The loss plus the change along its slopes, each spot and color on its
   * own; where shares go up in some colors and down in others at one pair,
   * that can only overstate the change.
   */
  estimate(change: Change): number {
    const groupCount = this.#groupCount;
    let sum = this.#loss;
    change.changed.forEach((spot, index) => {
      const sample = this.#problem.sampleOf[spot];
      if (sample < 0) return;
      for (let color = 0; color < groupCount; color++) {
        sum += this.#slopeTimes(
          sample,
          color,
          change.after[index * groupCount + color] -
            this.#current[sample * groupCount + color],
        );
      }
    });
    return sum;
  }

  evaluate(change: Change): number {
    const touched = this.#stage(change);
    let sum = this.#loss;
    this.#eachTouchedPair(touched, (pair, mix, weight) => {
      // Many pairs keep their mix: 0 between spots of two solid colors, say.
      if (mix === this.#mixes[pair]) return;
      sum += weight * (mixGap(this.#problem, pair, mix) - this.#gaps[pair]);
    });
    this.#unstage(touched, false);
    return sum;
  }

  take(change: Change): void {
    const touched = this.#stage(change);
    this.#eachTouchedPair(touched, (pair, mix) => {
      if (mix !== this.#mixes[pair]) this.#refresh(pair, mix);
    });
    this.#unstage(touched, true);
    this.#settle();
  }

  /**
   * On solid colors `T` is 1 or 0, so a pair together adds `μ_y μ_z (1 − 2
   * mean_i T_q)` to the loss, both ways round.
   */
  forEachSolidPair(
    visit: (first: number, second: number, cost: number) => void,
  ): void {
    const { sampled, weights, rowCount, totalCount, weighted, sums } =
      this.#problem;
    const count = sampled.length;
    let pair = 0;
    for (let first = 0; first < count; first++) {
      for (let second = first + 1; second < count; second++) {
        const sum =
          (rowCount > 0 ? sums[(pair + 1) * rowCount - 1] : 0) +
          (weighted ? weighted.countsAs * weighted.mixes[pair] : 0);
        const mean = sum / (totalCount || 1);
        visit(
          sampled[first],
          sampled[second],
          2 * weights[first] * weights[second] * (1 - 2 * mean),
        );
        pair++;
      }
    }
  }
}

/**
 * The least of the land each color of a consensus is plain on: 0.02, about
 * Utah, is easy to see yet smaller than most regions people paint.
 */
export const MIN_COLOR_LAND = 0.02;

/** A color is plain where it has this share: with less, a place looks like a blend. */
const PLAIN_SHARE = 0.75;

/** The color that is plain somewhere, or -1 where all are blended. */
function plainColor(
  shares: ArrayLike<number>,
  at: number,
  count: number,
): number {
  for (let color = 0; color < count; color++) {
    if (shares[at + color] >= PLAIN_SHARE) return color;
  }
  return -1;
}

/** How much of all the land each color is plain on, from shares `colorCount` per spot. */
export function plainLand(
  spots: Spots,
  shares: ArrayLike<number>,
  colorCount = MAX_COLORS,
): Float64Array {
  const land = new Float64Array(colorCount);
  spots.weights.forEach((weight, spot) => {
    const color = plainColor(shares, spot * colorCount, colorCount);
    if (color >= 0) land[color] += weight;
  });
  return land;
}

/** What one candidate change would leave, to keep if it is taken. */
interface Trial extends Change {
  loss: number;
}

// Moves tried for each point, in cells: every compass direction, near and far.
const MOVES: readonly (readonly [number, number])[] = [8, 4, 2, 1].flatMap(
  (step) =>
    [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ].map(([across, down]) => [across * step, down * step] as const),
);

/** Additions worked out in full each round, those that look best first. */
const ADD_SHORTLIST = 64;

/** Recolors and moves of one point, or removals, worked out in full each time, those that look best first. */
const POLISH_SHORTLIST = 8;

/** The search starts with a point on every spot this many cells apart each way. */
const START_STEP = 4;

/** Random colorings the starting points' coloring search starts from. */
const LABEL_STARTS = 32;

/** How far below `MIN_COLOR_LAND` adding up the spots' weights may round. */
export const LAND_ROUNDING = 1e-9;

/**
 * Colors for `count` places, each wholly its color, lowest in `Σ cost(p, q)`
 * over the places together (`costs`, `count` by `count`): from each of
 * `LABEL_STARTS` random colorings, move one place at a time to the color
 * that lowers it most, until none does; the best found. Not every color
 * need be used.
 */
export function colorPlaces(
  costs: Float64Array,
  count: number,
  groupCount: number,
  random: Random,
): Int8Array {
  let best: Int8Array = new Int8Array(count);
  let bestTotal = Number.POSITIVE_INFINITY;
  // Per place and color, the cost of the place with that color's places.
  const withColor = new Float64Array(count * groupCount);
  for (let start = 0; start < LABEL_STARTS; start++) {
    const labels = Int8Array.from({ length: count }, () =>
      randomInt(random, groupCount),
    );
    withColor.fill(0);
    for (let place = 0; place < count; place++) {
      for (let other = 0; other < count; other++) {
        withColor[place * groupCount + labels[other]] +=
          costs[place * count + other];
      }
    }
    let improved = true;
    while (improved) {
      improved = false;
      for (let place = 0; place < count; place++) {
        const from = labels[place];
        let to = from;
        for (let color = 0; color < groupCount; color++) {
          if (
            withColor[place * groupCount + color] <
            withColor[place * groupCount + to] - 1e-15
          )
            to = color;
        }
        if (to === from) continue;
        labels[place] = to;
        improved = true;
        for (let other = 0; other < count; other++) {
          const cost = costs[other * count + place];
          withColor[other * groupCount + from] -= cost;
          withColor[other * groupCount + to] += cost;
        }
      }
    }
    let total = 0;
    for (let place = 0; place < count; place++)
      total += withColor[place * groupCount + labels[place]];
    if (total < bestTotal) {
      bestTotal = total;
      best = labels;
    }
  }
  return best;
}

/**
 * The consensus search for one number of colors: its points, their shares
 * at every spot, and the loss's running terms, changed a little at a time.
 */
class ConsensusSearch {
  readonly #spots: Spots;
  readonly #groupCount: number;
  readonly #spotCount: number;
  readonly #objective: Objective;
  // Each spot's column and row in the grid, and its center in map units.
  readonly #columns: Int32Array;
  readonly #rows: Int32Array;
  readonly #centerX: Float64Array;
  readonly #centerY: Float64Array;
  // Squared map units to squared cells.
  readonly #scale: number;
  #placed: Placed[] = [];
  // The spots of points whose recolors and moves are worth trying again.
  #pending = new Set<number>();
  // Shares, `groupCount` per spot.
  readonly #shares: Float64Array;
  // Each color's `plainLand`.
  #land: Float64Array;
  // How much land each spot would take by color (`gridCounts`), and in all.
  readonly #counts: Int32Array;
  readonly #totals: Int32Array;
  // Each spot's squared distance to its part's nearest point, in cells,
  // that point's color and its spot, the first in order on a tie.
  readonly #reach: Float64Array;
  readonly #nearestColor: Int8Array;
  readonly #nearestSpot: Int32Array;
  // Scratch for `#changeTo`: the change in counts, `MAX_COLORS` per spot,
  // and the spots it has touched.
  readonly #delta: Int32Array;
  readonly #touched: Uint8Array;
  readonly #trialShares: Float64Array;
  readonly #gridCounts: Int32Array;
  // Per color and one more for the added point, per row, the change in
  // count at each column, for scoring additions.
  readonly #diffs: Int32Array;

  readonly #onChange: () => void;

  constructor(
    problem: ConsensusProblem | MixProblem,
    groupCount: number,
    onChange: () => void = () => {},
  ) {
    this.#onChange = onChange;
    const { spots } = problem;
    this.#spots = spots;
    this.#groupCount = groupCount;
    const { columns, rows } = spots.grid;
    const spotCount = spots.cells.length;
    this.#spotCount = spotCount;
    this.#columns = Int32Array.from(spots.cells, (cell) => cell % columns);
    this.#rows = Int32Array.from(spots.cells, (cell) =>
      Math.floor(cell / columns),
    );
    this.#centerX = Float64Array.from(
      spots.cells,
      (cell) => cellCenter(spots.grid, cell)[0],
    );
    this.#centerY = Float64Array.from(
      spots.cells,
      (cell) => cellCenter(spots.grid, cell)[1],
    );
    this.#scale = 1 / (spots.grid.spacing * spots.grid.spacing);
    this.#shares = new Float64Array(spotCount * groupCount);
    this.#land = new Float64Array(groupCount);
    this.#objective =
      problem.kind === "absolute"
        ? new MixObjective(problem, groupCount)
        : new SquaredObjective(problem, groupCount, this.#shares);
    this.#counts = new Int32Array(spotCount * MAX_COLORS);
    this.#totals = new Int32Array(spotCount);
    this.#reach = new Float64Array(spotCount);
    this.#nearestColor = new Int8Array(spotCount);
    this.#nearestSpot = new Int32Array(spotCount).fill(-1);
    this.#delta = new Int32Array(spotCount * MAX_COLORS);
    this.#touched = new Uint8Array(spotCount);
    this.#trialShares = new Float64Array(spotCount * MAX_COLORS);
    this.#gridCounts = new Int32Array(columns * rows * MAX_COLORS);
    this.#diffs = new Int32Array((MAX_COLORS + 1) * (columns + 1) * rows);
  }

  /** The current mean loss. */
  get loss(): number {
    return this.#objective.loss;
  }

  /** The current points, as map points. */
  get points(): MapPoint[] {
    return this.#mapPoints(this.#placed);
  }

  #mapPoints(placed: readonly Placed[]): MapPoint[] {
    return placed.map(({ x, y, color }) => ({ x, y, color }));
  }

  /** A point at a spot's center. */
  #at(spot: number, color: number): Placed {
    const [x, y] = cellCenter(this.#spots.grid, this.#spots.cells[spot]);
    return { x, y, spot, color };
  }

  /**
   * A point at a map location, on the land spot whose cell holds it, or
   * null when that isn't a land spot of the location's part.
   */
  #placeAt(x: number, y: number, color: number): Placed | null {
    const { grid, spotOf, parts } = this.#spots;
    const column = Math.floor((x - grid.left) / grid.spacing);
    const row = Math.floor((y - grid.top) / grid.spacing);
    if (column < 0 || column >= grid.columns || row < 0 || row >= grid.rows)
      return null;
    const spot = spotOf[row * grid.columns + column];
    return spot >= 0 && parts[spot] === PART_IDS.indexOf(partAt(x, y))
      ? { x, y, spot, color }
      : null;
  }

  /**
   * A spot's squared distance to a point in cells, worked out as
   * `gridCounts` does, so that ties fall the same way.
   */
  #squared(spot: number, point: Placed): number {
    return (
      ((point.x - this.#centerX[spot]) ** 2 +
        (point.y - this.#centerY[spot]) ** 2) *
      this.#scale
    );
  }

  /**
   * What the loss would be with `placed` as the points; when not `exact`,
   * the objective's quick score instead.
   */
  #trial(placed: readonly Placed[], exact = true): Trial {
    const change = this.#changeTo(placed) ?? this.#recount(placed);
    return {
      ...change,
      loss: exact
        ? this.#objective.evaluate(change)
        : this.#objective.estimate(change),
    };
  }

  /** The change to `placed`, with every spot's shares worked out afresh. */
  #recount(placed: readonly Placed[]): Change {
    const groupCount = this.#groupCount;
    const next = spotShares(
      this.#spots,
      this.#mapPoints(placed),
      this.#trialShares,
    );
    const shares = this.#shares;
    const changedList: number[] = [];
    for (let spot = 0; spot < this.#spotCount; spot++) {
      for (let color = 0; color < groupCount; color++) {
        if (
          next[spot * MAX_COLORS + color] !== shares[spot * groupCount + color]
        ) {
          changedList.push(spot);
          break;
        }
      }
    }
    const changed = Int32Array.from(changedList);
    const after = new Float64Array(changed.length * groupCount);
    changed.forEach((spot, index) => {
      for (let color = 0; color < groupCount; color++)
        after[index * groupCount + color] = next[spot * MAX_COLORS + color];
    });
    return { changed, after };
  }

  /**
   * The change to `placed` when it differs from the points by one point
   * recolored, moved, removed or added at the end, as `spotShares` would
   * give it but redrawing only the land whose nearest point changes; null
   * for any other difference.
   */
  #changeTo(placed: readonly Placed[]): Change | null {
    const current = this.#placed;
    // The spots of points taken away or changed, and the points put down.
    const departed: number[] = [];
    const arrived: Placed[] = [];
    if (placed.length === current.length) {
      for (let index = 0; index < placed.length; index++) {
        if (placed[index] === current[index]) continue;
        if (departed.length > 0) return null;
        departed.push(current[index].spot);
        arrived.push(placed[index]);
      }
      if (departed.length === 0) return null;
    } else if (placed.length === current.length - 1) {
      let index = 0;
      while (index < placed.length && placed[index] === current[index]) index++;
      departed.push(current[index].spot);
    } else if (placed.length === current.length + 1) {
      arrived.push(placed[placed.length - 1]);
    } else {
      return null;
    }
    const spots = this.#spots;
    const { columns } = spots.grid;
    const groupCount = this.#groupCount;
    const delta = this.#delta;
    const touched: number[] = [];
    const touch = (spot: number) => {
      if (this.#touched[spot]) return;
      this.#touched[spot] = 1;
      touched.push(spot);
    };
    // Each land cell adds its nearest point's color to every spot of its
    // part closer to it than that point, as `gridCounts` does.
    const disk = (
      center: number,
      reach: number,
      color: number,
      sign: number,
    ) => {
      if (color < 0 || !Number.isFinite(reach)) return;
      const part = spots.parts[center];
      const [firstColumn, firstRow, lastColumn, lastRow] =
        spots.grid.partBoxes[part];
      const centerColumn = this.#columns[center];
      const centerRow = this.#rows[center];
      const rowsAway = Math.ceil(Math.sqrt(reach)) - 1;
      const from = Math.max(firstRow, centerRow - rowsAway);
      const to = Math.min(lastRow, centerRow + rowsAway);
      for (let row = from; row <= to; row++) {
        const halfWidth =
          Math.ceil(Math.sqrt(reach - (row - centerRow) ** 2)) - 1;
        if (halfWidth < 0) continue;
        const start = Math.max(firstColumn, centerColumn - halfWidth);
        const end = Math.min(lastColumn, centerColumn + halfWidth);
        for (let column = start; column <= end; column++) {
          const target = spots.spotOf[row * columns + column];
          if (target < 0 || spots.parts[target] !== part) continue;
          delta[target * MAX_COLORS + color] += sign;
          touch(target);
        }
      }
    };
    const [gone = -1] = departed;
    const [arrival] = arrived;
    const arrivalPart = arrival ? spots.parts[arrival.spot] : -1;
    for (let spot = 0; spot < this.#spotCount; spot++) {
      if (
        this.#nearestSpot[spot] !== gone &&
        (spots.parts[spot] !== arrivalPart ||
          this.#squared(spot, arrival) > this.#reach[spot])
      )
        continue;
      const { reach, color } = this.#nearest(placed, spot);
      if (reach === this.#reach[spot] && color === this.#nearestColor[spot])
        continue;
      disk(spot, this.#reach[spot], this.#nearestColor[spot], -1);
      disk(spot, reach, color, 1);
    }
    for (const spot of departed) touch(spot);
    for (const { spot } of arrived) touch(spot);
    const changedList: number[] = [];
    const afterList: number[] = [];
    const next = new Float64Array(groupCount);
    for (const spot of touched) {
      let total = 0;
      for (let color = 0; color < MAX_COLORS; color++)
        total +=
          this.#counts[spot * MAX_COLORS + color] +
          delta[spot * MAX_COLORS + color];
      for (let color = 0; color < groupCount; color++) {
        next[color] =
          total > 0
            ? (this.#counts[spot * MAX_COLORS + color] +
                delta[spot * MAX_COLORS + color]) /
              total
            : placed.find((point) => point.spot === spot)?.color === color
              ? 1
              : 0;
      }
      delta.fill(0, spot * MAX_COLORS, (spot + 1) * MAX_COLORS);
      this.#touched[spot] = 0;
      let differs = false;
      for (let color = 0; color < groupCount; color++)
        if (next[color] !== this.#shares[spot * groupCount + color])
          differs = true;
      if (!differs) continue;
      changedList.push(spot);
      afterList.push(...next);
    }
    return {
      changed: Int32Array.from(changedList),
      after: Float64Array.from(afterList),
    };
  }

  /** Each color's `plainLand` after a change. */
  #landAfter({ changed, after }: Change): Float64Array {
    const groupCount = this.#groupCount;
    const land = this.#land.slice();
    changed.forEach((spot, index) => {
      const weight = this.#spots.weights[spot];
      const before = plainColor(this.#shares, spot * groupCount, groupCount);
      const now = plainColor(after, index * groupCount, groupCount);
      if (before >= 0) land[before] -= weight;
      if (now >= 0) land[now] += weight;
    });
    return land;
  }

  /** Whether a change leaves every color `MIN_COLOR_LAND`, or no less than it had. */
  #allows(change: Change): boolean {
    return this.#landAfter(change).every(
      (land, color) =>
        land >= Math.min(MIN_COLOR_LAND, this.#land[color]) - LAND_ROUNDING,
    );
  }

  #take(placed: Placed[], trial: Trial): void {
    const groupCount = this.#groupCount;
    this.#land = this.#landAfter(trial);
    this.#objective.take(trial);
    trial.changed.forEach((spot, index) => {
      this.#shares.set(
        trial.after.subarray(index * groupCount, (index + 1) * groupCount),
        spot * groupCount,
      );
    });
    this.#placed = placed;
    this.#onChange();
    this.#refreshCounts();
    // A spot's colors come from points within three times its nearest
    // point's distance, so those near a change are retried.
    for (const { spot } of placed) {
      for (const changed of trial.changed) {
        const distance =
          (this.#columns[spot] - this.#columns[changed]) ** 2 +
          (this.#rows[spot] - this.#rows[changed]) ** 2;
        if (distance <= 9 * this.#reach[changed]) {
          this.#pending.add(spot);
          break;
        }
      }
    }
  }
  /**
   * A spot's nearest point of its part among `placed`, the first on a tie:
   * its squared distance in cells, color and spot, or infinity, -1 and -1.
   */
  #nearest(
    placed: readonly Placed[],
    spot: number,
  ): { reach: number; color: number; nearest: number } {
    const { parts } = this.#spots;
    let best = Number.POSITIVE_INFINITY;
    let color = -1;
    let nearest = -1;
    const x = this.#centerX[spot];
    const y = this.#centerY[spot];
    for (const point of placed) {
      if (parts[point.spot] !== parts[spot]) continue;
      const distance = (point.x - x) ** 2 + (point.y - y) ** 2;
      if (distance < best) {
        best = distance;
        color = point.color;
        nearest = point.spot;
      }
    }
    return { reach: best * this.#scale, color, nearest };
  }

  /** Bring the land counts and each spot's nearest point up to the points. */
  #refreshCounts(): void {
    const { cells } = this.#spots;
    gridCounts(
      this.#spots.grid,
      this.#mapPoints(this.#placed),
      this.#gridCounts,
    );
    for (let spot = 0; spot < this.#spotCount; spot++) {
      let total = 0;
      for (let color = 0; color < MAX_COLORS; color++) {
        const count = this.#gridCounts[cells[spot] * MAX_COLORS + color];
        this.#counts[spot * MAX_COLORS + color] = count;
        total += count;
      }
      this.#totals[spot] = total;
      const { reach, color, nearest } = this.#nearest(this.#placed, spot);
      this.#reach[spot] = reach;
      this.#nearestColor[spot] = color;
      this.#nearestSpot[spot] = nearest;
    }
  }

  /** The spot nearest the middle of a part's land, or -1 when it has none. */
  #middleSpot(part: number): number {
    const spots = this.#spots;
    let sumColumns = 0;
    let sumRows = 0;
    let total = 0;
    for (let spot = 0; spot < this.#spotCount; spot++) {
      if (spots.parts[spot] !== part) continue;
      sumColumns += this.#columns[spot];
      sumRows += this.#rows[spot];
      total++;
    }
    let middle = -1;
    let nearest = Number.POSITIVE_INFINITY;
    for (let spot = 0; spot < this.#spotCount; spot++) {
      if (spots.parts[spot] !== part) continue;
      const distance =
        (this.#columns[spot] - sumColumns / total) ** 2 +
        (this.#rows[spot] - sumRows / total) ** 2;
      if (distance < nearest) {
        nearest = distance;
        middle = spot;
      }
    }
    return middle;
  }

  /** Take `placed` as the points, with a point added at the middle of any part with land but none. */
  #begin(placed: Placed[]): void {
    const filled = new Set(placed.map(({ spot }) => this.#spots.parts[spot]));
    PART_IDS.forEach((_, part) => {
      const middle = filled.has(part) ? -1 : this.#middleSpot(part);
      if (middle >= 0) placed.push(this.#at(middle, 0));
    });
    this.#take(placed, this.#trial(placed));
    this.#pending = new Set(placed.map(({ spot }) => spot));
  }

  /**
   * Start dense: a point on every spot `START_STEP` cells apart each way,
   * colored by `startColored`.
   */
  startDense(): void {
    this.#startColored(this.#coarseSpots().map((spot) => this.#at(spot, 0)));
  }

  /** The spots `START_STEP` cells apart each way. */
  #coarseSpots(): number[] {
    const offset = START_STEP >> 1;
    return Array.from({ length: this.#spotCount }, (_, spot) => spot).filter(
      (spot) =>
        this.#columns[spot] % START_STEP === offset &&
        this.#rows[spot] % START_STEP === offset,
    );
  }

  /**
   * Give every color short of `MIN_COLOR_LAND` that much, one color at a
   * time, wherever it raises the loss least (`#patch`), without taking
   * another color below it. Whether every color then has it.
   */
  fillColors(): boolean {
    for (let color = 0; color < this.#groupCount; color++) {
      if (this.#land[color] >= MIN_COLOR_LAND) continue;
      const patches = this.#coarseSpots()
        .flatMap((spot) => this.#patch(spot, color) ?? [])
        .sort((first, second) => first.bound - second.bound)
        .slice(0, ADD_SHORTLIST)
        .map(({ placed, change }) => ({
          placed,
          trial: { ...change, loss: this.#objective.evaluate(change) },
        }));
      if (patches.length === 0) return false;
      const best = patches.reduce((least, other) =>
        other.trial.loss < least.trial.loss ? other : least,
      );
      this.#take(best.placed, best.trial);
    }
    return true;
  }

  /**
   * The points with `color` given `MIN_COLOR_LAND` around a spot, by a point
   * there and then recoloring its part's others, nearest first, with the
   * change that makes and its quick score; null if that can't be done or takes too much from another color.
   */
  #patch(
    spot: number,
    color: number,
  ): { placed: Placed[]; change: Change; bound: number } | null {
    const { parts } = this.#spots;
    const distance = (other: Placed) =>
      (this.#columns[other.spot] - this.#columns[spot]) ** 2 +
      (this.#rows[other.spot] - this.#rows[spot]) ** 2;
    const nearby = this.#placed
      .filter((other) => parts[other.spot] === parts[spot])
      .sort((first, second) => distance(first) - distance(second));
    const placed = this.#placed.filter((other) => other.spot !== spot);
    placed.push(this.#at(spot, color));
    for (const next of [null, ...nearby]) {
      if (next) {
        if (next.spot === spot || next.color === color) continue;
        placed[placed.findIndex((other) => other.spot === next.spot)] = {
          ...next,
          color,
        };
      }
      const change = this.#recount(placed);
      if (this.#landAfter(change)[color] < MIN_COLOR_LAND) continue;
      return this.#allows(change)
        ? { placed, change, bound: this.#objective.estimate(change) }
        : null;
    }
    return null;
  }

  /**
   * Start with a point at each of `places` (one per spot, those off the
   * land dropped), colored by `startColored`: where an answer put its
   * points, say, whatever their colors.
   */
  startAt(places: readonly { x: number; y: number }[]): void {
    const placed: Placed[] = [];
    const taken = new Set<number>();
    for (const { x, y } of places) {
      const found = this.#placeAt(x, y, 0);
      if (found && !taken.has(found.spot)) {
        taken.add(found.spot);
        placed.push(found);
      }
    }
    this.#startColored(placed);
  }

  /**
   * Start from `placed`, plus a point in the middle of each part without
   * one, colored as if each colored its nearest land wholly: the coloring
   * `colorPlaces` finds from the objective's `forEachSolidPair`.
   */
  #startColored(placed: Placed[]): void {
    const spots = this.#spots;
    const parts = new Set(placed.map(({ spot }) => spots.parts[spot]));
    PART_IDS.forEach((_, part) => {
      const middle = parts.has(part) ? -1 : this.#middleSpot(part);
      if (middle >= 0) placed.push(this.#at(middle, 0));
    });
    const count = placed.length;
    const owner = new Int32Array(this.#spotCount);
    for (let spot = 0; spot < this.#spotCount; spot++) {
      let nearest = Number.POSITIVE_INFINITY;
      placed.forEach((place, index) => {
        if (spots.parts[place.spot] !== spots.parts[spot]) return;
        const distance =
          (this.#columns[place.spot] - this.#columns[spot]) ** 2 +
          (this.#rows[place.spot] - this.#rows[spot]) ** 2;
        if (distance < nearest) {
          nearest = distance;
          owner[spot] = index;
        }
      });
    }
    const costs = new Float64Array(count * count);
    this.#objective.forEachSolidPair((first, second, cost) => {
      const from = owner[first];
      const to = owner[second];
      if (from === to) return;
      costs[from * count + to] += cost;
      costs[to * count + from] += cost;
    });
    const labels = colorPlaces(
      costs,
      count,
      this.#groupCount,
      seededRandom(this.#groupCount),
    );
    this.#begin(
      placed.map((place, index) => ({ ...place, color: labels[index] })),
    );
  }

  /**
   * Start from a points map, where its points are, dropping those of colors
   * past `groupCount`, off the land or in a cell another already holds.
   */
  startFrom(points: readonly MapPoint[]): void {
    const placed: Placed[] = [];
    const taken = new Set<number>();
    for (const point of points) {
      if (point.color >= this.#groupCount) continue;
      const found = this.#placeAt(point.x, point.y, point.color);
      if (found && !taken.has(found.spot)) {
        taken.add(found.spot);
        placed.push(found);
      }
    }
    this.#begin(placed);
  }

  /**
   * Recolor and move the points worth retrying, one at a time, until none
   * is left: those near a change since they were last tried. For each, every
   * recolor and move gets the objective's quick score; the
   * `POLISH_SHORTLIST` scored lowest are worked out in full, and the best of
   * them is taken if it lowers the loss. Whether any was.
   */
  polish(): boolean {
    const spots = this.#spots;
    let improved = false;
    for (const spot of this.#pending) {
      this.#pending.delete(spot);
      const index = this.#placed.findIndex((placed) => placed.spot === spot);
      if (index < 0) continue;
      const point = this.#placed[index];
      const options: Placed[][] = [];
      for (let other = 0; other < this.#groupCount; other++) {
        if (other !== point.color)
          options.push(this.#placed.with(index, { ...point, color: other }));
      }
      const occupied = new Set(this.#placed.map((placed) => placed.spot));
      const { spacing } = spots.grid;
      for (const [across, down] of MOVES) {
        const target = this.#placeAt(
          point.x + across * spacing,
          point.y + down * spacing,
          point.color,
        );
        if (
          target &&
          !occupied.has(target.spot) &&
          spots.parts[target.spot] === spots.parts[spot]
        )
          options.push(this.#placed.with(index, target));
      }
      if (this.#takeBest(options, POLISH_SHORTLIST, this.#groupCount - 1))
        improved = true;
    }
    return improved;
  }

  /** Mark every point as worth retrying. */
  retryAll(): void {
    this.#pending = new Set(this.#placed.map(({ spot }) => spot));
  }

  /**
   * Remove a point, other than the last in its part, if that lowers the
   * loss: every removal gets the objective's quick score, and the
   * `POLISH_SHORTLIST` scored lowest are worked out in full. Whether one
   * was removed.
   */
  remove(): boolean {
    const { parts } = this.#spots;
    const inPart = new Map<number, number>();
    for (const { spot } of this.#placed)
      inPart.set(parts[spot], (inPart.get(parts[spot]) ?? 0) + 1);
    const options: Placed[][] = [];
    this.#placed.forEach(({ spot }, index) => {
      if ((inPart.get(parts[spot]) ?? 0) > 1)
        options.push(this.#placed.toSpliced(index, 1));
    });
    return this.#takeBest(options, POLISH_SHORTLIST);
  }

  /**
   * Of `options` that leave every color its land (`#allows`), work out in
   * full the `shortlist` whose quick score is lowest, and take the best if
   * it lowers the loss; whether it did.
   */
  #takeBest(
    options: readonly Placed[][],
    shortlist: number,
    alwaysCount = 0,
  ): boolean {
    const scored = options.slice(alwaysCount).flatMap((placed) => {
      const trial = this.#trial(placed, false);
      return this.#allows(trial) ? [{ placed, bound: trial.loss }] : [];
    });
    scored.sort((first, second) => first.bound - second.bound);
    const chosen = [
      ...options.slice(0, alwaysCount),
      ...scored.slice(0, shortlist).map(({ placed }) => placed),
    ];
    let best: { placed: Placed[]; trial: Trial } | null = null;
    for (const placed of chosen) {
      const trial = this.#trial(placed);
      if ((!best || trial.loss < best.trial.loss) && this.#allows(trial))
        best = { placed, trial };
    }
    if (best && best.trial.loss < this.loss - this.#objective.rounding) {
      this.#take(best.placed, best.trial);
      return true;
    } else {
      return false;
    }
  }

  /**
   * Add a point, of any color at any free spot, if one lowers the loss and
   * leaves every color its land (`#allows`); whether one did. Every addition gets the objective's quick score; the
   * `ADD_SHORTLIST` scored lowest are worked out in full, and the best of them is taken if it lowers the loss.
   */
  add(): boolean {
    const scored: { spot: number; color: number; bound: number }[] = [];
    const occupied = new Set(this.#placed.map((placed) => placed.spot));
    for (let spot = 0; spot < this.#spotCount; spot++) {
      if (occupied.has(spot)) continue;
      this.#additionScores(spot).forEach((bound, color) => {
        scored.push({ spot, color, bound });
      });
    }
    scored.sort((first, second) => first.bound - second.bound);
    let best: { placed: Placed[]; trial: Trial } | null = null;
    for (const { spot, color } of scored.slice(0, ADD_SHORTLIST)) {
      const placed = [...this.#placed, this.#at(spot, color)];
      const trial = this.#trial(placed);
      if ((!best || trial.loss < best.trial.loss) && this.#allows(trial))
        best = { placed, trial };
    }
    if (best && best.trial.loss < this.loss - this.#objective.rounding) {
      this.#take(best.placed, best.trial);
      return true;
    } else {
      return false;
    }
  }

  /**
   * For a new point at `spot`, in each color, the objective's quick score.
   * Only the land the new point would take changes hands, so only the disks of those land cells are redrawn: each loses its old
   * reach in its old color and gains its smaller new one in the new color.
   */
  #additionScores(spot: number): Float64Array {
    const groupCount = this.#groupCount;
    const spots = this.#spots;
    const { columns, rows } = spots.grid;
    const part = spots.parts[spot];
    const [firstColumn, firstRow, lastColumn, lastRow] =
      spots.grid.partBoxes[part];
    const column = this.#columns[spot];
    const row = this.#rows[spot];
    const stride = columns + 1;
    const plane = stride * rows;
    const diffs = this.#diffs;
    let boxLeft = lastColumn;
    let boxRight = firstColumn;
    let boxTop = lastRow;
    let boxBottom = firstRow;
    const disk = (
      centerColumn: number,
      centerRow: number,
      reach: number,
      offset: number,
    ) => {
      const rowsAway = Math.ceil(Math.sqrt(reach)) - 1;
      const from = Math.max(firstRow, centerRow - rowsAway);
      const to = Math.min(lastRow, centerRow + rowsAway);
      for (let other = from; other <= to; other++) {
        const halfWidth =
          Math.ceil(Math.sqrt(reach - (other - centerRow) ** 2)) - 1;
        if (halfWidth < 0) continue;
        const start = Math.max(firstColumn, centerColumn - halfWidth);
        const end = Math.min(lastColumn, centerColumn + halfWidth);
        if (start > end) continue;
        diffs[offset + other * stride + start]++;
        diffs[offset + other * stride + end + 1]--;
        boxLeft = Math.min(boxLeft, start);
        boxRight = Math.max(boxRight, end);
        boxTop = Math.min(boxTop, other);
        boxBottom = Math.max(boxBottom, other);
      }
    };
    for (let other = 0; other < this.#spotCount; other++) {
      if (spots.parts[other] !== part) continue;
      const distance =
        (this.#columns[other] - column) ** 2 + (this.#rows[other] - row) ** 2;
      if (distance >= this.#reach[other]) continue;
      disk(
        this.#columns[other],
        this.#rows[other],
        this.#reach[other],
        this.#nearestColor[other] * plane,
      );
      disk(
        this.#columns[other],
        this.#rows[other],
        distance,
        MAX_COLORS * plane,
      );
    }
    const changed: number[] = [];
    // Per changed spot: the land it loses by color, then the land it gains.
    const moved: number[] = [];
    const lost = new Int32Array(MAX_COLORS + 1);
    for (let other = boxTop; other <= boxBottom; other++) {
      lost.fill(0);
      for (let across = boxLeft; across <= boxRight + 1; across++) {
        let any = false;
        for (let color = 0; color <= MAX_COLORS; color++) {
          const at = color * plane + other * stride + across;
          lost[color] += diffs[at];
          diffs[at] = 0;
          if (lost[color] !== 0) any = true;
        }
        if (!any || across > boxRight) continue;
        const target = spots.spotOf[other * columns + across];
        if (target < 0 || spots.parts[target] !== part) continue;
        changed.push(target);
        for (let color = 0; color <= MAX_COLORS; color++)
          moved.push(lost[color]);
      }
    }
    // A changed spot's new shares are `base + gained e_c` for the new
    // point's color c.
    const base = new Float64Array(changed.length * groupCount);
    const gainedShares = new Float64Array(changed.length);
    changed.forEach((target, index) => {
      const at = index * (MAX_COLORS + 1);
      let total = this.#totals[target] + moved[at + MAX_COLORS];
      for (let color = 0; color < MAX_COLORS; color++)
        total -= moved[at + color];
      // On the new point itself no land is nearer it: wholly its color.
      gainedShares[index] = total > 0 ? moved[at + MAX_COLORS] / total : 1;
      if (total <= 0) return;
      for (let color = 0; color < groupCount; color++) {
        base[index * groupCount + color] =
          (this.#counts[target * MAX_COLORS + color] - moved[at + color]) /
          total;
      }
    });
    return (
      this.#objective.estimateAdditions?.(changed, base, gainedShares) ??
      new Float64Array(0)
    );
  }
}

/** How far `findConsensus` has got. */
export interface SearchProgress {
  /** Changes it has made, whatever the start. */
  changes: number;
  /** Whether it is on the first step of the absolute loss's search, removing points. */
  removing: boolean;
}

/** Where a search starts from; the best of them is kept. */
export interface SearchStarts {
  /** Whether to start with points all over the land (`startDense`); true by default. */
  dense?: boolean;
  /** Maps to start from as they are (`startFrom`). */
  starts?: readonly (readonly MapPoint[])[];
  /** Places to start with a point at, colored afresh (`startAt`). */
  placeStarts?: readonly (readonly { x: number; y: number }[])[];
}

/**
 * The answer with the least mean `mixLoss` against all of `answers`, those
 * `problem` was prepared from, with colors past `groupCount` folded into the
 * first ones; the first of them on a tie. Calls `onAnswer` after each.
 */
export function closestAnswer(
  problem: MixProblem,
  answers: readonly (readonly MapPoint[])[],
  groupCount: number,
  onAnswer: () => void = () => {},
): MapPoint[] {
  const { spots, lossFloors } = problem;
  let closest: MapPoint[] = [];
  let least = Number.POSITIVE_INFINITY;
  answers.forEach((answer, index) => {
    const whole = answer.every(({ color }) => color < groupCount);
    if (!whole || lossFloors[index] < least) {
      const folded = whole ? [...answer] : foldColors(answer, groupCount);
      const loss = meanMixLoss(problem, spotShares(spots, folded), least);
      if (whole) lossFloors[index] = loss;
      if (loss < least) {
        least = loss;
        closest = folded;
      }
    }
    onAnswer();
  });
  return closest;
}

/** A map with colors past `groupCount` folded into the first ones. */
export function foldColors(
  points: readonly MapPoint[],
  groupCount: number,
): MapPoint[] {
  return points.map((point) => ({ ...point, color: point.color % groupCount }));
}

/**
 * The points map closest to the answers a problem was prepared from, with
 * each of its `groupCount` colors plain on at least `MIN_COLOR_LAND` of the
 * land: the least mean `mixLoss` for a `MixProblem`, or
 * `pairLoss` for a `ConsensusProblem`. Its points sit on the problem's
 * spots, anywhere on the land. It starts dense (`startDense`) unless told
 * not to, and from each of `starts` too, such as an answer, and at each of
 * `placeStarts` (`startAt`), such as where an answer put its points, and
 * keeps the best. Colors a start is short of are put in first, where they
 * cost least (`fillColors`).
 *
 * With the absolute loss it then removes points one at a time, each the one
 * that lowers the loss most, until none does; recolors and moves the rest
 * until that doesn't help; and removes any that are no use after that. With
 * the squared loss it recolors and moves points near the last change, then
 * removes the point or else adds the point, of any color at any free spot,
 * that lowers the loss most, stopping when no recolor, move, removal or
 * addition does. `onProgress` hears of each change taken. Null when no
 * start has room for every color.
 */
export function findConsensus(
  problem: ConsensusProblem | MixProblem,
  groupCount: number,
  onProgress: (progress: SearchProgress) => void = () => {},
  { dense = true, starts = [], placeStarts = [] }: SearchStarts = {},
): ConsensusResult | null {
  let best: ConsensusResult | null = null;
  const begins: ((search: ConsensusSearch) => void)[] = [
    ...(dense ? [(search: ConsensusSearch) => search.startDense()] : []),
    ...starts.map(
      (start) => (search: ConsensusSearch) => search.startFrom(start),
    ),
    ...placeStarts.map(
      (places) => (search: ConsensusSearch) => search.startAt(places),
    ),
  ];
  let changes = 0;
  for (const begin of begins) {
    let removing = problem.kind === "absolute";
    const search = new ConsensusSearch(problem, groupCount, () => {
      onProgress({ changes, removing });
      changes++;
    });
    begin(search);
    if (!search.fillColors()) continue;
    if (problem.kind === "absolute") {
      while (search.remove());
      removing = false;
      search.polish();
      while (search.remove());
    } else {
      for (;;) {
        search.polish();
        if (search.remove() || search.add()) continue;
        search.retryAll();
        if (!search.polish()) break;
      }
    }
    if (!best || search.loss < best.loss)
      best = { points: search.points, loss: search.loss };
  }
  return best;
}

/** How a person's map and the consensus line up. */
export interface Matched {
  /** For each consensus color, the person's color it is shown in. */
  recolor: number[];
  /** The share of the land where both maps' strongest colors match, once recolored. */
  agreement: number;
}

/**
 * The person's color each consensus color is shown in: the one-to-one
 * matching with the most overlap `∫ f_h q_c` in all; and the share of the
 * land where the strongest colors then agree, the lower color on a tie.
 * Both maps have `groupCount` colors.
 */
export function matchToMine(
  weights: ArrayLike<number>,
  consensus: ArrayLike<number>,
  mine: ArrayLike<number>,
  groupCount: number,
): Matched {
  const table = overlaps(weights, consensus, mine);
  const { rename } = matchOverlaps(table, groupCount, MAX_COLORS);
  const strongest = (shares: ArrayLike<number>, spot: number) => {
    let top = 0;
    for (let color = 1; color < MAX_COLORS; color++) {
      if (shares[spot * MAX_COLORS + color] > shares[spot * MAX_COLORS + top])
        top = color;
    }
    return top;
  };
  let agreement = 0;
  for (let spot = 0; spot < weights.length; spot++) {
    if (rename[strongest(consensus, spot)] === strongest(mine, spot))
      agreement += weights[spot];
  }
  return { recolor: [...rename], agreement };
}
