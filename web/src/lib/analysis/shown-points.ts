import type { LandAtlas } from "../land-atlas";
import type { MapPoint } from "../points";
import { type DrawnLand, drawnLand, PRUNE_LIMIT, prunePoints } from "../prune";
import {
  LAND_ROUNDING,
  MIN_COLOR_LAND,
  plainLand,
  type Spots,
  spotShares,
} from "./point-consensus";
import { pointsLand } from "./points-engine";

/** What leaving out a drawn map's points is checked against. */
export interface ShownLand {
  /** The map as it is drawn. */
  drawn: DrawnLand;
  /** Where each color's land is added up. */
  spots: Spots;
}

/** The land `shownPoints` checks a map against, built from its outlines. */
export function shownLand(atlas: LandAtlas): ShownLand {
  return { drawn: drawnLand(atlas), spots: pointsLand(atlas) };
}

/**
 * A results map's points without those that don't show (`prunePoints`), for
 * drawing it: with a tighter limit, or all of them, if that would take a color
 * that has `MIN_COLOR_LAND` below it.
 */
export function shownPoints(
  points: readonly MapPoint[],
  { drawn, spots }: ShownLand,
): MapPoint[] {
  const enough = (map: readonly MapPoint[]) =>
    Array.from(
      plainLand(spots, spotShares(spots, map)),
      (share) => share >= MIN_COLOR_LAND - LAND_ROUNDING,
    );
  const before = enough(points);
  for (const limit of [PRUNE_LIMIT, PRUNE_LIMIT / 4]) {
    const shown = prunePoints(points, drawn, limit);
    const after = enough(shown);
    if (before.every((had, color) => !had || after[color])) return shown;
  }
  return [...points];
}
