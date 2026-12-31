import type { MapInfo } from "./maps";
import { UNPAINTED } from "./palette";
import type { PaintedMap } from "./share";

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

function answerKey(uid: string, map: MapInfo): string {
  return `regionally:answer:${uid}:${map.id}`;
}

/**
 * Keep an account's submitted map on this device, the only place it is ever
 * tied to the account, so the results can set it beside the
 * consensus. A failure is ignored.
 */
export function writeOwnAnswer(
  uid: string,
  map: MapInfo,
  painted: PaintedMap,
): void {
  try {
    localStorage.setItem(
      answerKey(uid, map),
      `${painted.groupCount}-${painted.labels.join("")}`,
    );
  } catch {
    // Without it the results show only the consensus.
  }
}

/** The account's submitted map, if it was submitted on this device. */
export function readOwnAnswer(uid: string, map: MapInfo): PaintedMap | null {
  try {
    const kept = localStorage.getItem(answerKey(uid, map)) ?? "";
    const [, count, digits = ""] = /^([2-7])-(\d+)$/.exec(kept) ?? [];
    const groupCount = Number(count);
    const labels = Int8Array.from(digits, Number);
    return labels.length === map.pieceIds.length &&
      labels.every((label) => label < groupCount)
      ? { groupCount, labels }
      : null;
  } catch {
    return null;
  }
}
