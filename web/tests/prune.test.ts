import { describe, expect, it } from "bun:test";
import type { Topology } from "topojson-specification";
import nation from "us-atlas/nation-albers-10m.json";
import { randomInt, seededRandom } from "../src/lib/analysis/random";
import { gridShares } from "../src/lib/field";
import { buildLandAtlas } from "../src/lib/land-atlas";
import { cellCenter } from "../src/lib/land-grid";
import { MAX_COLORS } from "../src/lib/maps";
import { type MapPoint, PART_IDS, partAt } from "../src/lib/points";
import { drawnLand, PRUNE_LIMIT, prunePoints } from "../src/lib/prune";

const land = drawnLand(buildLandAtlas(nation as unknown as Topology));

/** `count` points at random places on a part's land, colored by `colorAt`. */
function scatter(
  part: number,
  count: number,
  seed: number,
  colorAt: (x: number, y: number) => number,
): MapPoint[] {
  const random = seededRandom(seed);
  const cells = land.grid.landCells[part];
  return Array.from({ length: count }, () => {
    const [x, y] = cellCenter(
      land.grid,
      cells[randomInt(random, cells.length)],
    );
    return { x, y, color: colorAt(x, y) };
  });
}

/** The most any color's share differs between two maps at any place on land. */
function mostChange(first: MapPoint[], second: MapPoint[]): number {
  const before = gridShares(land.grid, first);
  const after = gridShares(land.grid, second);
  let most = 0;
  land.shown.forEach((shown, cell) => {
    if (!shown) return;
    for (let color = 0; color < MAX_COLORS; color++) {
      const at = cell * MAX_COLORS + color;
      most = Math.max(most, Math.abs(before[at] - after[at]));
    }
  });
  return most;
}

// Each check draws the whole map, which takes a while on a busy machine.
const DRAWING_TIMEOUT = 120_000;

const halves = [
  ...scatter(0, 60, 1, (x) => (x < 480 ? 0 : 1)),
  ...scatter(1, 5, 2, (_, y) => (y < 530 ? 0 : 2)),
  ...scatter(2, 4, 3, () => 1),
];

describe("prunePoints", () => {
  it(
    "drops points while the map stays within the limit of the original",
    () => {
      for (const limit of [0.01, PRUNE_LIMIT, 0.2]) {
        const kept = prunePoints(halves, land, limit);
        expect(kept.length).toBeLessThan(halves.length / 2);
        expect(mostChange(halves, kept)).toBeLessThanOrEqual(limit + 1e-6);
        // The points left are the originals, in the same order.
        expect(kept).toEqual(halves.filter((point) => kept.includes(point)));
      }
      expect(halves).toHaveLength(69);
    },
    DRAWING_TIMEOUT,
  );

  it(
    "leaves nothing more it could drop",
    () => {
      const kept = prunePoints(halves, land);
      for (const point of kept) {
        const without = kept.filter((other) => other !== point);
        const parts = new Set(without.map(({ x, y }) => partAt(x, y)));
        if (parts.size === PART_IDS.length)
          expect(mostChange(halves, without)).toBeGreaterThan(PRUNE_LIMIT);
      }
    },
    DRAWING_TIMEOUT,
  );

  it(
    "goes down to one point in a part of one color, never to none",
    () => {
      const solid = PART_IDS.flatMap((_, part) =>
        scatter(part, 8, part, () => part),
      );
      const kept = prunePoints(solid, land);
      expect(kept.map(({ x, y }) => partAt(x, y))).toEqual([...PART_IDS]);
      // Even when anything goes.
      expect(prunePoints(halves, land, 1)).toHaveLength(PART_IDS.length);
    },
    DRAWING_TIMEOUT,
  );
});
