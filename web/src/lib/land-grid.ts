import type { PieceOutline } from "./brush";
import { INSET_BOXES, PART_IDS, type PartId, partAt } from "./points";

/**
 * Square cells over the whole map, each tagged with the part its center is
 * in and whether that center is on the part's land. The point colors are
 * worked out per cell.
 */
export interface LandGrid {
  /** A cell's side, in map units. */
  spacing: number;
  /** The first column's left edge, in map units. */
  left: number;
  /** The first row's top edge, in map units. */
  top: number;
  /** Cells across. */
  columns: number;
  /** Cells down. */
  rows: number;
  /** Each cell's part, as its index in `PART_IDS`, row by row. */
  parts: Uint8Array;
  /** Each part's land cells, by index row by row, in `PART_IDS` order. */
  landCells: readonly Int32Array[];
  /** Each part's cells in columns and rows: first column, first row, last column, last row. */
  partBoxes: readonly (readonly [number, number, number, number])[];
}

/** The map's extent the grid covers: left, top, right, bottom, in map units. */
const MAP_EXTENT = [-66, 0, 976, 610] as const;

/**
 * Where each part's cells are, as `partAt` draws them: left, top, right,
 * bottom. An inset's box runs on to the map's edges.
 */
const PART_EXTENTS: Readonly<
  Record<PartId, readonly [number, number, number, number]>
> = {
  mainland: MAP_EXTENT,
  alaska: [
    MAP_EXTENT[0],
    INSET_BOXES.alaska[1],
    INSET_BOXES.alaska[2],
    MAP_EXTENT[3],
  ],
  hawaii: [
    INSET_BOXES.hawaii[0],
    INSET_BOXES.hawaii[1],
    INSET_BOXES.hawaii[2],
    MAP_EXTENT[3],
  ],
};

/** A cell's center in map units. */
export function cellCenter(grid: LandGrid, cell: number): [number, number] {
  const column = cell % grid.columns;
  const row = (cell - column) / grid.columns;
  return [
    grid.left + (column + 0.5) * grid.spacing,
    grid.top + (row + 0.5) * grid.spacing,
  ];
}

/**
 * The cells of side `spacing` map units over the map, with each part's land
 * found by filling its outlines row by row (even-odd, as `containsPoint`).
 */
export function buildLandGrid(
  outlines: Readonly<Record<PartId, PieceOutline>>,
  spacing: number,
): LandGrid {
  const [left, top, right, bottom] = MAP_EXTENT;
  const columns = Math.ceil((right - left) / spacing);
  const rows = Math.ceil((bottom - top) / spacing);
  const parts = new Uint8Array(columns * rows);
  for (let row = 0; row < rows; row++) {
    const y = top + (row + 0.5) * spacing;
    for (let column = 0; column < columns; column++) {
      const x = left + (column + 0.5) * spacing;
      parts[row * columns + column] = PART_IDS.indexOf(partAt(x, y));
    }
  }
  const landCells = PART_IDS.map((part, partIndex) => {
    const cells: number[] = [];
    const { points, ringEnds } = outlines[part];
    const crossings: number[] = [];
    for (let row = 0; row < rows; row++) {
      const y = top + (row + 0.5) * spacing;
      crossings.length = 0;
      let ringStart = 0;
      for (const ringEnd of ringEnds) {
        for (
          let current = ringStart, previous = ringEnd - 1;
          current < ringEnd;
          previous = current++
        ) {
          const currentY = points[2 * current + 1];
          const previousY = points[2 * previous + 1];
          if (currentY > y !== previousY > y) {
            const currentX = points[2 * current];
            const previousX = points[2 * previous];
            crossings.push(
              ((previousX - currentX) * (y - currentY)) /
                (previousY - currentY) +
                currentX,
            );
          }
        }
        ringStart = ringEnd;
      }
      crossings.sort((first, second) => first - second);
      for (let pair = 0; pair + 1 < crossings.length; pair += 2) {
        const first = Math.max(
          0,
          Math.ceil((crossings[pair] - left) / spacing - 0.5),
        );
        const last = Math.min(
          columns - 1,
          Math.ceil((crossings[pair + 1] - left) / spacing - 0.5) - 1,
        );
        for (let column = first; column <= last; column++) {
          const cell = row * columns + column;
          if (parts[cell] === partIndex) cells.push(cell);
        }
      }
    }
    return Int32Array.from(cells.sort((first, second) => first - second));
  });
  const partBoxes = PART_IDS.map((part) => {
    const [partLeft, partTop, partRight, partBottom] = PART_EXTENTS[part];
    const column = (x: number) =>
      Math.min(columns - 1, Math.max(0, Math.floor((x - left) / spacing)));
    const row = (y: number) =>
      Math.min(rows - 1, Math.max(0, Math.floor((y - top) / spacing)));
    return [
      column(partLeft),
      row(partTop),
      column(partRight),
      row(partBottom),
    ] as const;
  });
  return { spacing, left, top, columns, rows, parts, landCells, partBoxes };
}
