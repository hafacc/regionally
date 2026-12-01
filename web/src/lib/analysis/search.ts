import type { Positions } from "./positions";
import { type Random, randomInt, shuffle } from "./random";
import type { Scorer } from "./scorer";

/** One way to divide the map: a polished grouping and its loss. */
export interface Way {
  /** Group per piece. */
  labels: Int8Array;
  /** Loss in bits. */
  loss: number;
}

/** How hard the search looks; every field has a default. */
export interface SearchSettings {
  /** Starts read off the positions by weighted k-means. */
  restarts: number;
  /** Large jumps tried from ways already found. */
  jumps: number;
  /** Greedy sweeps allowed when polishing a grouping. */
  polishSweeps: number;
  /** Groupings that differ in at most this many pieces are one way. */
  mergePieces: number;
  /** Most ways kept, lowest loss first. */
  maxWays: number;
}

/** Search settings sized for a map of `pieceCount` pieces. */
export function defaultSearchSettings(pieceCount: number): SearchSettings {
  return {
    restarts: 12,
    jumps: 36,
    polishSweeps: 30,
    mergePieces: mergeThreshold(pieceCount),
    maxWays: 40,
  };
}

/** Pieces two groupings may differ in and still be one way: 1%, at least 2. */
export function mergeThreshold(pieceCount: number): number {
  return Math.max(2, Math.ceil(pieceCount / 100));
}

/** Move pieces one at a time to whichever group lowers the loss most. */
export function descend(
  scorer: Scorer,
  random: Random,
  maxSweeps: number,
): void {
  const order = Array.from({ length: scorer.pieceCount }, (_, index) => index);
  for (let round = 0; round < maxSweeps; round++) {
    let moved = false;
    for (const piece of shuffle(random, order)) {
      if (!scorer.canMove(piece)) continue;
      const target = scorer.bestMove(piece, -1e-12);
      if (target >= 0) {
        scorer.move(piece, target, scorer.lastBestDelta);
        moved = true;
      }
    }
    if (!moved) break;
  }
  scorer.recompute();
}

function squaredDistance(
  positions: Positions,
  piece: number,
  center: Float64Array,
  centerIndex: number,
): number {
  const dimensions = positions.dimensions;
  const base = piece * dimensions;
  const centerBase = centerIndex * dimensions;
  let sum = 0;
  for (let axis = 0; axis < dimensions; axis++) {
    sum +=
      (positions.coordinates[base + axis] - center[centerBase + axis]) ** 2;
  }
  return sum;
}

/**
 * A k-grouping read off the positions: weighted k-means, seeded the k-means++
 * way, so different random numbers give different, sensible starts. Every
 * group ends up with at least one piece.
 */
export function kMeansGrouping(
  positions: Positions,
  pieceShares: Float64Array,
  groupCount: number,
  random: Random,
  iterations = 25,
): Int8Array {
  const { pieceCount, dimensions, coordinates } = positions;
  const centers = new Float64Array(groupCount * dimensions);
  const nearest = new Float64Array(pieceCount).fill(Number.POSITIVE_INFINITY);
  const setCenter = (group: number, piece: number) => {
    for (let axis = 0; axis < dimensions; axis++) {
      centers[group * dimensions + axis] =
        coordinates[piece * dimensions + axis];
    }
  };
  setCenter(0, randomInt(random, pieceCount));
  for (let group = 1; group < groupCount; group++) {
    let total = 0;
    for (let piece = 0; piece < pieceCount; piece++) {
      nearest[piece] = Math.min(
        nearest[piece],
        squaredDistance(positions, piece, centers, group - 1),
      );
      total += pieceShares[piece] * nearest[piece];
    }
    let pick = randomInt(random, pieceCount);
    if (total > 0) {
      let remaining = random() * total;
      for (let piece = 0; piece < pieceCount; piece++) {
        remaining -= pieceShares[piece] * nearest[piece];
        if (remaining <= 0) {
          pick = piece;
          break;
        }
      }
    }
    setCenter(group, pick);
  }
  const labels = new Int8Array(pieceCount);
  const mass = new Float64Array(groupCount);
  for (let round = 0; round < iterations; round++) {
    let changed = false;
    for (let piece = 0; piece < pieceCount; piece++) {
      let best = 0;
      let bestDistance = Number.POSITIVE_INFINITY;
      for (let group = 0; group < groupCount; group++) {
        const distance = squaredDistance(positions, piece, centers, group);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = group;
        }
      }
      if (labels[piece] !== best) {
        changed = true;
        labels[piece] = best;
      }
    }
    centers.fill(0);
    mass.fill(0);
    for (let piece = 0; piece < pieceCount; piece++) {
      const group = labels[piece];
      mass[group] += pieceShares[piece];
      for (let axis = 0; axis < dimensions; axis++) {
        centers[group * dimensions + axis] +=
          pieceShares[piece] * coordinates[piece * dimensions + axis];
      }
    }
    for (let group = 0; group < groupCount; group++) {
      for (let axis = 0; axis < dimensions; axis++) {
        if (mass[group] > 0) centers[group * dimensions + axis] /= mass[group];
      }
    }
    if (!changed && round > 0) break;
  }
  return withEveryGroup(labels, groupCount, random);
}

/** Give each empty group one piece taken from a group that has several. */
function withEveryGroup(
  labels: Int8Array,
  groupCount: number,
  random: Random,
): Int8Array {
  const sizes = new Int32Array(groupCount);
  for (const label of labels) sizes[label]++;
  for (let group = 0; group < groupCount; group++) {
    if (sizes[group] > 0) continue;
    let piece = randomInt(random, labels.length);
    while (sizes[labels[piece]] <= 1) piece = randomInt(random, labels.length);
    sizes[labels[piece]]--;
    labels[piece] = group;
    sizes[group]++;
  }
  return labels;
}

/**
 * A large jump: take a random piece and the pieces nearest it in position
 * (a log-uniform number of them, from one piece to half the map), and swap
 * two groups' labels inside that ball. Pieces people group together move
 * together, so one jump can carry a grouping to a very different one.
 */
export function ballSwap(
  labels: Int8Array,
  positions: Positions,
  groupCount: number,
  random: Random,
): Int8Array {
  const pieceCount = labels.length;
  const center = randomInt(random, pieceCount);
  const size = Math.max(
    1,
    Math.round(Math.exp(random() * Math.log(Math.max(1, pieceCount / 2)))),
  );
  const centerPoint = positions.coordinates.slice(
    center * positions.dimensions,
    (center + 1) * positions.dimensions,
  );
  const distances = Array.from({ length: pieceCount }, (_, piece) => ({
    piece,
    distance: squaredDistance(positions, piece, centerPoint, 0),
  })).sort((left, right) => left.distance - right.distance);
  const from = labels[center];
  let to = randomInt(random, groupCount - 1);
  if (to >= from) to++;
  const result = labels.slice();
  for (let index = 0; index < size; index++) {
    const piece = distances[index].piece;
    if (result[piece] === from) {
      result[piece] = to;
    } else if (result[piece] === to) {
      result[piece] = from;
    }
  }
  return withEveryGroup(result, groupCount, random);
}

/**
 * Pieces two groupings disagree on once their groups are matched up as well
 * as possible (an exact assignment over at most 8 groups).
 */
export function groupingDistance(
  left: ArrayLike<number>,
  right: ArrayLike<number>,
  groupCount: number,
): number {
  const { matched } = bestMatching(left, right, groupCount);
  return left.length - matched;
}

function bestMatching(
  left: ArrayLike<number>,
  right: ArrayLike<number>,
  groupCount: number,
): { matched: number; rename: Int8Array } {
  const overlap = new Int32Array(groupCount * groupCount);
  for (let piece = 0; piece < left.length; piece++) {
    overlap[left[piece] * groupCount + right[piece]]++;
  }
  // best[mask]: most pieces kept matching the first popcount(mask) left
  // groups to the right groups in mask.
  const states = 1 << groupCount;
  const best = new Int32Array(states).fill(-1);
  const choice = new Int8Array(states).fill(-1);
  best[0] = 0;
  for (let mask = 0; mask < states; mask++) {
    if (best[mask] < 0) continue;
    let assigned = 0;
    for (let bits = mask; bits; bits &= bits - 1) assigned++;
    if (assigned >= groupCount) continue;
    for (let target = 0; target < groupCount; target++) {
      if (mask & (1 << target)) continue;
      const next = mask | (1 << target);
      const value = best[mask] + overlap[assigned * groupCount + target];
      if (value > best[next]) {
        best[next] = value;
        choice[next] = target;
      }
    }
  }
  const rename = new Int8Array(groupCount);
  let mask = states - 1;
  for (let group = groupCount - 1; group >= 0; group--) {
    const target = choice[mask];
    rename[group] = target;
    mask &= ~(1 << target);
  }
  return { matched: best[states - 1], rename };
}

/** Rename `labels`' groups to match `reference`'s as closely as possible. */
export function alignTo(
  labels: ArrayLike<number>,
  reference: ArrayLike<number>,
  groupCount: number,
): Int8Array {
  const { rename } = bestMatching(labels, reference, groupCount);
  return Int8Array.from(labels, (label) => rename[label]);
}

/**
 * Find the ways to divide the map into `scorer.groupCount` groups: polish
 * starts read off the positions (and any `extraStarts`), then from ways
 * already found try large jumps (`ballSwap`, which at its smallest moves a
 * single piece) and polish where they land. Groupings within
 * `mergePieces` of each other are one way, kept at its lowest loss. Lowest
 * loss first.
 */
export function searchWays(
  scorer: Scorer,
  positions: Positions,
  pieceShares: Float64Array,
  random: Random,
  settings: SearchSettings,
  extraStarts: readonly ArrayLike<number>[] = [],
): Way[] {
  const groupCount = scorer.groupCount;
  const ways: Way[] = [];
  const consider = (start: ArrayLike<number>) => {
    scorer.load(start);
    descend(scorer, random, settings.polishSweeps);
    const loss = scorer.score();
    const labels = scorer.labels.slice();
    const same = ways.find(
      (way) =>
        groupingDistance(way.labels, labels, groupCount) <=
        settings.mergePieces,
    );
    if (!same) {
      ways.push({ labels, loss });
    } else if (loss < same.loss - 1e-12) {
      same.labels = labels;
      same.loss = loss;
    }
  };
  for (const start of extraStarts) consider(start);
  for (let restart = 0; restart < settings.restarts; restart++) {
    consider(kMeansGrouping(positions, pieceShares, groupCount, random));
  }
  for (let jump = 0; jump < settings.jumps && ways.length > 0; jump++) {
    ways.sort((left, right) => left.loss - right.loss);
    // Jump mostly from the better ways, sometimes from any.
    const from =
      random() < 0.7
        ? ways[randomInt(random, Math.min(4, ways.length))]
        : ways[randomInt(random, ways.length)];
    consider(ballSwap(from.labels, positions, groupCount, random));
  }
  ways.sort((left, right) => left.loss - right.loss);
  return ways.slice(0, settings.maxWays);
}
