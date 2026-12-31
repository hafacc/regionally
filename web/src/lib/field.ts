import type { LandGrid } from "./land-grid";
import { MAX_COLORS } from "./maps";
import { type MapPoint, PART_IDS, partAt } from "./points";

/** Each land cell's nearest point in its part: the squared distance and that point's color. */
interface Nearest {
  /** Squared distance to the nearest point, in map units, or infinity where the part has no points. */
  squared: Float64Array;
  /** That point's color, or -1. */
  colors: Int8Array;
}

/** The points in each part, in `PART_IDS` order. */
function pointsInParts(points: readonly MapPoint[]): MapPoint[][] {
  const grouped: MapPoint[][] = PART_IDS.map(() => []);
  for (const point of points)
    grouped[PART_IDS.indexOf(partAt(point.x, point.y))].push(point);
  return grouped;
}

/** The nearest point in `points` to (x, y), or null when there are none. */
function nearestPoint(
  points: readonly MapPoint[],
  x: number,
  y: number,
): MapPoint | null {
  let best: MapPoint | null = null;
  let bestSquared = Number.POSITIVE_INFINITY;
  for (const point of points) {
    const squared = (point.x - x) ** 2 + (point.y - y) ** 2;
    if (squared < bestSquared) {
      best = point;
      bestSquared = squared;
    }
  }
  return best;
}

/** Each land cell's nearest point among its own part's, indexed by cell. */
function nearestOnLand(grid: LandGrid, parts: readonly MapPoint[][]): Nearest {
  const cellCount = grid.columns * grid.rows;
  const squared = new Float64Array(cellCount).fill(Number.POSITIVE_INFINITY);
  const colors = new Int8Array(cellCount).fill(-1);
  const { spacing, left, top, columns } = grid;
  grid.landCells.forEach((cells, part) => {
    const points = parts[part];
    if (points.length === 0) return;
    const xs = Float64Array.from(points, (point) => point.x);
    const ys = Float64Array.from(points, (point) => point.y);
    for (let index = 0; index < cells.length; index++) {
      const cell = cells[index];
      const column = cell % columns;
      const x = left + (column + 0.5) * spacing;
      const y = top + ((cell - column) / columns + 0.5) * spacing;
      let best = 0;
      let bestSquared = Number.POSITIVE_INFINITY;
      for (let index = 0; index < xs.length; index++) {
        const distance = (xs[index] - x) ** 2 + (ys[index] - y) ** 2;
        if (distance < bestSquared) {
          bestSquared = distance;
          best = index;
        }
      }
      squared[cell] = bestSquared;
      colors[cell] = points[best].color;
    }
  });
  return { squared, colors };
}

// Per color, per row, the change in count at each column; reused between calls.
let scratch = new Int32Array(0);

/**
 * How much of the land each grid cell would take, by color: for each cell
 * (its center) and each color, the land cells of its part that are closer
 * to it than to their nearest point, which has that color. `MAX_COLORS` per
 * cell, row by row, written into `into` when given. Each land cell adds its
 * nearest point's color to every cell of its part closer to it than that
 * point is, a disk drawn row by row as a start and an end; adding up along
 * each row then gives every cell's count at once. Cells of a part with no
 * points are all 0.
 */
export function gridCounts(
  grid: LandGrid,
  points: readonly MapPoint[],
  into: Int32Array = new Int32Array(grid.columns * grid.rows * MAX_COLORS),
): Int32Array {
  const { columns, rows, spacing } = grid;
  const parts = pointsInParts(points);
  const nearest = nearestOnLand(grid, parts);
  const stride = columns + 1;
  const plane = stride * rows;
  if (scratch.length < plane * MAX_COLORS)
    scratch = new Int32Array(plane * MAX_COLORS);
  const changes = scratch;
  const cellParts = grid.parts;
  for (let part = 0; part < grid.landCells.length; part++) {
    const cells = grid.landCells[part];
    const [firstColumn, firstRow, lastColumn, lastRow] = grid.partBoxes[part];
    if (parts[part].length > 0) {
      const scale = 1 / (spacing * spacing);
      for (let index = 0; index < cells.length; index++) {
        const cell = cells[index];
        const reach = nearest.squared[cell] * scale;
        const column = cell % columns;
        const row = (cell - column) / columns;
        const offset = nearest.colors[cell] * plane;
        const rowsAway = Math.ceil(Math.sqrt(reach)) - 1;
        const from = Math.max(firstRow, row - rowsAway);
        const to = Math.min(lastRow, row + rowsAway);
        for (let other = from; other <= to; other++) {
          const halfWidth =
            Math.ceil(Math.sqrt(reach - (other - row) ** 2)) - 1;
          if (halfWidth < 0) continue;
          const start = Math.max(firstColumn, column - halfWidth);
          const end = Math.min(lastColumn, column + halfWidth);
          if (start > end) continue;
          changes[offset + other * stride + start]++;
          changes[offset + other * stride + end + 1]--;
        }
      }
    }
    // Each change is read once and cleared, so the next call starts at 0.
    for (let color = 0; color < MAX_COLORS; color++) {
      for (let row = firstRow; row <= lastRow; row++) {
        const line = color * plane + row * stride;
        let count = 0;
        for (let column = firstColumn; column <= lastColumn; column++) {
          count += changes[line + column];
          changes[line + column] = 0;
          const cell = row * columns + column;
          if (cellParts[cell] === part) into[cell * MAX_COLORS + color] = count;
        }
        changes[line + lastColumn + 1] = 0;
      }
    }
  }
  return into;
}

const countsScratch = new WeakMap<LandGrid, Int32Array>();

/**
 * Each grid cell's shares of the colors, `MAX_COLORS` per cell, row by row,
 * written into `into` when given: for every cell's center, `weightsAt`
 * there, from `gridCounts`. Cells of a part with no points are all 0.
 */
export function gridShares(
  grid: LandGrid,
  points: readonly MapPoint[],
  into: Float32Array = new Float32Array(grid.columns * grid.rows * MAX_COLORS),
): Float32Array {
  const { columns, rows, spacing, left, top } = grid;
  let counts = countsScratch.get(grid);
  if (!counts) {
    counts = new Int32Array(columns * rows * MAX_COLORS);
    countsScratch.set(grid, counts);
  }
  gridCounts(grid, points, counts);
  const parts = pointsInParts(points);
  for (let cell = 0; cell < columns * rows; cell++) {
    const base = cell * MAX_COLORS;
    let total = 0;
    for (let color = 0; color < MAX_COLORS; color++)
      total += counts[base + color];
    if (total > 0) {
      for (let color = 0; color < MAX_COLORS; color++)
        into[base + color] = counts[base + color] / total;
    } else {
      into.fill(0, base, base + MAX_COLORS);
      // So close to a point that no land is nearer it than to the point.
      const column = cell % columns;
      const closest = nearestPoint(
        parts[grid.parts[cell]],
        left + (column + 0.5) * spacing,
        top + ((cell - column) / columns + 0.5) * spacing,
      );
      if (closest) into[base + closest.color] = 1;
    }
  }
  return into;
}

/** A map's colors worked out once, to read at many places. */
export interface Field {
  /**
   * Each color's share at a map location, `MAX_COLORS` long: they sum to 1,
   * or are all 0 where the location's part has no points.
   */
  weightsAt(x: number, y: number): Float64Array;
}

/**
 * The colors a set of points spreads over the land, by natural neighbors
 * (Sibson's rule) cut to the land on `grid`. Alaska, Hawaii and the lower 48
 * are each colored by their own points and their own land alone. At a place,
 * picture a new point put there: the land cells it would take, those closer
 * to it than to their nearest point, are its cell, and each color's share is
 * the part of that cell now nearest a point of that color. So a point's own
 * spot is its color; a place whose cell lies wholly in one color's land is
 * solid, however near another color's point; and the shares change smoothly
 * as the place or the points move. Where no land cell is closer to the place
 * than to a point, the place takes its nearest point's color.
 *
 * `gridShares` works out the same shares at every cell's center at once.
 *
 * ```ts
 * const field = buildField(points, grid);
 * const [orange, lightBlue] = field.weightsAt(480, 280);
 * ```
 */
export function buildField(points: readonly MapPoint[], grid: LandGrid): Field {
  const parts = pointsInParts(points);
  const nearest = nearestOnLand(grid, parts);
  const { spacing, left, top, columns } = grid;
  return {
    weightsAt(x, y) {
      const part = PART_IDS.indexOf(partAt(x, y));
      const weights = new Float64Array(MAX_COLORS);
      let total = 0;
      const cells = grid.landCells[part];
      for (let index = 0; index < cells.length; index++) {
        const cell = cells[index];
        const column = cell % columns;
        const cellX = left + (column + 0.5) * spacing;
        const cellY = top + ((cell - column) / columns + 0.5) * spacing;
        if ((cellX - x) ** 2 + (cellY - y) ** 2 < nearest.squared[cell]) {
          weights[nearest.colors[cell]]++;
          total++;
        }
      }
      if (total > 0) {
        for (let color = 0; color < MAX_COLORS; color++)
          weights[color] /= total;
      } else {
        const closest = nearestPoint(parts[part], x, y);
        if (closest) weights[closest.color] = 1;
      }
      return weights;
    },
  };
}
