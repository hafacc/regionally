import { MAX_COLORS } from "./maps";

/** A colored point put down on the map, in map units (Albers USA, 975 x 610). */
export interface MapPoint {
  /** Distance from the map's left edge. */
  x: number;
  /** Distance from the map's top edge. */
  y: number;
  /** Its color, from 0. */
  color: number;
}

/** A piece of land whose colors blend only among its own points. */
export type PartId = "mainland" | "alaska" | "hawaii";

/** Every part, in the order the page names them. */
export const PART_IDS: readonly PartId[] = ["mainland", "alaska", "hawaii"];

/** What the page calls each part. */
export const PART_NAMES: Readonly<Record<PartId, string>> = {
  mainland: "the lower 48",
  alaska: "Alaska",
  hawaii: "Hawaii",
};

/** The most points one map may have. */
export const MAX_POINTS = 60;

/**
 * The boxes `geoAlbersUsa` (scale 1300, centered at 487.5, 305, as `us-atlas`
 * drew its maps) clips the Alaska and Hawaii insets to: left, top, right,
 * bottom. No land of the lower 48 falls in either.
 */
export const INSET_BOXES = {
  alaska: [-65, 461, 209.3, 609.2],
  hawaii: [209.3, 520.8, 338, 609.2],
} as const;

/** The part a map location belongs to: Alaska's or Hawaii's inset, or the lower 48. */
export function partAt(x: number, y: number): PartId {
  const [, alaskaTop, alaskaRight] = INSET_BOXES.alaska;
  const [hawaiiLeft, hawaiiTop, hawaiiRight] = INSET_BOXES.hawaii;
  if (x < alaskaRight && y > alaskaTop) {
    return "alaska";
  } else if (x >= hawaiiLeft && x < hawaiiRight && y > hawaiiTop) {
    return "hawaii";
  } else {
    return "mainland";
  }
}

/** The parts with no point in them. */
export function emptyParts(points: readonly MapPoint[]): PartId[] {
  const filled = new Set(points.map((point) => partAt(point.x, point.y)));
  return PART_IDS.filter((part) => !filled.has(part));
}

// Stored x is shifted right so Alaska's western tip, left of the map's edge,
// stays positive.
const X_SHIFT = 100;
// Stored coordinates are in quarter map units, about a kilometer.
const STEPS_PER_UNIT = 4;
const COLOR_LETTERS = "abcdefg";

/**
 * Points as stored: 9 characters each, in the order given: the color as a
 * letter (`a` for 0), then x and y as four digits each, in quarter map units,
 * x shifted right by 100.
 */
export function encodePoints(points: readonly MapPoint[]): string {
  const digits = (value: number) =>
    String(
      Math.min(9999, Math.max(0, Math.round(value * STEPS_PER_UNIT))),
    ).padStart(4, "0");
  return points
    .map(
      (point) =>
        `${COLOR_LETTERS[point.color]}${digits(point.x + X_SHIFT)}${digits(point.y)}`,
    )
    .join("");
}

/** The points in an `encodePoints` string, or null if it doesn't parse. */
export function decodePoints(encoded: string): MapPoint[] | null {
  if (!/^([a-g]\d{8})*$/.test(encoded)) {
    return null;
  } else {
    const points: MapPoint[] = [];
    for (let start = 0; start < encoded.length; start += 9) {
      points.push({
        color: COLOR_LETTERS.indexOf(encoded[start]),
        x:
          Number(encoded.slice(start + 1, start + 5)) / STEPS_PER_UNIT -
          X_SHIFT,
        y: Number(encoded.slice(start + 5, start + 9)) / STEPS_PER_UNIT,
      });
    }
    return points;
  }
}

/** Whether a decoded map fits the rules for `colorCount` colors, apart from being on land. */
export function pointsFit(
  points: readonly MapPoint[],
  colorCount: number,
): boolean {
  return (
    points.length <= MAX_POINTS &&
    colorCount <= MAX_COLORS &&
    points.every((point) => point.color >= 0 && point.color < colorCount)
  );
}
