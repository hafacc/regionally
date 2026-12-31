import { paintingFits } from "./backend";
import type { MapInfo } from "./maps";
import { UNPAINTED } from "./palette";
import { decodePoints, encodePoints, type MapPoint, pointsFit } from "./points";
import type { PaintedMap } from "./share";
import type { TestAnswer } from "./state-answers";
import type { VariantId } from "./variants";

/** Where an account's unsubmitted states vote is kept on this device. */
export function voteDraftKey(uid: string): string {
  return `regionally:draft:${uid}:states`;
}

/** Where an admin's unfinished test on a map is kept on this device, apart from their vote. */
export function testDraftKey(uid: string, variantId: VariantId): string {
  return `regionally:test-draft:${uid}:${variantId}`;
}

/** Colors as a draft keeps them: a digit per piece, `-` where unpainted. */
function writeColors(colors: readonly number[]): string {
  return colors
    .map((color) => (color === UNPAINTED ? "-" : String(color)))
    .join("");
}

/** The colors in `writeColors`' text, or null unless they fit the map and are all below `colorCount`. */
function readColors(
  text: string,
  map: MapInfo,
  colorCount: number,
): number[] | null {
  const colors = Array.from(text, (digit) =>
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
}

/**
 * The unsubmitted colors for a map kept under `key` on this device, `UNPAINTED` where none.
 * A draft that doesn't fit the map or uses a color past `colorCount` (one
 * painted with more colors than are offered now) is dropped.
 */
export function readDraft(
  key: string,
  map: MapInfo,
  colorCount: number,
): number[] | null {
  try {
    return readColors(localStorage.getItem(key) ?? "", map, colorCount);
  } catch {
    return null;
  }
}

/** Keep a draft on this device; a failure (private mode, full storage) is ignored. */
export function writeDraft(key: string, colors: readonly number[]): void {
  keep(key, writeColors(colors));
}

function keep(key: string, text: string): void {
  try {
    localStorage.setItem(key, text);
  } catch {
    // A draft is a convenience; painting carries on without one.
  }
}

/** An unfinished test's number of colors, which its admin picks, and what follows it. */
function readCounted(key: string): [number, string] | null {
  try {
    const [, count, rest] =
      /^([2-7])-(.*)$/.exec(localStorage.getItem(key) ?? "") ?? [];
    return count === undefined ? null : [Number(count), rest];
  } catch {
    return null;
  }
}

/** An admin's unfinished test on a map kept on this device, `UNPAINTED` where not painted. */
export function readTestDraft(
  uid: string,
  map: MapInfo,
): { colorCount: number; colors: number[] } | null {
  const kept = readCounted(testDraftKey(uid, map.id));
  if (!kept) return null;
  const [colorCount, text] = kept;
  const colors = readColors(text, map, colorCount);
  return colors && { colorCount, colors };
}

/** Keep an unfinished test on this device; a failure is ignored. */
export function writeTestDraft(
  uid: string,
  map: MapInfo,
  colorCount: number,
  colors: readonly number[],
): void {
  keep(testDraftKey(uid, map.id), `${colorCount}-${writeColors(colors)}`);
}

/** An admin's unfinished test of the points kept on this device. */
export function readPointsTestDraft(
  uid: string,
): { colorCount: number; points: MapPoint[] } | null {
  const kept = readCounted(testDraftKey(uid, "points"));
  if (!kept) return null;
  const [colorCount, text] = kept;
  const points = decodePoints(text);
  return points && pointsFit(points, colorCount)
    ? { colorCount, points }
    : null;
}

/** Keep an unfinished test of the points on this device; a failure is ignored. */
export function writePointsTestDraft(
  uid: string,
  colorCount: number,
  points: readonly MapPoint[],
): void {
  keep(testDraftKey(uid, "points"), `${colorCount}-${encodePoints(points)}`);
}

/** Remove a draft from this device. */
export function deleteDraft(key: string): void {
  try {
    localStorage.removeItem(key);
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

/** How many answers an admin can have a test count as. */
export const TEST_COUNTS: readonly number[] = [1, 2, 5, 10, 20, 50, 100, 500];

function testKey(uid: string, variantId: VariantId): string {
  return `regionally:test:${uid}:${variantId}`;
}

/**
 * Keep an admin's test painting of a map on this device, the only place it
 * ever is. A failure is ignored: the test then lasts until the page closes.
 */
export function writeTest(
  uid: string,
  variantId: VariantId,
  test: TestAnswer,
): void {
  try {
    localStorage.setItem(
      testKey(uid, variantId),
      `${test.colorCount}${test.countsAs ? `x${test.countsAs}` : ""}-${test.assignment}`,
    );
  } catch {
    // The page still holds it.
  }
}

/** An admin's test painting of a map, or null if there is none that fits the map. */
export function readTest(uid: string, variantId: VariantId): TestAnswer | null {
  try {
    const kept = localStorage.getItem(testKey(uid, variantId)) ?? "";
    const [, count, times, assignment] =
      /^([2-7])(?:x(\d+))?-(.+)$/.exec(kept) ?? [];
    if (!assignment || !paintingFits(variantId, assignment)) return null;
    const colorCount = Number(count);
    const countsAs = TEST_COUNTS.find((choice) => choice === Number(times));
    const colors =
      variantId === "points"
        ? (decodePoints(assignment) ?? []).map(({ color }) => color)
        : Array.from(assignment, Number);
    return colors.every((color) => color < colorCount)
      ? { colorCount, assignment, ...(countsAs && { countsAs }) }
      : null;
  } catch {
    return null;
  }
}

/** Remove an admin's test painting of a map, and any unfinished one, from this device. */
export function deleteTest(uid: string, variantId: VariantId): void {
  deleteDraft(testDraftKey(uid, variantId));
  try {
    localStorage.removeItem(testKey(uid, variantId));
  } catch {
    // Nothing kept, nothing to remove.
  }
}
