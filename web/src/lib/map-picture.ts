import { type Atlas, US_VIEW_BOX } from "./atlas";
import type { CountyAtlas } from "./county-atlas";
import { drawCountyGroups, drawGroups, piecePaths } from "./draw-map";
import { DRAWN_SPACING, FieldRenderer } from "./gl-field";
import type { LandAtlas } from "./land-atlas";
import { buildLandGrid } from "./land-grid";
import { MAX_COLORS, STATES_MAP } from "./maps";
import { resolveColor } from "./palette";
import type { MapPoint } from "./points";

/** The regions a map's pieces are in. */
interface PieceRegions {
  /** Group per piece. */
  labels: ArrayLike<number>;
  /** Per piece, every group it could be in; more than one draws stripes. */
  options?: readonly (readonly number[])[];
}

/** A map to draw as a picture: the states or counties by region, or the points' colors. */
export type MapPicture =
  | ({ kind: "states"; atlas: Atlas } & PieceRegions)
  | ({ kind: "counties"; atlas: CountyAtlas } & PieceRegions)
  | {
      kind: "points";
      atlas: Atlas;
      land: LandAtlas;
      points: readonly MapPoint[];
    };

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
 * Draw a map on a canvas of its own, in the colors `style` has for the page's
 * theme. All but the map is transparent, so it goes on a light or a dark page
 * wherever it is saved. Throws when the browser can't draw it.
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
  context.setTransform(scale, 0, 0, scale, -left * scale, -top * scale);
  if (picture.kind === "states") {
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
  } else if (picture.kind === "counties") {
    const { atlas, labels, options } = picture;
    // So small, lines between counties would only gray it.
    const county = size === "large" ? color("--color-county-ink") : undefined;
    drawCountyGroups(
      context,
      atlas,
      labels,
      groups,
      { county, state: color("--color-state-ink") },
      pixel,
      1,
      options,
    );
  } else {
    drawField(context, picture, color, groups, pixel);
  }
  return canvas;
}

/** Draw the points' colors over the land, the state lines and the points. */
function drawField(
  context: CanvasRenderingContext2D,
  { atlas, land, points }: Extract<MapPicture, { kind: "points" }>,
  color: (name: string) => string,
  groups: readonly string[],
  pixel: number,
): void {
  const { canvas: field, renderer } = fieldFor(land);
  renderer.setColors(
    groups.map(resolveColor),
    resolveColor(color("--color-unpainted")),
  );
  renderer.setPoints(points);
  const [left, top, width, height] = US_VIEW_BOX;
  renderer.draw(
    [left, top, width, height],
    context.canvas.width,
    context.canvas.height,
  );
  const coast = new Path2D(land.landPath);
  context.save();
  context.clip(coast, "evenodd");
  // At once, before the browser clears what WebGL drew.
  context.drawImage(field, left, top, width, height);
  context.restore();
  context.lineJoin = "round";
  context.strokeStyle = color("--color-state-line");
  context.lineWidth = 1.5 * pixel;
  context.stroke(new Path2D(atlas.stateBorders));
  context.strokeStyle = color("--color-nation-line");
  context.lineWidth = pixel;
  context.stroke(coast);
  const circle = (point: MapPoint, radius: number) => {
    context.beginPath();
    context.arc(point.x, point.y, radius, 0, 2 * Math.PI);
  };
  for (const point of points) {
    circle(point, 4.5);
    context.fillStyle = groups[point.color];
    context.fill();
    context.strokeStyle = color("--color-surface");
    context.lineWidth = 1.5 * pixel;
    context.stroke();
    circle(point, 5.6);
    context.globalAlpha = 0.7;
    context.strokeStyle = color("--color-text");
    context.lineWidth = pixel;
    context.stroke();
    context.globalAlpha = 1;
  }
}

/** A canvas off the page and what draws the points' colors into it. */
interface Field {
  land: LandAtlas;
  canvas: HTMLCanvasElement;
  renderer: FieldRenderer;
}

// One for every picture, since a browser keeps only a few WebGL contexts.
let shared: Field | null = null;

function fieldFor(land: LandAtlas): Field {
  const lost = shared?.canvas.getContext("webgl2")?.isContextLost();
  if (!shared || shared.land !== land || lost) {
    shared?.renderer.dispose();
    const canvas = document.createElement("canvas");
    const renderer = new FieldRenderer(
      canvas,
      buildLandGrid(land.outlines, DRAWN_SPACING),
      () => {},
    );
    if (!renderer.ready) {
      renderer.dispose();
      shared = null;
      throw new Error("no WebGL 2");
    }
    shared = { land, canvas, renderer };
  }
  return shared;
}
