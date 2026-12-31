import type { Locator } from "@playwright/test";

/** A place in Colorado, in map units. */
export const COLORADO = [330, 290] as const;

/** A place in the Gulf of Mexico, off every state. */
export const GULF = [560, 580] as const;

/** Where a place on the map, in map units, is on the screen within a picture. */
export async function placeOn(
  picture: Locator,
  mapX: number,
  mapY: number,
): Promise<[number, number]> {
  await picture.scrollIntoViewIfNeeded();
  const box = await picture.boundingBox();
  if (!box) throw new Error("no picture");
  return [
    box.x + ((mapX + 63) / 1025) * box.width,
    box.y + ((mapY - 7) / 605) * box.height,
  ];
}
