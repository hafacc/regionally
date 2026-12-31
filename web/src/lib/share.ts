import { bestMatching } from "./analysis/search";
import { BASE_PATH } from "./base";
import { MAX_COLORS, MIN_COLORS, STATES_MAP } from "./maps";

/** A finished map: how many colors it was painted with and each piece's. */
export interface PaintedMap {
  /** Number of colors to paint with; an early answer may have left some out. */
  groupCount: number;
  /** Color per piece, in its map's `pieceIds` order. */
  labels: Int8Array;
}

/** How a painted map and another split of its pieces line up. */
export interface Comparison {
  /** The other split, its groups renamed to match the painted map's best. */
  recolored: Int8Array;
  /** Pieces in the same color on both, after the renaming. */
  agree: number;
  /** Indexes of the pieces whose colors still differ. */
  differing: number[];
}

/** URL-safe base64's characters, in order of their values. */
const CODE_CHARACTERS =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** How many characters hold any map of the states with `groupCount` colors. */
function codeLength(groupCount: number): number {
  return Math.ceil((STATES_MAP.pieceIds.length * Math.log2(groupCount)) / 6);
}

/**
 * A painted map of the states as a link holds it: the states' colors read as
 * one number in base `groupCount`, first state first, written in base 64. Its
 * length differs for every number of colors, so it says which.
 */
export function encodeShare({ groupCount, labels }: PaintedMap): string {
  let value = 0n;
  for (const label of labels)
    value = value * BigInt(groupCount) + BigInt(label);
  let code = "";
  for (let index = 0; index < codeLength(groupCount); index++) {
    code = CODE_CHARACTERS[Number(value % 64n)] + code;
    value /= 64n;
  }
  return code;
}

/** The painted map in `encodeShare`'s code, or null when it holds none. */
export function decodeShare(code: string): PaintedMap | null {
  let groupCount = MIN_COLORS;
  while (groupCount <= MAX_COLORS && codeLength(groupCount) !== code.length)
    groupCount++;
  if (groupCount > MAX_COLORS || !/^[\w-]+$/.test(code)) return null;
  let value = 0n;
  for (const character of code)
    value = value * 64n + BigInt(CODE_CHARACTERS.indexOf(character));
  const labels = new Int8Array(STATES_MAP.pieceIds.length);
  for (let state = labels.length - 1; state >= 0; state--) {
    labels[state] = Number(value % BigInt(groupCount));
    value /= BigInt(groupCount);
  }
  const painted = { groupCount, labels };
  // Anything left is more than the states can hold, and one color is no split.
  return value === 0n && regionCount(painted) > 1 ? painted : null;
}

/** The map after `#` in a shared address, or null when it holds none. */
export function readShareHash(hash: string): PaintedMap | null {
  return decodeShare(hash.slice(1));
}

/** How many regions a painted map shows: the colors it uses. */
export function regionCount(painted: PaintedMap): number {
  return new Set(painted.labels).size;
}

/** The address of the page that shows a painted map, on this site. */
export function shareLink(painted: PaintedMap): string {
  return `${location.origin}${BASE_PATH}/share/#${encodeShare(painted)}`;
}

/**
 * Rename `other`'s groups to match `mine`'s as closely as possible, and count
 * the pieces that then match. Both use groups below `groupCount`.
 */
export function compareMaps(
  mine: ArrayLike<number>,
  other: ArrayLike<number>,
  groupCount: number,
): Comparison {
  const { matched, rename } = bestMatching(other, mine, groupCount);
  const recolored = Int8Array.from(other, (label) => rename[label]);
  const differing: number[] = [];
  recolored.forEach((label, index) => {
    if (label !== mine[index]) differing.push(index);
  });
  return { recolored, agree: matched, differing };
}

/** How far two maps agree once the one with more regions merges some. */
export interface MergedAgreement {
  /** The regions `mine` uses. */
  mineRegions: number;
  /** The regions `other` uses. */
  otherRegions: number;
  /** The most states that can then match. */
  agree: number;
}

/**
 * Count the most states that can match when each region of the map with more
 * becomes one of the other map's, each of those getting at least one. With as
 * many regions on both, that pairs them one to one.
 */
export function mergedAgreement(
  mine: ArrayLike<number>,
  other: ArrayLike<number>,
): MergedAgreement {
  const mineGroups = [...new Set(Array.from(mine))];
  const otherGroups = [...new Set(Array.from(other))];
  const [more, moreGroups, fewer, fewerGroups] =
    mineGroups.length >= otherGroups.length
      ? [mine, mineGroups, other, otherGroups]
      : [other, otherGroups, mine, mineGroups];
  const shared = moreGroups.map(() => fewerGroups.map(() => 0));
  for (let state = 0; state < more.length; state++) {
    shared[moreGroups.indexOf(more[state])][
      fewerGroups.indexOf(fewer[state])
    ]++;
  }

  // The most states matched by the regions placed so far, for each set of
  // the other map's regions they cover, one bit per region.
  let best = Array.from({ length: 1 << fewerGroups.length }, () => -Infinity);
  best[0] = 0;
  for (const counts of shared) {
    const next = best.map(() => -Infinity);
    best.forEach((matched, covered) => {
      counts.forEach((count, region) => {
        const reached = covered | (1 << region);
        next[reached] = Math.max(next[reached], matched + count);
      });
    });
    best = next;
  }
  return {
    mineRegions: mineGroups.length,
    otherRegions: otherGroups.length,
    agree: best[best.length - 1],
  };
}
