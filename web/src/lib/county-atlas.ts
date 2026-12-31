import { geoAlbersUsa, geoPath } from "d3-geo";
import type { MultiPolygon, Polygon, Position } from "geojson";
import { feature, mesh, neighbors } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import { US_VIEW_BOX } from "./atlas";
import { buildHitGrid, type HitGrid, type PieceOutline } from "./brush";
import { ALL_COUNTY_IDS, STATE_BY_FIPS } from "./maps";

/** Everything the county painter draws and hit tests, already projected. */
export interface CountyAtlas {
  /** Each county's name with its state's, in `ALL_COUNTY_IDS` order. */
  names: string[];
  /** Each county's SVG path data, in `ALL_COUNTY_IDS` order. */
  paths: string[];
  /** Each county's outline for hit tests, in `ALL_COUNTY_IDS` order. */
  outlines: PieceOutline[];
  /** Each county's center of mass, in map units. */
  centroids: [number, number][];
  /**
   * Each county's center on the globe, as a point on the unit sphere, so the
   * insets' counties are near their real neighbors.
   */
  places: [number, number, number][];
  /** The counties sharing a border with each county, by index. */
  neighbors: number[][];
  /** Counties by the grid cells their boxes overlap. */
  grid: HitGrid;
  /** Lines between counties of the same state, as one path. */
  countyLines: string;
  /** Lines between states, as one path. */
  stateLines: string;
  /** The coasts and the borders with Canada and Mexico, as one path. */
  nationLine: string;
}

/** Baltimore, St. Louis, Fairfax, Franklin, Richmond and Roanoke, the cities. */
const CITIES_NAMED_AS_COUNTIES: ReadonlySet<string> = new Set([
  "24510",
  "29510",
  "51600",
  "51620",
  "51760",
  "51770",
]);

let cached: Promise<CountyAtlas> | null = null;

/** Load and project the county atlas once; later calls share it. */
export function loadCountyAtlas(): Promise<CountyAtlas> {
  cached ??= import("us-atlas/counties-albers-10m.json").then((module) =>
    buildCountyAtlas(module.default as unknown as Topology),
  );
  return cached;
}

/**
 * A county's name with its state's. The independent cities named as a county of
 * their state is, such as St. Louis, say they are the city.
 */
export function countyName(fips: string, name: string): string {
  if (fips === "11001") return "Washington, DC";
  const state = STATE_BY_FIPS.get(fips.slice(0, 2))?.name ?? "";
  return `${name}${CITIES_NAMED_AS_COUNTIES.has(fips) ? " city" : ""}, ${state}`;
}

/** Project a `us-atlas` counties topology into what the county painter needs. */
export function buildCountyAtlas(topology: Topology): CountyAtlas {
  const path = geoPath();
  const countyObject = topology.objects.counties as GeometryCollection<{
    name: string;
  }>;
  const stateObject = topology.objects.states as GeometryCollection;
  const indexOf = new Map(ALL_COUNTY_IDS.map((fips, index) => [fips, index]));
  const count = ALL_COUNTY_IDS.length;
  const names: string[] = new Array(count).fill("");
  const paths: string[] = new Array(count).fill("");
  const outlines: PieceOutline[] = new Array(count);
  const centroids: [number, number][] = new Array(count);
  const places: [number, number, number][] = new Array(count);
  // The projection `us-atlas` drew its Albers maps with.
  const projection = geoAlbersUsa().scale(1300).translate([487.5, 305]);
  // The atlas's geometry index of each county.
  const geometryIndex = new Int32Array(count).fill(-1);
  const features = feature(topology, countyObject).features;
  features.forEach((county, geometry) => {
    const fips = String(county.id);
    const index = indexOf.get(fips);
    if (index === undefined) return;
    geometryIndex[index] = geometry;
    names[index] = countyName(fips, county.properties?.name ?? fips);
    paths[index] = path(county) ?? "";
    outlines[index] = outlineOf(county.geometry as Polygon | MultiPolygon);
    centroids[index] = path.centroid(county);
    const [longitude, latitude] = projection.invert?.(centroids[index]) ?? [
      0, 0,
    ];
    const lambda = (longitude * Math.PI) / 180;
    const phi = (latitude * Math.PI) / 180;
    places[index] = [
      Math.cos(phi) * Math.cos(lambda),
      Math.cos(phi) * Math.sin(lambda),
      Math.sin(phi),
    ];
  });
  for (let index = 0; index < count; index++) {
    if (geometryIndex[index] < 0) {
      throw new Error(`no shape for county ${ALL_COUNTY_IDS[index]}`);
    }
  }
  const pieceOf = new Int32Array(features.length).fill(-1);
  geometryIndex.forEach((geometry, index) => {
    pieceOf[geometry] = index;
  });
  const geometryNeighbors = neighbors(countyObject.geometries);
  const [, , width, height] = US_VIEW_BOX;
  const sameState = (
    left: { id?: string | number },
    right: { id?: string | number },
  ) => String(left.id).slice(0, 2) === String(right.id).slice(0, 2);
  return {
    names,
    paths,
    outlines,
    centroids,
    places,
    neighbors: Array.from(geometryIndex, (geometry) =>
      geometryNeighbors[geometry]
        .map((other) => pieceOf[other])
        .filter((other) => other >= 0),
    ),
    grid: buildHitGrid(outlines, width, height),
    countyLines:
      path(
        mesh(
          topology,
          countyObject,
          (left, right) => left !== right && sameState(left, right),
        ),
      ) ?? "",
    stateLines:
      path(mesh(topology, stateObject, (left, right) => left !== right)) ?? "",
    nationLine:
      path(mesh(topology, stateObject, (left, right) => left === right)) ?? "",
  };
}

/** A projected polygon's rings, flattened for `brush.ts`. */
export function outlineOf(geometry: Polygon | MultiPolygon): PieceOutline {
  const rings: Position[][] =
    geometry.type === "Polygon"
      ? geometry.coordinates
      : geometry.coordinates.flat();
  const total = rings.reduce((sum, ring) => sum + ring.length, 0);
  const points = new Float32Array(2 * total);
  const ringEnds = new Uint32Array(rings.length);
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let written = 0;
  rings.forEach((ring, ringIndex) => {
    for (const [x, y] of ring) {
      points[2 * written] = x;
      points[2 * written + 1] = y;
      written++;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
    ringEnds[ringIndex] = written;
  });
  return { points, ringEnds, bbox: [minX, minY, maxX, maxY] };
}
