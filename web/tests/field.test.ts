import { describe, expect, it } from "bun:test";
import type { Topology } from "topojson-specification";
import nation from "us-atlas/nation-albers-10m.json";
import { buildField, gridShares } from "../src/lib/field";
import {
  landPrefix,
  mixColors,
  type Rgb,
  toOklab,
  voronoiRows,
} from "../src/lib/gl-field";
import { buildLandAtlas, onLand } from "../src/lib/land-atlas";
import { buildLandGrid, cellCenter } from "../src/lib/land-grid";
import { MAX_COLORS } from "../src/lib/maps";
import {
  decodePoints,
  emptyParts,
  encodePoints,
  type MapPoint,
  PART_IDS,
  partAt,
} from "../src/lib/points";

const land = buildLandAtlas(nation as unknown as Topology);
const grid = buildLandGrid(land.outlines, 4);
/** A repeatable stream of numbers in [0, 1). */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

/** `count` points spread over the lower 48's middle, colored from `colorCount`. */
function scattered(
  count: number,
  colorCount: number,
  seed: number,
): MapPoint[] {
  const random = seeded(seed);
  return Array.from({ length: count }, () => ({
    x: 150 + random() * 700,
    y: 60 + random() * 380,
    color: Math.floor(random() * colorCount),
  }));
}

const sum = (weights: Float64Array) =>
  weights.reduce((total, weight) => total + weight, 0);

/** The largest difference between two weightings. */
const gap = (left: Float64Array, right: Float64Array) =>
  Math.max(...left.map((weight, index) => Math.abs(weight - right[index])));

/** One point in Alaska and one in Hawaii, so every part has a point. */
const insets: MapPoint[] = [
  { x: 100, y: 520, color: 0 },
  { x: 310, y: 580, color: 0 },
];

describe("weightsAt", () => {
  it("sums to 1 everywhere a part has points, and 0 where it has none", () => {
    for (const count of [1, 2, 3, 7, 60]) {
      const points = scattered(count, 5, count);
      const field = buildField(points, grid);
      const random = seeded(99);
      for (let sample = 0; sample < 200; sample++) {
        const x = random() * 1000 - 20;
        const y = random() * 450;
        expect(sum(field.weightsAt(x, y))).toBeCloseTo(1, 9);
      }
      // Nothing in Alaska.
      expect(sum(field.weightsAt(100, 540))).toBe(0);
    }
  });

  it("is a point's own color at the point", () => {
    const points = scattered(30, 7, 4);
    const field = buildField(points, grid);
    for (const point of points) {
      expect(field.weightsAt(point.x, point.y)[point.color]).toBe(1);
    }
  });

  it("is solid past a cluster of one color, however near another color's point", () => {
    // An arc of orange with a blue point just to its east.
    const points: MapPoint[] = [
      { x: 500, y: 250, color: 0 },
      { x: 500, y: 230, color: 0 },
      { x: 500, y: 270, color: 0 },
      { x: 490, y: 215, color: 0 },
      { x: 490, y: 285, color: 0 },
      { x: 520, y: 250, color: 1 },
      ...insets,
    ];
    const field = buildField(points, grid);
    for (const x of [495, 485, 470, 440]) {
      expect(field.weightsAt(x, 250)[0]).toBe(1);
    }
    const [orange, blue] = field.weightsAt(510, 250);
    expect(orange).toBeGreaterThan(0.2);
    expect(blue).toBeGreaterThan(0.2);
  });

  it("changes a little at a time as the place or a point moves", () => {
    const points = scattered(12, 4, 8);
    const field = buildField(points, grid);
    let previous = field.weightsAt(150, 250);
    let largest = 0;
    for (let x = 151; x <= 850; x++) {
      const next = field.weightsAt(x, 250);
      largest = Math.max(largest, gap(previous, next));
      previous = next;
    }
    expect(largest).toBeLessThan(0.1);
    const moved = points.with(0, { ...points[0], x: points[0].x + 1 });
    const movedField = buildField(moved, grid);
    const random = seeded(5);
    for (let sample = 0; sample < 100; sample++) {
      const x = 150 + random() * 700;
      const y = 60 + random() * 380;
      expect(
        gap(field.weightsAt(x, y), movedField.weightsAt(x, y)),
      ).toBeLessThan(0.1);
    }
  });

  it("keeps Alaska, Hawaii and the lower 48 apart", () => {
    const points: MapPoint[] = [
      { x: 400, y: 200, color: 0 },
      { x: 600, y: 300, color: 2 },
      { x: 100, y: 520, color: 1 },
      { x: 300, y: 570, color: 2 },
    ];
    const field = buildField(points, grid);
    expect(field.weightsAt(60, 500)[1]).toBe(1);
    expect(field.weightsAt(260, 560)[2]).toBe(1);
    // Points added to Alaska and Hawaii leave the lower 48 as it was.
    const crowded = buildField(
      [...points, { x: 40, y: 500, color: 0 }, { x: 250, y: 545, color: 1 }],
      grid,
    );
    const random = seeded(6);
    for (let sample = 0; sample < 100; sample++) {
      const x = 150 + random() * 700;
      const y = 60 + random() * 380;
      expect(gap(field.weightsAt(x, y), crowded.weightsAt(x, y))).toBe(0);
    }
    expect(emptyParts(points)).toEqual([]);
    expect(emptyParts(points.slice(0, 3))).toEqual(["hawaii"]);
  });
});

describe("gridShares", () => {
  const points = [...scattered(25, 6, 11), ...insets];

  it("is weightsAt at every cell's center", () => {
    const shares = gridShares(grid, points);
    const field = buildField(points, grid);
    const random = seeded(12);
    for (let sample = 0; sample < 400; sample++) {
      const cell = Math.floor(random() * grid.columns * grid.rows);
      const [x, y] = cellCenter(grid, cell);
      const weights = field.weightsAt(x, y);
      for (let color = 0; color < MAX_COLORS; color++) {
        expect(shares[cell * MAX_COLORS + color]).toBeCloseTo(
          weights[color],
          6,
        );
      }
    }
  });

  it("is what the renderer counts from each point's Voronoi rows", () => {
    // The fragment shader's counting, cell by cell, on the CPU.
    const { spans, boxes } = voronoiRows(grid, points);
    const prefix = landPrefix(grid);
    const shares = gridShares(grid, points);
    const stride = grid.columns + 1;
    const random = seeded(13);
    for (let sample = 0; sample < 400; sample++) {
      const cell = Math.floor(random() * grid.columns * grid.rows);
      const column = cell % grid.columns;
      const row = (cell - column) / grid.columns;
      const [x, y] = cellCenter(grid, cell);
      const part = PART_IDS.indexOf(partAt(x, y));
      const counts = new Float64Array(MAX_COLORS);
      points.forEach((point, index) => {
        if (PART_IDS.indexOf(partAt(point.x, point.y)) !== part) return;
        const towardX = (point.x - grid.left) / grid.spacing - (column + 0.5);
        const towardY = (point.y - grid.top) / grid.spacing - (row + 0.5);
        const reach = towardX ** 2 + towardY ** 2;
        const [, firstRow, , lastRow] = boxes.subarray(
          4 * index,
          4 * index + 4,
        );
        for (let other = firstRow; other <= lastRow; other++) {
          let first = spans[2 * (index * grid.rows + other)];
          let last = spans[2 * (index * grid.rows + other) + 1];
          if (first > last) continue;
          const limit = reach - 2 * (other - row) * towardY;
          if (towardX > 0) {
            last = Math.min(
              last,
              Math.ceil(limit / (2 * towardX) + column) - 1,
            );
          } else if (towardX < 0) {
            first = Math.max(
              first,
              Math.floor(limit / (2 * towardX) + column) + 1,
            );
          } else if (limit <= 0) {
            continue;
          }
          if (first > last) continue;
          const line = (part * grid.rows + other) * stride;
          counts[point.color] += prefix[line + last + 1] - prefix[line + first];
        }
      });
      const total = sum(counts);
      if (total === 0) continue;
      for (let color = 0; color < MAX_COLORS; color++) {
        expect(counts[color] / total).toBeCloseTo(
          shares[cell * MAX_COLORS + color],
          6,
        );
      }
    }
  });
});

describe("mixColors", () => {
  it("gives a group's own color, the background where nothing is, and mixes in between", () => {
    const groups: Rgb[] = [
      [230, 159, 0],
      [86, 180, 233],
    ];
    const background: Rgb = [211, 218, 215];
    const orange = mixColors([1, 0], groups, background);
    orange.forEach((channel, index) => {
      expect(channel).toBeCloseTo(groups[0][index], 3);
    });
    expect(mixColors([0, 0], groups, background)).toEqual(background);
    const [lightness] = toOklab(
      mixColors([0.5, 0.5], groups, background).map(
        Math.round,
      ) as unknown as Rgb,
    );
    const [orangeLightness] = toOklab(groups[0]);
    const [blueLightness] = toOklab(groups[1]);
    expect(lightness).toBeCloseTo((orangeLightness + blueLightness) / 2, 2);
  });
});

describe("encodePoints", () => {
  it("round-trips to within a quarter map unit", () => {
    const points: MapPoint[] = [
      ...scattered(58, 7, 3),
      { x: -57.6, y: 600.2, color: 1 },
      { x: 957.5, y: 13, color: 6 },
    ];
    const encoded = encodePoints(points);
    expect(encoded).toMatch(/^([a-g]\d{8}){60}$/);
    const decoded = decodePoints(encoded);
    expect(decoded).not.toBeNull();
    decoded?.forEach((point, index) => {
      expect(point.color).toBe(points[index].color);
      expect(Math.abs(point.x - points[index].x)).toBeLessThanOrEqual(0.125);
      expect(Math.abs(point.y - points[index].y)).toBeLessThanOrEqual(0.125);
    });
    expect(encodePoints(decoded ?? [])).toBe(encoded);
    expect(decodePoints("")).toEqual([]);
    expect(decodePoints("h12345678")).toBeNull();
    expect(decodePoints("a1234567")).toBeNull();
  });
});

describe("buildLandAtlas", () => {
  it("finds land in each part and none in the sea", () => {
    // Kansas, Alaska, the Big Island; the Gulf of Mexico and the Pacific.
    expect(onLand(land, 480, 280)).toBe(true);
    expect(onLand(land, 100, 520)).toBe(true);
    expect(onLand(land, 310, 580)).toBe(true);
    expect(onLand(land, 650, 560)).toBe(false);
    expect(onLand(land, 290, 560)).toBe(false);
  });
});
