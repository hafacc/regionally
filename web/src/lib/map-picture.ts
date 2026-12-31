import { type Atlas, US_VIEW_BOX } from "./atlas";
import { drawGroups, piecePaths } from "./draw-map";
import { MAX_COLORS, STATES_MAP } from "./maps";

/** A map to draw as a picture: the states by region. */
export interface MapPicture {
  /** Which map it is. */
  kind: "states";
  /** The states' shapes. */
  atlas: Atlas;
  /** Group per state. */
  labels: ArrayLike<number>;
  /** Per state, every group it could be in; more than one draws stripes. */
  options?: readonly (readonly number[])[];
}

/** Large for a map to look at and save; small for one of many. */
export type PictureSize = "large" | "small";

/**
 * Pixels per map unit, and pixels the state lines take: 2460 by 1452, sharp
 * across a wide screen, or 820 by 484, sharp across a third of one.
 */
const SCALES: Record<PictureSize, { scale: number; line: number }> = {
  large: { scale: 2.4, line: 3 },
  small: { scale: 0.8, line: 2 },
};

/**
 * Draw a map on a canvas of its own, on the solid background and in the colors
 * `style` has for the page's theme, so it blends into the page and stays
 * readable wherever it is saved. Throws when the browser can't draw it.
 */
export function drawPicture(
  picture: MapPicture,
  style: CSSStyleDeclaration,
  size: PictureSize,
): HTMLCanvasElement {
  const { scale, line } = SCALES[size];
  const [left, top, width, height] = US_VIEW_BOX;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("no 2D canvas");
  const color = (name: string) => style.getPropertyValue(name).trim();
  const groups = Array.from({ length: MAX_COLORS }, (_, group) =>
    color(`--color-group-${group}`),
  );
  const stateLine = color("--color-state-line");
  const pixel = line / scale;
  context.fillStyle = color("--color-surface");
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.setTransform(scale, 0, 0, scale, -left * scale, -top * scale);
  const { atlas, labels, options } = picture;
  drawGroups(
    context,
    piecePaths(STATES_MAP, atlas),
    atlas,
    labels,
    { groups, stateLine },
    pixel,
    1,
    options,
  );
  return canvas;
}
