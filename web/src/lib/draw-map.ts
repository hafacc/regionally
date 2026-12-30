import { type Atlas, shapesFor, US_VIEW_BOX } from "./atlas";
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
