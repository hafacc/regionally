import { bestMatching } from "./analysis/search";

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
