import type { MapInfo } from "./maps";
import { UNPAINTED } from "./palette";

function draftKey(uid: string, map: MapInfo): string {
  return `regionally:draft:${uid}:${map.id}`;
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
