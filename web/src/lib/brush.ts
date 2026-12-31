import { UNPAINTED } from "./palette";

/** A piece's outline in map units, for hit tests. */
export interface PieceOutline {
  /** Every ring's points, x then y, one ring after another. */
  points: Float32Array;
  /** Where each ring ends, in points (not numbers). */
  ringEnds: Uint32Array;
  /** Bounding box: least x, least y, greatest x, greatest y. */
  bbox: [number, number, number, number];
}

/** A grid over the map listing, per cell, the pieces whose box overlaps it. */
export interface HitGrid {
  /** Columns. */
  columns: number;
  /** Rows. */
  rows: number;
  /** One cell's width, in map units. */
  cellWidth: number;
  /** One cell's height, in map units. */
  cellHeight: number;
  /** Piece indexes per cell, row by row. */
  cells: Int32Array[];
}

/** Bucket pieces into a `columns` by `rows` grid over a `width` by `height` map. */
export function buildHitGrid(
  outlines: readonly PieceOutline[],
  width: number,
  height: number,
  columns = 64,
  rows = 40,
): HitGrid {
  const cellWidth = width / columns;
  const cellHeight = height / rows;
  const lists: number[][] = Array.from({ length: columns * rows }, () => []);
  outlines.forEach((outline, index) => {
    const [minX, minY, maxX, maxY] = outline.bbox;
    const [firstColumn, lastColumn] = cellSpan(minX, maxX, cellWidth, columns);
    const [firstRow, lastRow] = cellSpan(minY, maxY, cellHeight, rows);
    for (let row = firstRow; row <= lastRow; row++) {
      for (let column = firstColumn; column <= lastColumn; column++) {
        lists[row * columns + column].push(index);
      }
    }
  });
  return {
    columns,
    rows,
    cellWidth,
    cellHeight,
    cells: lists.map((list) => Int32Array.from(list)),
  };
}

/** The first and last cell a span from `low` to `high` touches, clamped to the grid. */
function cellSpan(
  low: number,
  high: number,
  cellSize: number,
  count: number,
): [number, number] {
  const clamp = (cell: number) => Math.min(count - 1, Math.max(0, cell));
  return [
    clamp(Math.floor(low / cellSize)),
    clamp(Math.floor(high / cellSize)),
  ];
}

/** Whether a point is inside an outline, holes and all (even-odd). */
export function containsPoint(
  outline: PieceOutline,
  x: number,
  y: number,
): boolean {
  const [minX, minY, maxX, maxY] = outline.bbox;
  if (x < minX || x > maxX || y < minY || y > maxY) return false;
  const { points, ringEnds } = outline;
  let inside = false;
  let ringStart = 0;
  for (const ringEnd of ringEnds) {
    for (
      let current = ringStart, previous = ringEnd - 1;
      current < ringEnd;
      previous = current++
    ) {
      const currentX = points[2 * current];
      const currentY = points[2 * current + 1];
      const previousX = points[2 * previous];
      const previousY = points[2 * previous + 1];
      if (
        currentY > y !== previousY > y &&
        x <
          ((previousX - currentX) * (y - currentY)) / (previousY - currentY) +
            currentX
      ) {
        inside = !inside;
      }
    }
    ringStart = ringEnd;
  }
  return inside;
}

/** Whether any edge of an outline comes within `radius` of a point. */
export function edgeWithin(
  outline: PieceOutline,
  x: number,
  y: number,
  radius: number,
): boolean {
  const [minX, minY, maxX, maxY] = outline.bbox;
  if (
    x < minX - radius ||
    x > maxX + radius ||
    y < minY - radius ||
    y > maxY + radius
  ) {
    return false;
  }
  const { points, ringEnds } = outline;
  const radiusSquared = radius * radius;
  let ringStart = 0;
  for (const ringEnd of ringEnds) {
    for (
      let current = ringStart, previous = ringEnd - 1;
      current < ringEnd;
      previous = current++
    ) {
      const startX = points[2 * previous];
      const startY = points[2 * previous + 1];
      const deltaX = points[2 * current] - startX;
      const deltaY = points[2 * current + 1] - startY;
      const lengthSquared = deltaX * deltaX + deltaY * deltaY;
      const along =
        lengthSquared > 0
          ? Math.min(
              1,
              Math.max(
                0,
                ((x - startX) * deltaX + (y - startY) * deltaY) / lengthSquared,
              ),
            )
          : 0;
      const offsetX = startX + along * deltaX - x;
      const offsetY = startY + along * deltaY - y;
      if (offsetX * offsetX + offsetY * offsetY <= radiusSquared) return true;
    }
    ringStart = ringEnd;
  }
  return false;
}

/**
 * The pieces a round brush of `radius` at a point touches: those it is
 * inside of, or whose edge it reaches. A `radius` of 0 finds the piece
 * under the point.
 */
export function brushHits(
  outlines: readonly PieceOutline[],
  grid: HitGrid,
  x: number,
  y: number,
  radius: number,
): number[] {
  const [firstColumn, lastColumn] = cellSpan(
    x - radius,
    x + radius,
    grid.cellWidth,
    grid.columns,
  );
  const [firstRow, lastRow] = cellSpan(
    y - radius,
    y + radius,
    grid.cellHeight,
    grid.rows,
  );
  const hits = new Set<number>();
  const checked = new Set<number>();
  for (let row = firstRow; row <= lastRow; row++) {
    for (let column = firstColumn; column <= lastColumn; column++) {
      for (const index of grid.cells[row * grid.columns + column]) {
        if (checked.has(index)) continue;
        checked.add(index);
        const outline = outlines[index];
        if (
          containsPoint(outline, x, y) ||
          (radius > 0 && edgeWithin(outline, x, y, radius))
        ) {
          hits.add(index);
        }
      }
    }
  }
  return [...hits].sort((left, right) => left - right);
}

/**
 * Where to dab a brush of `radius` along a drag from one point to the next:
 * half a radius apart, so the stroke leaves no gaps, the last point
 * included and the first left out (it was dabbed already).
 */
export function strokeSteps(
  from: readonly [number, number],
  to: readonly [number, number],
  radius: number,
): [number, number][] {
  const [fromX, fromY] = from;
  const [toX, toY] = to;
  const distance = Math.hypot(toX - fromX, toY - fromY);
  const count = Math.max(1, Math.ceil(distance / Math.max(radius / 2, 1e-6)));
  return Array.from({ length: count }, (_, step) => [
    fromX + ((toX - fromX) * (step + 1)) / count,
    fromY + ((toY - fromY) * (step + 1)) / count,
  ]);
}

/**
 * Every piece's color once the gaps are filled: painted pieces keep theirs,
 * and the unpainted take the color spreading out from the painted ones over
 * `neighbors`, one step at a time, the lowest color winning a tie. Pieces no
 * painted piece reaches (islands) take the color of the painted piece
 * nearest by straight-line distance between `places` (points of any
 * dimension), the lowest index winning a tie. With nothing painted,
 * everything stays `UNPAINTED`.
 */
export function fillGaps(
  colors: ArrayLike<number>,
  neighbors: readonly (readonly number[])[],
  places: readonly (readonly number[])[],
): Int8Array {
  const count = colors.length;
  const filled = new Int8Array(count).fill(UNPAINTED);
  let frontier: number[] = [];
  for (let index = 0; index < count; index++) {
    if (colors[index] !== UNPAINTED) {
      filled[index] = colors[index];
      frontier.push(index);
    }
  }
  if (frontier.length === 0) return filled;
  const painted = frontier;
  // The step each piece was reached in, painted pieces at step 0.
  const reachedAt = new Int32Array(count);
  for (let step = 1; frontier.length > 0; step++) {
    // Each piece first reached in this step takes the lowest color among the
    // frontier pieces next to it.
    const reached: number[] = [];
    for (const index of frontier) {
      for (const neighbor of neighbors[index]) {
        if (colors[neighbor] !== UNPAINTED) continue;
        if (filled[neighbor] === UNPAINTED) {
          reached.push(neighbor);
          reachedAt[neighbor] = step;
          filled[neighbor] = filled[index];
        } else if (
          reachedAt[neighbor] === step &&
          filled[index] < filled[neighbor]
        ) {
          filled[neighbor] = filled[index];
        }
      }
    }
    frontier = reached;
  }
  for (let index = 0; index < count; index++) {
    if (filled[index] !== UNPAINTED) continue;
    const place = places[index];
    let nearest = painted[0];
    let nearestDistance = Number.POSITIVE_INFINITY;
    for (const candidate of painted) {
      const candidatePlace = places[candidate];
      let distance = 0;
      for (let axis = 0; axis < place.length; axis++) {
        distance += (candidatePlace[axis] - place[axis]) ** 2;
      }
      if (distance < nearestDistance) {
        nearest = candidate;
        nearestDistance = distance;
      }
    }
    filled[index] = colors[nearest];
  }
  return filled;
}
