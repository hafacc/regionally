import { MAX_COLORS, type MapInfo, MIN_COLORS, randomColorCount } from "./maps";
import { UNPAINTED } from "./palette";

function dealKey(uid: string, map: MapInfo): string {
  return `regionally:deal:${uid}:${map.id}`;
}

function draftKey(uid: string, map: MapInfo): string {
  return `regionally:draft:${uid}:${map.id}`;
}

/**
 * Whether each person is dealt a random number of colors; when off, everyone
 * gets `DEFAULT_COLOR_COUNT`.
 */
export const DEAL_RANDOM_COLORS = true;

/** The number of colors everyone gets when `DEAL_RANDOM_COLORS` is off. */
export const DEFAULT_COLOR_COUNT = 4;

function firstColorCount(): number {
  return DEAL_RANDOM_COLORS ? randomColorCount() : DEFAULT_COLOR_COUNT;
}

/**
 * The number of colors this person was dealt for a map on this device,
 * dealing one the first time. Kept apart from the draft, so clearing the
 * draft doesn't deal again.
 */
export function dealtColors(uid: string, map: MapInfo): number {
  try {
    const stored = Number(localStorage.getItem(dealKey(uid, map)));
    if (
      Number.isInteger(stored) &&
      stored >= MIN_COLORS &&
      stored <= MAX_COLORS
    ) {
      return stored;
    } else {
      const dealt = firstColorCount();
      localStorage.setItem(dealKey(uid, map), String(dealt));
      return dealt;
    }
  } catch {
    return firstColorCount();
  }
}

/** Forget a map's dealt number of colors, so the next draft gets a new one. */
export function forgetDeal(uid: string, map: MapInfo): void {
  try {
    localStorage.removeItem(dealKey(uid, map));
  } catch {
    // Nothing kept, nothing to forget.
  }
}

/**
 * The unsubmitted colors for a map on this device, `UNPAINTED` where none.
 * A draft that doesn't fit the map or uses a color past `colorCount` (one
 * painted with more colors than are offered now) is dropped.
 */
export function readDraft(
  uid: string,
  map: MapInfo,
  colorCount: number,
): number[] | null {
  try {
    const painted = localStorage.getItem(draftKey(uid, map));
    const colors = Array.from(painted ?? "", (digit) =>
      digit === "-" ? UNPAINTED : Number(digit),
    );
    const fits =
      colors.length === map.pieceIds.length &&
      colors.every(
        (color) =>
          color === UNPAINTED ||
          (Number.isInteger(color) && color >= 0 && color < colorCount),
      );
    return fits ? colors : null;
  } catch {
    return null;
  }
}

/** Keep a draft on this device; a failure (private mode, full storage) is ignored. */
export function writeDraft(
  uid: string,
  map: MapInfo,
  colors: readonly number[],
): void {
  try {
    localStorage.setItem(
      draftKey(uid, map),
      colors
        .map((color) => (color === UNPAINTED ? "-" : String(color)))
        .join(""),
    );
  } catch {
    // A draft is a convenience; painting carries on without one.
  }
}

/** Remove the draft for a map from this device. */
export function deleteDraft(uid: string, map: MapInfo): void {
  try {
    localStorage.removeItem(draftKey(uid, map));
  } catch {
    // Nothing kept, nothing to remove.
  }
}
