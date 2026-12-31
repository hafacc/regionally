import type { MapReport, StoredConsensus } from "./consensus";
import { COUNTIES_MAP, MAX_COLORS, MIN_COLORS, STATES_MAP } from "./maps";
import { decodePoints } from "./points";
import type { Variant, VariantId } from "./variants";

/** Someone signed in. */
export interface Account {
  /** Firebase Auth uid. */
  uid: string;
  /**
   * Google's own id for the account, which outlives the Firebase account:
   * deleting that and signing in again gives a new uid but the same one.
   * Fixes the account's number of colors and marks its vote.
   */
  googleId: string;
  /** Name to greet them by. */
  name: string;
}

/** Where an account stands in one variant. */
export interface AccountStatus {
  /** Whether they have submitted their one answer to it. */
  voted: boolean;
  /** Whether their account carries the `admin` custom claim. */
  admin: boolean;
}

/** One answer as stored, with nothing about who gave it and only its day. */
export interface StoredAnswer {
  /** Its place in the order answers came in, from 1: `"1"`, `"2"`, …. */
  id: string;
  /** How many colors they were dealt. */
  colorCount: number;
  /**
   * The painting: one color digit per piece in the map's `pieceIds` order,
   * or for the points, `encodePoints`' string.
   */
  assignment: string;
  /** The UTC day it was submitted, as that midnight in milliseconds. */
  day: number;
}

/** Sign-in and storage: Firebase, or this browser alone for local work. */
export interface Backend {
  /** Whether answers go to Firebase (false: this browser only). */
  readonly shared: boolean;
  /** Call `listener` now and on every sign-in or sign-out; returns a stop. */
  watchAccount(listener: (account: Account | null) => void): () => void;
  /** Sign in with Google. */
  signIn(): Promise<void>;
  /** Sign out of this device. */
  signOut(): Promise<void>;
  /** Whether an account has voted in a variant and whether it is an admin. */
  status(account: Account, variant: Variant): Promise<AccountStatus>;
  /**
   * Save an account's one, final answer to a variant; refused, for admins
   * too, while the variant is admin only.
   */
  submit(
    account: Account,
    variant: Variant,
    colorCount: number,
    assignment: string,
  ): Promise<void>;
  /**
   * Every answer to a variant; only people who have voted in it, and admins,
   * may read them.
   */
  answers(variant: Variant): Promise<StoredAnswer[]>;
  /**
   * The account's own states answer, kept with the account only for the
   * answers given before sharing existed (`own/{uid}`); null for the rest.
   */
  ownAnswer(account: Account): Promise<StoredAnswer | null>;
  /**
   * The consensus the daily run stored for a variant and number of
   * regions, or null when there is none or it can't be read; readable by
   * whoever may read the variant's answers.
   */
  storedConsensus(
    variant: Variant,
    groupCount: number,
  ): Promise<StoredConsensus | null>;
  /**
   * Run the daily consensus run now, for admins only, where there is a
   * server to run it: every map whose answers changed, or every map with
   * `force`. Resolves once it is done, with what it did with each.
   */
  refreshConsensus?(force: boolean): Promise<MapReport[]>;
}

/** Throw if nobody may answer a variant yet, admins included. */
export function requireAnswerable(variant: Variant): void {
  if (variant.adminOnly) {
    throw new Error(`the ${variant.id} map takes no answers yet`);
  }
}

/** How many pieces a stored consensus of a variant paints: none for the points. */
export function storedPieceCount(variant: Variant): number | undefined {
  if (variant.id === "points") {
    return undefined;
  } else {
    return (variant.id === "states" ? STATES_MAP : COUNTIES_MAP).pieceIds
      .length;
  }
}

/**
 * The key marking an account as voted in a variant, such as in `meta/voted`
 * for the states or `variants/counties/meta/voted` for the counties: SHA-256 of its Google id and the variant's `voterSuffix`,
 * in upper-case hex, as the rules' `toHexString` writes it. Anyone holding a
 * list of Google ids can recompute these, but they show only who voted,
 * never which answer is whose, and a key in one variant can't be matched to
 * the same account's key in another.
 */
export async function voterKey(
  googleId: string,
  variant: Variant,
): Promise<string> {
  return sha256Hex(googleId + variant.voterSuffix);
}

/**
 * Appended to a Google id before hashing it into its number of colors, the
 * same in every variant. The rules hash the same text; changing it deals
 * everyone again.
 */
export const COLOR_COUNT_SUFFIX = ":regionally-colors";

/**
 * The number of colors an account is dealt, from `MIN_COLORS` to
 * `MAX_COLORS`: the first four hex digits of SHA-256 of its Google id and
 * `COLOR_COUNT_SUFFIX`, modulo the number of choices. Fixed per Google account and
 * the same in every variant, so nobody can deal again; the rules check it
 * the same way.
 */
export async function colorCountFor(googleId: string): Promise<number> {
  const digest = await sha256Hex(googleId + COLOR_COUNT_SUFFIX);
  const choices = MAX_COLORS - MIN_COLORS + 1;
  return MIN_COLORS + (Number.parseInt(digest.slice(0, 4), 16) % choices);
}

/** SHA-256 of `text`, in upper-case hex as the rules' `toHexString` writes it. */
async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  )
    .join("")
    .toUpperCase();
}

/** A UTC day, given as any time in it, as `YYYYMMDD`. */
export function dayStamp(millis: number): string {
  return new Date(millis).toISOString().slice(0, 10).replaceAll("-", "");
}

/**
 * One answer as kept in `meta/answers` or a variant's shard:
 * `n:N:assignment:YYYYMMDD`. The rules check the same layout. The number
 * keeps two equal answers on the same day apart, since the records are
 * appended with `arrayUnion`.
 */
export function encodeRecord(answer: StoredAnswer): string {
  return [
    answer.id,
    answer.colorCount,
    answer.assignment,
    dayStamp(answer.day),
  ].join(":");
}

/** The answer in a stored record, or null if it doesn't parse. */
export function decodeRecord(record: string): StoredAnswer | null {
  const match = /^(\d+):([2-7]):([0-9a-g]+):(\d{4})(\d{2})(\d{2})$/.exec(
    record,
  );
  if (!match) {
    return null;
  } else {
    const [, id, colors, assignment, year, month, day] = match;
    return {
      id,
      colorCount: Number(colors),
      assignment,
      day: Date.UTC(Number(year), Number(month) - 1, Number(day)),
    };
  }
}

/** Midnight UTC of the day `millis` falls on. */
export function utcDay(millis: number): number {
  const date = new Date(millis);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

/** Whether a stored painting is one the variant's painter could have made. */
export function paintingFits(
  variantId: VariantId,
  assignment: string,
): boolean {
  if (variantId === "points") {
    return decodePoints(assignment) !== null;
  } else {
    const map = variantId === "states" ? STATES_MAP : COUNTIES_MAP;
    return (
      /^[0-6]+$/.test(assignment) && assignment.length === map.pieceIds.length
    );
  }
}

/** The answers among a records document's `records` that parse and fit the variant. */
export function answersInRecords(
  variantId: VariantId,
  records: readonly unknown[],
): StoredAnswer[] {
  return records.flatMap((record) => {
    const answer = typeof record === "string" ? decodeRecord(record) : null;
    return answer && paintingFits(variantId, answer.assignment) ? [answer] : [];
  });
}
