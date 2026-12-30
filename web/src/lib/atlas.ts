import { geoPath } from "d3-geo";
import { feature, merge, mesh } from "topojson-client";
import type {
  GeometryCollection,
  MultiPolygon,
  Polygon,
  Topology,
} from "topojson-specification";
import { DC_FIPS, MARYLAND_FIPS, type MapInfo } from "./maps";

/** One piece's outline in the atlas's projected coordinates. */
export interface PieceShape {
  /** Two-digit FIPS id. */
  fips: string;
  /** Name. */
  name: string;
  /** SVG path data. */
  path: string;
  /** Center of mass, for the brush. */
  centroid: [number, number];
}

/** Everything the map views draw, already projected (Albers USA, 975 x 610). */
export interface Atlas {
  /** Every state by FIPS id, DC within Maryland. */
  shapes: ReadonlyMap<string, PieceShape>;
  /** Borders between states, DC's left out, as one path. */
  stateBorders: string;
  /** The outline of the whole country, coasts and islands included. */
  nationBorder: string;
}

/**
 * The part of the projected plane every map shows: all the land, out to the
 * last of the Aleutians, with a hair around it for the coast's line.
 */
export const US_VIEW_BOX: readonly [number, number, number, number] = [
  -63, 7, 1025, 605,
];

let cached: Promise<Atlas> | null = null;

/** Load and project the atlas once; later calls share it. */
export function loadAtlas(): Promise<Atlas> {
  cached ??= import("us-atlas/states-albers-10m.json").then((module) =>
    buildAtlas(module.default as unknown as Topology),
  );
  return cached;
}

/** Project a `us-atlas` states topology into shapes. */
export function buildAtlas(topology: Topology): Atlas {
  const path = geoPath();
  const shapes = new Map<string, PieceShape>();
  const object = topology.objects.states as GeometryCollection<{
    name: string;
  }>;
  for (const piece of feature(topology, object).features) {
    const fips = String(piece.id);
    shapes.set(fips, {
      fips,
      name: piece.properties?.name ?? fips,
      path: path(piece) ?? "",
      centroid: path.centroid(piece),
    });
  }
  const stateObject = topology.objects.states as GeometryCollection;
  const isDc = (geometry: { id?: string | number }) =>
    String(geometry.id) === DC_FIPS;
  const maryland = merge(
    topology,
    stateObject.geometries.filter(
      (geometry) => isDc(geometry) || String(geometry.id) === MARYLAND_FIPS,
    ) as (Polygon | MultiPolygon)[],
  );
  const marylandShape = shapes.get(MARYLAND_FIPS);
  if (marylandShape) {
    shapes.set(MARYLAND_FIPS, {
      ...marylandShape,
      path: path(maryland) ?? "",
      centroid: path.centroid(maryland),
    });
  }
  shapes.delete(DC_FIPS);
  return {
    shapes,
    stateBorders:
      path(
        mesh(
          topology,
          stateObject,
          (left, right) => left !== right && !isDc(left) && !isDc(right),
        ),
      ) ?? "",
    nationBorder:
      path(mesh(topology, stateObject, (left, right) => left === right)) ?? "",
  };
}

/** Each of a map's pieces' shapes, in its `pieceIds` order. */
export function shapesFor(map: MapInfo, atlas: Atlas): PieceShape[] {
  return map.pieceIds.map((fips) => {
    const shape = atlas.shapes.get(fips);
    if (!shape) throw new Error(`no shape for ${fips}`);
    return shape;
  });
}
