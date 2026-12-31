import type { Page } from "@playwright/test";
import type { MapPoint } from "../src/lib/points.ts";
import { paintTest } from "./accounts.ts";

/** Start a test on the points as an admin dealt `colors` colors. */
export async function signInToPoints(
  page: Page,
  colors: number,
): Promise<void> {
  await paintTest(page, colors, "Points");
  await page.getByTestId("point-map").waitFor();
}

/** Points on the map so far. */
export async function pointCount(page: Page): Promise<number> {
  return Number(
    await page.getByTestId("point-map").getAttribute("data-points"),
  );
}

/** The map's view box: left, top, width, height in map units. */
export async function view(page: Page): Promise<number[]> {
  const value = await page.getByTestId("point-map").getAttribute("data-view");
  return (value ?? "").split(" ").map(Number);
}

/** Where a map location is on the page, in CSS pixels. */
export async function onScreen(
  page: Page,
  x: number,
  y: number,
): Promise<[number, number]> {
  const box = await page.getByTestId("point-map").boundingBox();
  if (!box) throw new Error("no map");
  const [left, top, width] = await view(page);
  const scale = box.width / width;
  return [box.x + (x - left) * scale, box.y + (y - top) * scale];
}

/** The center of a drawn point, by its index, on the page. */
export async function pointCenter(
  page: Page,
  index: number,
): Promise<[number, number]> {
  const box = await page.locator(`[data-point="${index}"]`).boundingBox();
  if (!box) throw new Error(`no point ${index}`);
  return [box.x + box.width / 2, box.y + box.height / 2];
}

/** Map locations on land: Kansas, Ohio, Alaska and the Big Island; and one in the Gulf of Mexico. */
export const PLACES = {
  kansas: [480, 280],
  ohio: [720, 230],
  alaska: [100, 520],
  hawaii: [310, 580],
  gulf: [660, 535],
} as const;

/** Points as stored in a draft, as `encodePoints` writes them. */
export function encodePoints(points: readonly MapPoint[]): string {
  const digits = (value: number) =>
    String(Math.round(value * 4)).padStart(4, "0");
  return points
    .map(
      (point) =>
        `${"abcdefg"[point.color]}${digits(point.x + 100)}${digits(point.y)}`,
    )
    .join("");
}
