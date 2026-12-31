import { gridCounts, gridShares } from "./field";
import { DRAWN_SPACING } from "./gl-field";
import type { LandAtlas } from "./land-atlas";
import { buildLandGrid, type LandGrid } from "./land-grid";
import { MAX_COLORS } from "./maps";
import { type MapPoint, PART_IDS, partAt } from "./points";

/**
 * The most any color's share of a place may change when points are left out
 * of a drawn results map, the only place they are: 0.02 is at most 5 of 255 in any screen color, less than anyone sees.
 */
export const PRUNE_LIMIT = 0.02;

/** The map as it is drawn: its grid, and the cells some land is drawn from. */
export interface DrawnLand {
  /** The grid the colors are drawn on. */
  grid: LandGrid;
  /** 1 for each cell with land in it or in a cell beside it, by index. */
  shown: Uint8Array;
}

/** The land on the drawn grid, islands too small to hold a cell's center included. */
export function drawnLand(atlas: LandAtlas): DrawnLand {
  const grid = buildLandGrid(atlas.outlines, DRAWN_SPACING);
  const { columns, rows, spacing, left, top } = grid;
  const shown = new Uint8Array(columns * rows);
  // Colors are mixed between cell centers, so land also shows its neighbors'.
  const show = (column: number, row: number) => {
    const lastColumn = Math.min(columns - 1, column + 1);
    const lastRow = Math.min(rows - 1, row + 1);
    for (let down = Math.max(0, row - 1); down <= lastRow; down++) {
      for (let across = Math.max(0, column - 1); across <= lastColumn; across++)
        shown[down * columns + across] = 1;
    }
  };
  for (const cells of grid.landCells) {
    for (const cell of cells) show(cell % columns, Math.floor(cell / columns));
  }
  for (const part of PART_IDS) {
    const { points } = atlas.outlines[part];
    for (let index = 0; index < points.length; index += 2) {
      show(
        Math.floor((points[index] - left) / spacing),
        Math.floor((points[index + 1] - top) / spacing),
      );
    }
  }
  return { grid, shown };
}

/** Cells, as first column, first row, last column and last row. */
type Box = readonly [number, number, number, number];

/** A land cell some point is nearest, and its nearest point without it. */
interface Freed {
  /** The land cell, by its place in the part's. */
  index: number;
  /** Its nearest other point. */
  nearest: number;
  /** The squared distance to that, in cells. */
  reach: number;
}

/**
 * One part's points while some are taken out, with what `gridCounts` and
 * `gridShares` keep for them, changed a point at a time.
 */
class PartPruner {
  readonly #grid: LandGrid;
  readonly #shown: Uint8Array;
  readonly #part: number;
  // The land cells' indexes, columns and rows.
  readonly #cells: Int32Array;
  readonly #columns: Int32Array;
  readonly #rows: Int32Array;
  // Each point's column and row in cells, fractions included.
  readonly #across: Float64Array;
  readonly #down: Float64Array;
  readonly #colors: Uint8Array;
  readonly #kept: number[];
  // Each land cell's nearest point, the first on a tie, and its squared
  // distance in cells.
  readonly #nearest: Int32Array;
  readonly #reach: Float64Array;
  // `MAX_COLORS` per grid cell: how much land each color takes now, and the
  // shares every point gave together.
  readonly #counts: Int32Array;
  readonly #original: Float32Array;
  // Per color, per row, the change in count at each column.
  readonly #changes: Int32Array;

  constructor(
    { grid, shown }: DrawnLand,
    part: number,
    points: readonly MapPoint[],
    counts: Int32Array,
    original: Float32Array,
    changes: Int32Array,
  ) {
    this.#grid = grid;
    this.#shown = shown;
    this.#part = part;
    this.#counts = counts;
    this.#original = original;
    this.#changes = changes;
    this.#cells = grid.landCells[part];
    this.#columns = this.#cells.map((cell) => cell % grid.columns);
    this.#rows = this.#cells.map((cell) => Math.floor(cell / grid.columns));
    this.#across = Float64Array.from(
      points,
      ({ x }) => (x - grid.left) / grid.spacing - 0.5,
    );
    this.#down = Float64Array.from(
      points,
      ({ y }) => (y - grid.top) / grid.spacing - 0.5,
    );
    this.#colors = Uint8Array.from(points, ({ color }) => color);
    this.#kept = points.map((_, index) => index);
    this.#nearest = new Int32Array(this.#cells.length);
    this.#reach = new Float64Array(this.#cells.length);
    for (let index = 0; index < this.#cells.length; index++) {
      const { nearest, reach } = this.#nearestTo(
        this.#columns[index],
        this.#rows[index],
        -1,
      );
      this.#nearest[index] = nearest;
      this.#reach[index] = reach;
    }
  }

  /** The points left, by index. */
  get kept(): readonly number[] {
    return this.#kept;
  }

  /** Whether a point is in some cells. */
  isIn(point: number, [left, top, right, bottom]: Box): boolean {
    const column = Math.round(this.#across[point]);
    const row = Math.round(this.#down[point]);
    return column >= left && column <= right && row >= top && row <= bottom;
  }

  /** The nearest point left to a place in cells, other than `except`. */
  #nearestTo(
    column: number,
    row: number,
    except: number,
  ): { nearest: number; reach: number } {
    let nearest = -1;
    let reach = Number.POSITIVE_INFINITY;
    for (const point of this.#kept) {
      if (point === except) continue;
      const squared =
        (this.#across[point] - column) ** 2 + (this.#down[point] - row) ** 2;
      if (squared < reach) {
        reach = squared;
        nearest = point;
      }
    }
    return { nearest, reach };
  }

  /**
   * Take a point out unless that puts some shown place's shares further than
   * `limit` from the original: the cells it changed, or null if it stays.
   */
  remove(point: number, limit: number): Box | null {
    const freed = this.#freedBy(point);
    const { change, box } = this.#redraw(point, freed, 1);
    if (change > limit) {
      this.#redraw(point, freed, -1);
      return null;
    } else {
      for (const { index, nearest, reach } of freed) {
        this.#nearest[index] = nearest;
        this.#reach[index] = reach;
      }
      this.#kept.splice(this.#kept.indexOf(point), 1);
      return box;
    }
  }

  /** The land cells nearest a point, each with its nearest point without it. */
  #freedBy(point: number): Freed[] {
    const freed: Freed[] = [];
    for (let index = 0; index < this.#nearest.length; index++) {
      if (this.#nearest[index] === point) {
        const { nearest, reach } = this.#nearestTo(
          this.#columns[index],
          this.#rows[index],
          point,
        );
        freed.push({ index, nearest, reach });
      }
    }
    return freed;
  }

  /**
   * How far the shares where a point is would be from the original without it.
   * That is where it counts most, and one cell is far quicker than them all.
   */
  changeAt(point: number): number {
    const column = Math.round(this.#across[point]);
    const row = Math.round(this.#down[point]);
    const { columns, rows, parts } = this.#grid;
    const cell = row * columns + column;
    if (
      column < 0 ||
      column >= columns ||
      row < 0 ||
      row >= rows ||
      !this.#shown[cell] ||
      parts[cell] !== this.#part
    )
      return 0;
    const counts = Array.from(
      this.#counts.subarray(cell * MAX_COLORS, (cell + 1) * MAX_COLORS),
    );
    const color = this.#colors[point];
    for (const { index, nearest, reach } of this.#freedBy(point)) {
      const squared =
        (this.#columns[index] - column) ** 2 + (this.#rows[index] - row) ** 2;
      if (squared < this.#reach[index]) counts[color]--;
      if (squared < reach) counts[this.#colors[nearest]]++;
    }
    return this.#changeOf(cell, counts, point);
  }

  /** How far a cell's shares, from its counts without a point, are from the original. */
  #changeOf(cell: number, counts: ArrayLike<number>, without: number): number {
    let total = 0;
    for (let color = 0; color < MAX_COLORS; color++) total += counts[color];
    let only = -1;
    if (total === 0) {
      const column = cell % this.#grid.columns;
      const row = (cell - column) / this.#grid.columns;
      only = this.#colors[this.#nearestTo(column, row, without).nearest];
    }
    let most = 0;
    for (let color = 0; color < MAX_COLORS; color++) {
      const share = total > 0 ? counts[color] / total : color === only ? 1 : 0;
      most = Math.max(
        most,
        Math.abs(share - this.#original[cell * MAX_COLORS + color]),
      );
    }
    return most;
  }

  /**
   * Redraw the disks of the land cells a point frees, as `gridCounts` draws
   * them, bringing the counts up to its removal, or with a `direction` of -1
   * back again: the cells redrawn, and the furthest a shown one's shares then
   * are from the original.
   */
  #redraw(
    point: number,
    freed: readonly Freed[],
    direction: 1 | -1,
  ): { change: number; box: Box } {
    const { columns, rows, parts, partBoxes } = this.#grid;
    const [firstColumn, firstRow, lastColumn, lastRow] = partBoxes[this.#part];
    const stride = columns + 1;
    const plane = stride * rows;
    const changes = this.#changes;
    let boxLeft = lastColumn + 1;
    let boxRight = firstColumn - 1;
    let boxTop = lastRow + 1;
    let boxBottom = firstRow - 1;
    const color = this.#colors[point];
    const colors = [
      ...new Set([color, ...freed.map(({ nearest }) => this.#colors[nearest])]),
    ];
    const disk = (
      column: number,
      row: number,
      reach: number,
      ofColor: number,
      sign: number,
    ) => {
      const rowsAway = Math.ceil(Math.sqrt(reach)) - 1;
      const from = Math.max(firstRow, row - rowsAway);
      const to = Math.min(lastRow, row + rowsAway);
      for (let line = from; line <= to; line++) {
        const halfWidth = Math.ceil(Math.sqrt(reach - (line - row) ** 2)) - 1;
        if (halfWidth < 0) continue;
        const start = Math.max(firstColumn, column - halfWidth);
        const end = Math.min(lastColumn, column + halfWidth);
        if (start > end) continue;
        const at = ofColor * plane + line * stride;
        changes[at + start] += sign;
        changes[at + end + 1] -= sign;
        if (start < boxLeft) boxLeft = start;
        if (end > boxRight) boxRight = end;
        if (line < boxTop) boxTop = line;
        if (line > boxBottom) boxBottom = line;
      }
    };
    for (const { index, nearest, reach } of freed) {
      const column = this.#columns[index];
      const row = this.#rows[index];
      disk(column, row, this.#reach[index], color, -direction);
      disk(column, row, reach, this.#colors[nearest], direction);
    }
    const running = new Int32Array(MAX_COLORS);
    const counts = new Int32Array(MAX_COLORS);
    let change = 0;
    for (let row = boxTop; row <= boxBottom; row++) {
      running.fill(0);
      for (let column = boxLeft; column <= boxRight + 1; column++) {
        let changed = false;
        for (const other of colors) {
          const at = other * plane + row * stride + column;
          running[other] += changes[at];
          changes[at] = 0;
          if (running[other] !== 0) changed = true;
        }
        const cell = row * columns + column;
        if (column > boxRight || parts[cell] !== this.#part) continue;
        const base = cell * MAX_COLORS;
        for (const other of colors)
          this.#counts[base + other] += running[other];
        if (direction === 1 && this.#shown[cell]) {
          let total = 0;
          for (let other = 0; other < MAX_COLORS; other++) {
            counts[other] = this.#counts[base + other];
            total += counts[other];
          }
          if (changed || total === 0)
            change = Math.max(change, this.#changeOf(cell, counts, point));
        }
      }
    }
    return { change, box: [boxLeft, boxTop, boxRight, boxBottom] };
  }
}

/**
 * A points map without the points that don't show: taken out one at a time,
 * always the one whose own spot changes least, as long as no
 * color's share of any place on land gets further than `limit` from what
 * all the points together gave it. Every part keeps at least one point. Only
 * for drawing: answers, the consensus and everything worked out from either
 * keep every point.
 */
export function prunePoints(
  points: readonly MapPoint[],
  land: DrawnLand,
  limit: number = PRUNE_LIMIT,
): MapPoint[] {
  const { grid } = land;
  const counts = gridCounts(grid, points);
  const original = gridShares(grid, points);
  const changes = new Int32Array((grid.columns + 1) * grid.rows * MAX_COLORS);
  const kept = PART_IDS.flatMap((part, partIndex) => {
    const members = points.flatMap((point, index) =>
      partAt(point.x, point.y) === part ? [index] : [],
    );
    if (members.length < 2) return members;
    const pruner = new PartPruner(
      land,
      partIndex,
      members.map((index) => points[index]),
      counts,
      original,
      changes,
    );
    // Later removals only add to the change one makes, bar rare exceptions, so
    // it is worked out again only when it comes up as the least, and a point
    // past the limit stays for good.
    const waiting = new Map(
      pruner.kept.map((point) => [
        point,
        { change: pruner.changeAt(point), stale: false },
      ]),
    );
    while (waiting.size > 0 && pruner.kept.length > 1) {
      const [least, removal] = [...waiting].reduce((best, other) =>
        other[1].change < best[1].change ? other : best,
      );
      if (removal.change > limit) break;
      if (removal.stale) {
        waiting.set(least, { change: pruner.changeAt(least), stale: false });
      } else {
        waiting.delete(least);
        const box = pruner.remove(least, limit);
        if (box) {
          for (const [other, itsRemoval] of waiting) {
            if (pruner.isIn(other, box)) itsRemoval.stale = true;
          }
        }
      }
    }
    return pruner.kept.map((index) => members[index]);
  });
  return kept
    .sort((first, second) => first - second)
    .map((index) => points[index]);
}
