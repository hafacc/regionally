/**
 * Synthetic answers for timing and testing the analysis: each paints 2 to 7
 * regions as the Voronoi cells of random states' or counties' centers, or
 * puts down 6 to 25 points of 2 to 7 colors at random places on the land, so
 * they disagree the way real answers might.
 */

import type { Topology } from "topojson-specification";
import countyTopology from "us-atlas/counties-albers-10m.json";
import nationTopology from "us-atlas/nation-albers-10m.json";
import atlasTopology from "us-atlas/states-albers-10m.json";
import type { WorkerAnswer } from "../src/lib/analysis/engine";
import {
  CONSENSUS_SPACING,
  landSpots,
} from "../src/lib/analysis/point-consensus";
import {
  type Random,
  randomInt,
  seededRandom,
} from "../src/lib/analysis/random";
import { countyPlaces } from "../src/lib/analysis/rasterize";
import { buildAtlas, shapesFor } from "../src/lib/atlas";
import { buildLandAtlas } from "../src/lib/land-atlas";
import { buildLandGrid, cellCenter } from "../src/lib/land-grid";
import {
  encodeAssignment,
  MAX_COLORS,
  MIN_COLORS,
  STATES_MAP,
} from "../src/lib/maps";
import { encodePoints } from "../src/lib/points";
import type { VariantId } from "../src/lib/variants";

/** Each state's center, in `STATES_MAP` order. */
export const STATE_CENTERS: readonly [number, number][] = shapesFor(
  STATES_MAP,
  buildAtlas(atlasTopology as unknown as Topology),
).map((shape) => shape.centroid);

/** An answer painting 2 to 7 regions as Voronoi cells of random pieces' centers. */
export function voronoiAnswer(
  random: Random,
  centers: readonly [number, number][] = STATE_CENTERS,
): Int8Array {
  const colors = MIN_COLORS + randomInt(random, MAX_COLORS - MIN_COLORS + 1);
  const seeds = Array.from(
    { length: colors },
    () => centers[randomInt(random, centers.length)],
  );
  return Int8Array.from(centers, ([x, y]) => {
    let best = 0;
    let bestDistance = Number.POSITIVE_INFINITY;
    seeds.forEach(([seedX, seedY], color) => {
      const distance = (x - seedX) ** 2 + (y - seedY) ** 2;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = color;
      }
    });
    return best;
  });
}

/** The points' land spots, where synthetic points go. */
export const POINT_SPOTS = landSpots(
  buildLandGrid(
    buildLandAtlas(nationTopology as unknown as Topology).outlines,
    CONSENSUS_SPACING,
  ),
);

/** A points answer: 6 to 25 points of 2 to 7 colors, each color used, at random spots. */
export function pointsAnswer(random: Random): string {
  const colorCount =
    MIN_COLORS + randomInt(random, MAX_COLORS - MIN_COLORS + 1);
  const points = Array.from(
    { length: 6 + randomInt(random, 20) },
    (_, point) => {
      const [x, y] = cellCenter(
        POINT_SPOTS.grid,
        POINT_SPOTS.cells[randomInt(random, POINT_SPOTS.cells.length)],
      );
      return {
        x,
        y,
        color: point < colorCount ? point : randomInt(random, colorCount),
      };
    },
  );
  return encodePoints(points);
}

let countyCenters: [number, number][] | null = null;

/** `count` synthetic answers to a map, numbered from 1, the same for the same `seed`. */
export function syntheticAnswers(
  variantId: VariantId | "points",
  count: number,
  seed = count,
): WorkerAnswer[] {
  const random = seededRandom(seed);
  return Array.from({ length: count }, (_, index) => {
    let assignment: string;
    if (variantId === "points") {
      assignment = pointsAnswer(random);
    } else if (variantId === "counties") {
      countyCenters ??= countyPlaces(
        countyTopology as unknown as Topology,
      ).centroids;
      assignment = encodeAssignment(voronoiAnswer(random, countyCenters));
    } else {
      assignment = encodeAssignment(voronoiAnswer(random));
    }
    return { id: String(index + 1), assignment };
  });
}
