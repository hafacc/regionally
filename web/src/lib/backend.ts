/** Someone signed in. */
export interface Account {
  /** Firebase Auth uid. */
  uid: string;
  /** Name to greet them by. */
  name: string;
}

/** Where an account stands. */
export interface AccountStatus {
  /** Whether they have submitted their one answer. */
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
  /** One digit per state, in `STATES_MAP.pieceIds` order. */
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
  /** Whether an account has voted and whether it is an admin. */
  status(account: Account): Promise<AccountStatus>;
  /** Save an account's one, final answer. */
  submit(
    account: Account,
    colorCount: number,
    assignment: string,
  ): Promise<void>;
  /** Every answer; only people who have voted, and admins, may read them. */
  answers(): Promise<StoredAnswer[]>;
}

/**
 * Appended to a uid before hashing it into the uid's voter key. The rules
 * hash the same text; changing it forgets who has voted.
 */
export const VOTER_KEY_SUFFIX = ":regionally-voter";

/**
 * The key marking an account as voted in `meta/voted`: SHA-256 of its uid
 * and `VOTER_KEY_SUFFIX`, in upper-case hex, as the rules' `toHexString`
 * writes it. Anyone holding a list of uids can recompute these, but they
 * show only who voted, never which answer is whose.
 */
export async function voterKey(uid: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(uid + VOTER_KEY_SUFFIX),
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
 * One answer as kept in `meta/answers`: `n:N:assignment:YYYYMMDD`. The rules
 * check the same layout. The number keeps two equal answers on the same day
 * apart, since the records are appended with `arrayUnion`.
 */
export function encodeRecord(answer: StoredAnswer): string {
  return [
    answer.id,
    answer.colorCount,
    answer.assignment,
    dayStamp(answer.day),
  ].join(":");
}

/** The answer in a `meta/answers` record, or null if it doesn't parse. */
export function decodeRecord(record: string): StoredAnswer | null {
  const match = /^(\d+):([2-7]):([0-6]+):(\d{4})(\d{2})(\d{2})$/.exec(record);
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
