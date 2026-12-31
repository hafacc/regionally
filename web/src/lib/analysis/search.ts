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
  /** Most ways kept, lowest loss first. */
  maxWays: number;
}

/** The usual search settings. */
export function defaultSearchSettings(): SearchSettings {
  return {
    restarts: 12,
    jumps: 36,
    polishSweeps: 30,
    maxWays: 40,
  };
}

/**
 * Each piece's nearest pieces in position, both ways round (a piece is
 * another's neighbor if either is among the other's nearest), as lists:
 * piece `p`'s are `ids[start[p]]` up to `ids[start[p + 1]]`.
 */
export interface Neighbors {
  /** Where each piece's list starts; one past the end at the end. */
  start: Int32Array;
  /** The neighbors, list after list. */
  ids: Int32Array;
}

/**
 * Each piece's `count` nearest pieces in position, made symmetric, and the
 * pieces `adjacent` lists for it (those sharing a border on the map).
 */
export function nearestNeighbors(
  positions: Positions,
  count: number,
  adjacent: readonly (readonly number[])[] = [],
): Neighbors {
  const { pieceCount, dimensions, coordinates } = positions;
  const kept = Math.min(count, pieceCount - 1);
  const nearest = new Int32Array(pieceCount * kept);
  const bestIds = new Int32Array(kept);
  const bestDistances = new Float64Array(kept);
  for (let piece = 0; piece < pieceCount; piece++) {
    bestDistances.fill(Number.POSITIVE_INFINITY);
    bestIds.fill(-1);
    const base = piece * dimensions;
    for (let other = 0; other < pieceCount; other++) {
      if (other === piece) continue;
      const otherBase = other * dimensions;
      const worst = bestDistances[kept - 1];
      let distance = 0;
      // The first axes carry the most, so most pieces are ruled out early.
      for (let axis = 0; axis < dimensions && distance < worst; axis++) {
        distance +=
          (coordinates[base + axis] - coordinates[otherBase + axis]) ** 2;
      }
      if (distance >= worst) continue;
      // Insertion into the sorted list of the nearest so far.
      let slot = kept - 1;
      while (slot > 0 && bestDistances[slot - 1] > distance) {
        bestDistances[slot] = bestDistances[slot - 1];
        bestIds[slot] = bestIds[slot - 1];
        slot--;
      }
      bestDistances[slot] = distance;
      bestIds[slot] = other;
    }
    nearest.set(bestIds, piece * kept);
  }
  const lists = Array.from({ length: pieceCount }, () => new Set<number>());
  for (let piece = 0; piece < pieceCount; piece++) {
    for (let slot = 0; slot < kept; slot++) {
      const other = nearest[piece * kept + slot];
      if (other < 0) continue;
      lists[piece].add(other);
      lists[other].add(piece);
    }
  }
  adjacent.forEach((others, piece) => {
    for (const other of others) {
      lists[piece].add(other);
      lists[other].add(piece);
    }
  });
  const start = new Int32Array(pieceCount + 1);
  lists.forEach((list, piece) => {
    start[piece + 1] = start[piece] + list.size;
  });
  const ids = new Int32Array(start[pieceCount]);
  lists.forEach((list, piece) => {
    ids.set([...list], start[piece]);
  });
  return { start, ids };
}

/**
 * Move pieces one at a time to whichever group lowers the loss most, until
 * no move does or `maxSweeps` sweeps are done.
 *
 * With `neighbors`, a piece may only move to a group one of its neighbors is
 * in, a piece with none in another group is skipped, and after the first
 * sweep only the pieces next to a move are tried again; once those settle,
 * one more sweep over every piece checks that nothing else wants to move.
 * On a map of thousands of pieces that prices a few hundred instead of all.
 */
export function descend(
  scorer: Scorer,
  random: Random,
  maxSweeps: number,
  neighbors?: Neighbors,
): void {
  const pieceCount = scorer.pieceCount;
  const order = Array.from({ length: pieceCount }, (_, index) => index);
  if (!neighbors) {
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
  } else {
    const { start, ids } = neighbors;
    const labels = scorer.labels;
    const allowed = new Uint8Array(scorer.groupCount);
    const marked = new Uint8Array(pieceCount);
    let active = order;
    let full = true;
    for (let round = 0; round < maxSweeps; round++) {
      marked.fill(0);
      let moved = false;
      for (const piece of shuffle(random, active)) {
        if (!scorer.canMove(piece)) continue;
        allowed.fill(0);
        let any = false;
        const own = labels[piece];
        for (let slot = start[piece]; slot < start[piece + 1]; slot++) {
          const group = labels[ids[slot]];
          if (group !== own) {
            allowed[group] = 1;
            any = true;
          }
        }
        if (!any) continue;
        const target = scorer.bestMove(piece, -1e-12, allowed);
        if (target >= 0) {
          scorer.move(piece, target, scorer.lastBestDelta);
          moved = true;
          marked[piece] = 1;
          for (let slot = start[piece]; slot < start[piece + 1]; slot++) {
            marked[ids[slot]] = 1;
          }
        }
      }
      if (!moved && full) break;
      full = !moved;
      active = full ? order : order.filter((piece) => marked[piece]);
    }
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
 * as possible (an exact assignment over at most 8 groups); with `weights`,
 * their total weight instead.
 */
export function groupingDistance(
  left: ArrayLike<number>,
  right: ArrayLike<number>,
  groupCount: number,
  weights?: ArrayLike<number>,
): number {
  const { matched } = bestMatching(left, right, groupCount, weights);
  if (weights) {
    let total = 0;
    for (let piece = 0; piece < weights.length; piece++) {
      total += weights[piece];
    }
    return total - matched;
  } else {
    return left.length - matched;
  }
}

/** A renaming of one grouping's groups onto another's. */
export interface Matching {
  /** How much falls in matching groups, once renamed. */
  matched: number;
  /** Each group's new name. */
  rename: Int8Array;
}

/**
 * The renaming of `left`'s groups onto `right`'s that keeps the most pieces
 * (or weight, with `weights`) in matching groups, and how much it keeps: an
 * exact assignment by dynamic programming over subsets, fine for up to about
 * 8 groups.
 */
export function bestMatching(
  left: ArrayLike<number>,
  right: ArrayLike<number>,
  groupCount: number,
  weights?: ArrayLike<number>,
): Matching {
  const overlap = new Float64Array(groupCount * groupCount);
  for (let piece = 0; piece < left.length; piece++) {
    overlap[left[piece] * groupCount + right[piece]] += weights
      ? weights[piece]
      : 1;
  }
  return matchOverlaps(overlap, groupCount);
}

/**
 * The one-to-one renaming that keeps the most of `overlap`, whose
 * `left * stride + right` entry is what the left and right group share.
 */
export function matchOverlaps(
  overlap: ArrayLike<number>,
  groupCount: number,
  stride = groupCount,
): Matching {
  // best[mask]: most pieces kept matching the first popcount(mask) left
  // groups to the right groups in mask.
  const states = 1 << groupCount;
  const best = new Float64Array(states).fill(-1);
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
      const value = best[mask] + overlap[assigned * stride + target];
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
 * single piece) and polish where they land, with `neighbors` if given (see
 * `descend`). Each grouping is kept once, however its groups are named.
 * Lowest loss first. `onTried` is called after each start and jump.
 */
export function searchWays(
  scorer: Scorer,
  positions: Positions,
  pieceShares: Float64Array,
  random: Random,
  settings: SearchSettings,
  extraStarts: readonly ArrayLike<number>[] = [],
  neighbors?: Neighbors,
  onTried: () => void = () => {},
): Way[] {
  const groupCount = scorer.groupCount;
  const ways: Way[] = [];
  const consider = (start: ArrayLike<number>) => {
    scorer.load(start);
    descend(scorer, random, settings.polishSweeps, neighbors);
    const loss = scorer.score();
    const labels = scorer.labels.slice();
    const seen = ways.some(
      (way) => groupingDistance(way.labels, labels, groupCount) === 0,
    );
    if (!seen) ways.push({ labels, loss });
    onTried();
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
