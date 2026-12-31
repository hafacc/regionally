import { describe, expect, it } from "bun:test";
import type { Topology } from "topojson-specification";
import atlas from "us-atlas/counties-albers-10m.json";
import {
  brushHits,
  buildHitGrid,
  containsPoint,
  fillGaps,
  type PieceOutline,
  strokeSteps,
} from "../src/lib/brush";
import { buildCountyAtlas } from "../src/lib/county-atlas";
import { ALL_COUNTY_IDS } from "../src/lib/maps";
import { UNPAINTED } from "../src/lib/palette";

/** An axis-aligned square from (left, top), `size` on a side. */
function square(left: number, top: number, size: number): PieceOutline {
  return {
    points: Float32Array.from([
      left,
      top,
      left + size,
      top,
      left + size,
      top + size,
      left,
      top + size,
      left,
      top,
    ]),
    ringEnds: Uint32Array.from([5]),
    bbox: [left, top, left + size, top + size],
  };
}

const counties = buildCountyAtlas(atlas as unknown as Topology);

/** The index of a county by FIPS id. */
function county(fips: string): number {
  return ALL_COUNTY_IDS.indexOf(fips);
}

describe("brush hit test", () => {
  // Three squares in a row, 10 wide with gaps of 2: [0,10], [12,22], [24,34].
  const row = [square(0, 0, 10), square(12, 0, 10), square(24, 0, 10)];
  const grid = buildHitGrid(row, 40, 10, 8, 2);

  it("finds the piece under a point with no radius", () => {
    expect(brushHits(row, grid, 5, 5, 0)).toEqual([0]);
    expect(brushHits(row, grid, 11, 5, 0)).toEqual([]);
  });

  it("takes every piece whose edge the brush reaches", () => {
    expect(brushHits(row, grid, 11, 5, 1.5)).toEqual([0, 1]);
    expect(brushHits(row, grid, 17, 5, 8)).toEqual([0, 1, 2]);
    expect(brushHits(row, grid, 17, 5, 4)).toEqual([1]);
  });

  it("leaves out holes", () => {
    const ring = square(0, 0, 10);
    const withHole: PieceOutline = {
      points: Float32Array.from([...ring.points, ...square(3, 3, 4).points]),
      ringEnds: Uint32Array.from([5, 10]),
      bbox: ring.bbox,
    };
    expect(containsPoint(withHole, 1, 1)).toBe(true);
    expect(containsPoint(withHole, 5, 5)).toBe(false);
  });

  it("finds real counties by their centroids", () => {
    for (const fips of ["06037", "48201", "17031", "36061"]) {
      const index = county(fips);
      const [x, y] = counties.centroids[index];
      expect(brushHits(counties.outlines, counties.grid, x, y, 0)).toContain(
        index,
      );
    }
  });

  it("dabs a stroke half a radius apart, ending at the end", () => {
    const steps = strokeSteps([0, 0], [10, 0], 4);
    expect(steps).toHaveLength(5);
    expect(steps.at(-1)).toEqual([10, 0]);
    expect(strokeSteps([3, 3], [3, 3], 4)).toEqual([[3, 3]]);
  });
});

describe("gap fill", () => {
  const unpainted = () => new Array(ALL_COUNTY_IDS.length).fill(UNPAINTED);

  it("fills every county with a painted color", () => {
    const colors = unpainted();
    colors[county("06037")] = 0;
    colors[county("36061")] = 1;
    colors[county("48201")] = 2;
    const filled = fillGaps(colors, counties.neighbors, counties.places);
    expect(filled.every((color) => color >= 0 && color <= 2)).toBe(true);
    // Each painted county keeps its color and colors its own neighborhood.
    expect(filled[county("06037")]).toBe(0);
    expect(filled[county("06059")]).toBe(0);
    expect(filled[county("36047")]).toBe(1);
    expect(filled[county("48157")]).toBe(2);
    // Islands no painting reaches take the nearest painted color: Hawaii's
    // is California's, though its inset sits by Texas on the map.
    expect(filled[county("15003")]).toBe(0);
  });

  it("is the same every time, whatever the order things were painted in", () => {
    const first = unpainted();
    const second = unpainted();
    const painted: [string, number][] = [
      ["53033", 3],
      ["12086", 1],
      ["27053", 0],
      ["04013", 2],
    ];
    for (const [fips, color] of painted) first[county(fips)] = color;
    for (const [fips, color] of painted.toReversed()) {
      second[county(fips)] = color;
    }
    const once = fillGaps(first, counties.neighbors, counties.places);
    expect(fillGaps(first, counties.neighbors, counties.places)).toEqual(once);
    expect(fillGaps(second, counties.neighbors, counties.places)).toEqual(once);
  });

  it("gives a tie to the lower color", () => {
    // A path 0 - 1 - 2, its ends painted 1 and 0: the middle is one step
    // from both.
    const neighbors = [[1], [0, 2], [1]];
    const centroids: [number, number][] = [
      [0, 0],
      [1, 0],
      [2, 0],
    ];
    expect([...fillGaps([1, UNPAINTED, 0], neighbors, centroids)]).toEqual([
      1, 0, 0,
    ]);
  });

  it("changes nothing once every county is painted", () => {
    const colors = ALL_COUNTY_IDS.map((_, index) => index % 3);
    expect([...fillGaps(colors, counties.neighbors, counties.places)]).toEqual(
      colors,
    );
  });

  it("leaves everything unpainted when nothing is painted", () => {
    const filled = fillGaps(unpainted(), counties.neighbors, counties.places);
    expect(filled.every((color) => color === UNPAINTED)).toBe(true);
  });
});

describe("county names", () => {
  const { names } = buildCountyAtlas(atlas as unknown as Topology);
  const nameOf = (fips: string) => names[ALL_COUNTY_IDS.indexOf(fips)];

  it("tell an independent city from the county of the same name", () => {
    expect(nameOf("29510")).toBe("St. Louis city, Missouri");
    expect(nameOf("29189")).toBe("St. Louis, Missouri");
    expect(nameOf("24510")).toBe("Baltimore city, Maryland");
    expect(nameOf("51600")).toBe("Fairfax city, Virginia");
    expect(nameOf("51620")).toBe("Franklin city, Virginia");
    expect(nameOf("51760")).toBe("Richmond city, Virginia");
    expect(nameOf("51770")).toBe("Roanoke city, Virginia");
    expect(new Set(names).size).toBe(names.length);
  });

  it("call the District of Columbia Washington, DC", () => {
    expect(nameOf("11001")).toBe("Washington, DC");
  });
});
