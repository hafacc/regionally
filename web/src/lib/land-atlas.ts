import { geoPath } from "d3-geo";
import type { MultiPolygon } from "geojson";
import { feature } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import { containsPoint, type PieceOutline } from "./brush";
import { outlineOf } from "./county-atlas";
import { PART_IDS, type PartId, partAt } from "./points";

/** The land the point painter colors, whole across the states, already projected. */
export interface LandAtlas {
  /** All the land, coasts and islands, as SVG path data. */
  landPath: string;
  /** Each part's land, for telling whether a place is on it. */
  outlines: Record<PartId, PieceOutline>;
}

let cached: Promise<LandAtlas> | null = null;

/** Load and project the land once; later calls share it. */
export function loadLandAtlas(): Promise<LandAtlas> {
  cached ??= import("us-atlas/nation-albers-10m.json").then((module) =>
    buildLandAtlas(module.default as unknown as Topology),
  );
  return cached;
}

/** Project a `us-atlas` nation topology into the land and its parts. */
export function buildLandAtlas(topology: Topology): LandAtlas {
  const land = feature(topology, topology.objects.nation as GeometryCollection)
    .features[0].geometry as MultiPolygon;
  const outlines = Object.fromEntries(
    PART_IDS.map((part) => [
      part,
      outlineOf({
        type: "MultiPolygon",
        coordinates: land.coordinates.filter((polygon) => {
          const [x, y] = polygon[0][0];
          return partAt(x, y) === part;
        }),
      }),
    ]),
  ) as Record<PartId, PieceOutline>;
  return { landPath: geoPath()(land) ?? "", outlines };
}

/** Whether a map location is on land. */
export function onLand(atlas: LandAtlas, x: number, y: number): boolean {
  return containsPoint(atlas.outlines[partAt(x, y)], x, y);
}
