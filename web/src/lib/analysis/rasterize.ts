import { geoPath } from "d3-geo";
import { feature, neighbors } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import { ALL_COUNTY_IDS } from "../maps";

/** What the analysis reads off the county atlas, in `ALL_COUNTY_IDS` order. */
export interface CountyPlaces {
  /** Each county's center of mass, in map units. */
  centroids: [number, number][];
  /** The counties sharing a border with each county. */
  adjacent: number[][];
}

/** Each county's centroid and the counties bordering it. */
export function countyPlaces(topology: Topology): CountyPlaces {
  const path = geoPath();
  const counties = topology.objects.counties as GeometryCollection;
  const indexOf = new Map(ALL_COUNTY_IDS.map((fips, index) => [fips, index]));
  const pieceOf = counties.geometries.map(
    (geometry) => indexOf.get(String(geometry.id)) ?? -1,
  );
  const centroids: ([number, number] | undefined)[] = new Array(
    ALL_COUNTY_IDS.length,
  );
  const adjacent: number[][] = ALL_COUNTY_IDS.map(() => []);
  const bordering = neighbors(counties.geometries);
  feature(topology, counties).features.forEach((county, geometry) => {
    const piece = pieceOf[geometry];
    if (piece < 0) return;
    centroids[piece] = path.centroid(county);
    adjacent[piece] = bordering[geometry]
      .map((other) => pieceOf[other])
      .filter((other) => other >= 0);
  });
  return {
    centroids: centroids.map((centroid, piece) => {
      if (!centroid)
        throw new Error(`no shape for county ${ALL_COUNTY_IDS[piece]}`);
      return centroid;
    }),
    adjacent,
  };
}

/** Each county's center of mass in map units, in `ALL_COUNTY_IDS` order. */
export function countyCentroids(topology: Topology): [number, number][] {
  return countyPlaces(topology).centroids;
}

let cached: Promise<CountyPlaces> | null = null;

/** Load the county atlas and work out its centroids and borders once. */
export function loadCountyPlaces(): Promise<CountyPlaces> {
  cached ??= import("us-atlas/counties-albers-10m.json").then((module) =>
    countyPlaces(module.default as unknown as Topology),
  );
  return cached;
}
