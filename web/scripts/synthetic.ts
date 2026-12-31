/**
 * Synthetic answers for timing and testing the analysis: each paints 2 to 7
 * regions as the Voronoi cells of random states' or counties' centers, so they
 * disagree the way real answers might.
 */

import type { Topology } from "topojson-specification";
import countyTopology from "us-atlas/counties-albers-10m.json";
import atlasTopology from "us-atlas/states-albers-10m.json";
import type { WorkerAnswer } from "../src/lib/analysis/engine";
import {
  type Random,
  randomInt,
  seededRandom,
} from "../src/lib/analysis/random";
import { countyPlaces } from "../src/lib/analysis/rasterize";
import { buildAtlas, shapesFor } from "../src/lib/atlas";
import {
  encodeAssignment,
  MAX_COLORS,
  MIN_COLORS,
  STATES_MAP,
} from "../src/lib/maps";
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

let countyCenters: [number, number][] | null = null;

/** `count` synthetic answers to a map, numbered from 1, the same for the same `seed`. */
export function syntheticAnswers(
  variantId: VariantId,
  count: number,
  seed = count,
): WorkerAnswer[] {
  const random = seededRandom(seed);
  return Array.from({ length: count }, (_, index) => {
    let assignment: string;
    if (variantId === "counties") {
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
