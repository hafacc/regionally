/**
 * Print, as JSON, the color the renderer should draw at each map location,
 * from JSON on stdin: `{ points, locations, groups, background }`. Each grid
 * cell's color is `gridShares` mixed by `mixColors`, and a location's is
 * those of the four nearest cell centers mixed linearly, as the texture is
 * filtered. Run by bun, since Playwright's loader can't import the atlas JSON.
 */
import type { Topology } from "topojson-specification";
import nation from "us-atlas/nation-albers-10m.json";
import { gridShares } from "../src/lib/field.ts";
import { DRAWN_SPACING, mixColors, type Rgb } from "../src/lib/gl-field.ts";
import { buildLandAtlas } from "../src/lib/land-atlas.ts";
import { buildLandGrid } from "../src/lib/land-grid.ts";
import { MAX_COLORS } from "../src/lib/maps.ts";
import type { MapPoint } from "../src/lib/points.ts";

const { points, locations, groups, background } = JSON.parse(
  await Bun.stdin.text(),
) as {
  points: MapPoint[];
  locations: [number, number][];
  groups: Rgb[];
  background: Rgb;
};
const grid = buildLandGrid(
  buildLandAtlas(nation as unknown as Topology).outlines,
  DRAWN_SPACING,
);
const shares = gridShares(grid, points);
const { columns, rows, spacing, left, top } = grid;
const cellColor = (column: number, row: number): Rgb => {
  const cell = row * columns + column;
  return mixColors(
    shares.subarray(cell * MAX_COLORS, (cell + 1) * MAX_COLORS),
    groups,
    background,
  );
};
console.log(
  JSON.stringify(
    locations.map(([x, y]) => {
      const across = Math.min(
        columns - 1,
        Math.max(0, (x - left) / spacing - 0.5),
      );
      const down = Math.min(rows - 1, Math.max(0, (y - top) / spacing - 0.5));
      const column = Math.min(columns - 2, Math.floor(across));
      const row = Math.min(rows - 2, Math.floor(down));
      const right = across - column;
      const lower = down - row;
      const mixed = [0, 0, 0];
      for (const [cellColumn, cellRow, weight] of [
        [column, row, (1 - right) * (1 - lower)],
        [column + 1, row, right * (1 - lower)],
        [column, row + 1, (1 - right) * lower],
        [column + 1, row + 1, right * lower],
      ] as const) {
        cellColor(cellColumn, cellRow).forEach((channel, index) => {
          mixed[index] += weight * channel;
        });
      }
      return mixed;
    }),
  ),
);
