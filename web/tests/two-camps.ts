import type { Topology } from "topojson-specification";
import countyTopology from "us-atlas/counties-albers-10m.json";
import atlasTopology from "us-atlas/states-albers-10m.json";
import { type Random, randomInt } from "../src/lib/analysis/random";
import { countyCentroids } from "../src/lib/analysis/rasterize";
import { buildAtlas, shapesFor } from "../src/lib/atlas";
import type { MapInfo } from "../src/lib/maps";

/** Where the two camps draw their east-west line, in projected x. */
export const CAMP_LINES = { west: 470, east: 620 } as const;

/** Which camp: the line farther west or the one farther east. */
export type Camp = keyof typeof CAMP_LINES;

const atlas = buildAtlas(atlasTopology as unknown as Topology);

let counties: [number, number][] | null = null;

/** Each of a map's pieces' projected centroid. */
export function centroids(map: MapInfo): [number, number][] {
  if (map.id === "counties") {
    counties ??= countyCentroids(countyTopology as unknown as Topology);
    return counties;
  } else {
    return shapesFor(map, atlas).map((shape) => shape.centroid);
  }
}

/** A camp's clean two-group cut: 0 west of its line, 1 east of it. */
export function campCut(map: MapInfo, camp: Camp): Int8Array {
  return Int8Array.from(centroids(map), ([x]) =>
    x < CAMP_LINES[camp] ? 0 : 1,
  );
}

/** Where a third color splits off the far east, and a fourth the far west. */
export const REFINE_LINES = { farWest: 250, farEast: 800 } as const;

/**
 * One person's answer: their camp's cut, refined with more colors (a third
 * splits off the far east, a fourth the far west, the same for both camps),
 * with `noise` of the pieces painted at random.
 */
export function campAnswer(
  map: MapInfo,
  camp: Camp,
  colorCount: number,
  random: Random,
  noise = 0.02,
): Int8Array {
  return Int8Array.from(centroids(map), ([x]) => {
    let label = x < CAMP_LINES[camp] ? 0 : 1;
    if (colorCount >= 3 && x >= REFINE_LINES.farEast) label = 2;
    if (colorCount >= 4 && x < REFINE_LINES.farWest) label = 3;
    return random() < noise ? randomInt(random, colorCount) : label;
  });
}

/** `westCount` answers from the west camp and `eastCount` from the east, 2 to 4 colors. */
export function twoCamps(
  map: MapInfo,
  westCount: number,
  eastCount: number,
  random: Random,
): Int8Array[] {
  const answers: Int8Array[] = [];
  for (let index = 0; index < westCount; index++) {
    answers.push(campAnswer(map, "west", 2 + (index % 3), random));
  }
  for (let index = 0; index < eastCount; index++) {
    answers.push(campAnswer(map, "east", 2 + ((index + 1) % 3), random));
  }
  return answers;
}
