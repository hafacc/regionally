import { type Atlas, shapesFor, US_VIEW_BOX } from "./atlas";
import type { CountyAtlas } from "./county-atlas";
import type { MapInfo } from "./maps";

/** The colors a map is drawn in. */
export interface MapColors {
  /** Fill per group, in group order. */
  groups: readonly string[];
  /** The line between states. */
  stateLine: string;
}

// Shared by every map drawn, so each outline is parsed once.
const paths = new Map<string, Path2D>();

/** Each piece's outline as a `Path2D`, in the map's `pieceIds` order. */
export function piecePaths(map: MapInfo, atlas: Atlas): Path2D[] {
  return shapesFor(map, atlas).map((shape) => {
    let path = paths.get(shape.fips);
    if (!path) {
      path = new Path2D(shape.path);
      paths.set(shape.fips, path);
    }
    return path;
  });
}

/**
 * Fill each piece with its group's color, stripe the pieces with more than one
 * option, and draw the state lines. The context's transform must already map
 * the atlas's coordinates onto the canvas; `pixel` is one CSS pixel in atlas
 * units, and `ratio` device pixels per CSS pixel.
 */
export function drawGroups(
  context: CanvasRenderingContext2D,
  shapes: readonly Path2D[],
  atlas: Atlas,
  labels: ArrayLike<number>,
  colors: MapColors,
  pixel: number,
  ratio: number,
  options?: readonly (readonly number[])[],
): void {
  context.lineJoin = "round";
  // Stripes about 5 CSS pixels wide, at 45°.
  const band = 5 * pixel;
  shapes.forEach((path, index) => {
    context.fillStyle = colors.groups[labels[index]] ?? "transparent";
    context.fill(path);
    const choices = options?.[index];
    if (choices && choices.length > 1) {
      context.save();
      context.clip(path);
      const [left, top, boxWidth, boxHeight] = US_VIEW_BOX;
      for (
        let offset = -boxHeight, stripe = 0;
        offset < boxWidth;
        offset += band, stripe++
      ) {
        context.fillStyle = colors.groups[choices[stripe % choices.length]];
        context.beginPath();
        context.moveTo(left + offset, top);
        context.lineTo(left + offset + band, top);
        context.lineTo(left + offset + band + boxHeight, top + boxHeight);
        context.lineTo(left + offset + boxHeight, top + boxHeight);
        context.fill();
      }
      context.restore();
      context.fillStyle = colors.groups[labels[index]] ?? "transparent";
    }
    // A hairline of the same color closes the antialiasing seams.
    context.strokeStyle = context.fillStyle;
    context.lineWidth = (0.6 * pixel) / ratio;
    context.stroke(path);
  });
  context.strokeStyle = colors.stateLine;
  context.lineWidth = pixel;
  context.stroke(new Path2D(atlas.stateBorders));
}

// Each county atlas's outlines and lines, parsed once however many
// maps draw them.
const countyPathCache = new WeakMap<CountyAtlas, Path2D[]>();
const countyLinePaths = new WeakMap<
  CountyAtlas,
  { county: Path2D; state: Path2D }
>();

/** The colors of the lines on a county map. */
export interface CountyLineColors {
  /** Between two counties of a state, drawn faintly; none without it. */
  county?: string;
  /** Between two states. */
  state: string;
}

/** Each county's outline as a `Path2D`, in `ALL_COUNTY_IDS` order. */
export function countyPaths(atlas: CountyAtlas): Path2D[] {
  let paths = countyPathCache.get(atlas);
  if (!paths) {
    paths = atlas.paths.map((path) => new Path2D(path));
    countyPathCache.set(atlas, paths);
  }
  return paths;
}

/**
 * Fill the counties by group, each group as one shape so no line shows
 * between two counties of the same group, stripe the counties with more than
 * one option, and draw over them the county lines, faintly, and the state
 * lines, thicker with county lines to stand out from than without. Same
 * conventions as `drawGroups`.
 */
export function drawCountyGroups(
  context: CanvasRenderingContext2D,
  atlas: CountyAtlas,
  labels: ArrayLike<number>,
  groups: readonly string[],
  lineColors: CountyLineColors,
  pixel: number,
  ratio: number,
  options?: readonly (readonly number[])[],
): void {
  const paths = countyPaths(atlas);
  context.lineJoin = "round";
  const regions = groups.map(() => new Path2D());
  paths.forEach((path, index) => {
    regions[labels[index]]?.addPath(path);
  });
  regions.forEach((region, group) => {
    context.fillStyle = groups[group];
    context.fill(region);
    // A hairline of the same color closes the antialiasing seams.
    context.strokeStyle = groups[group];
    context.lineWidth = (0.6 * pixel) / ratio;
    context.stroke(region);
  });
  // Stripes about 5 CSS pixels wide, at 45°, lined up across counties.
  const band = 5 * pixel;
  paths.forEach((path, index) => {
    const choices = options?.[index];
    if (!choices || choices.length < 2) return;
    const [minX, minY, maxX, maxY] = atlas.outlines[index].bbox;
    context.save();
    context.clip(path);
    for (
      let stripe = Math.floor((minX - maxY) / band) - 1;
      stripe * band <= maxX - minY;
      stripe++
    ) {
      const offset = stripe * band;
      const color =
        ((stripe % choices.length) + choices.length) % choices.length;
      context.fillStyle = groups[choices[color]];
      context.beginPath();
      context.moveTo(offset + minY, minY);
      context.lineTo(offset + band + minY, minY);
      context.lineTo(offset + band + maxY, maxY);
      context.lineTo(offset + maxY, maxY);
      context.fill();
    }
    context.restore();
  });
  let lines = countyLinePaths.get(atlas);
  if (!lines) {
    lines = {
      county: new Path2D(atlas.countyLines),
      state: new Path2D(atlas.stateLines),
    };
    countyLinePaths.set(atlas, lines);
  }
  if (lineColors.county) {
    context.strokeStyle = lineColors.county;
    context.lineWidth = 0.5 * pixel;
    context.stroke(lines.county);
  }
  context.strokeStyle = lineColors.state;
  context.lineWidth = (lineColors.county ? 1.5 : 0.75) * pixel;
  context.stroke(lines.state);
}
