import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from "firebase/auth";
import {
  arrayUnion,
  type DocumentSnapshot,
  doc,
  type Firestore,
  getDoc,
  getDocFromCache,
  runTransaction,
} from "firebase/firestore";
import type { Account, Backend, StoredAnswer } from "./backend";
import {
  answersInRecords,
  encodeRecord,
  requireAnswerable,
  storedPieceCount,
  utcDay,
  voterKey,
} from "./backend";
import {
  consensusPath,
  type MapReport,
  readStoredConsensus,
} from "./consensus";
import { auth, callFunction, db, errorCode, usingEmulators } from "./firebase";
import { STATES_VARIANT, type Variant, type VariantId } from "./variants";

/**
 * How many answers each shard of a variant holds, as `shardSize` in the
 * rules: about 800 KB of records either way, under Firestore's 1 MiB a
 * document. A county record is about 3.2 KB; a points record at most 560 B.
 */
export const SHARD_SIZES: Readonly<
  Record<Exclude<VariantId, "states">, number>
> = { counties: 250, points: 1500 };

/** Where one variant's documents are, as paths. */
interface Store {
  /** `{ count }`, the number of answers. */
  count: string;
  /** `{ voters }`, every voter's key. */
  voted: string;
  /** The never-stored document whose read says whether `key` has voted. */
  voter(key: string): string;
  /** The document holding answer `n`'s record (from 1), in `{ records }`. */
  records(n: number): string;
  /** How many answers one records document holds; the states' only one holds them all. */
  shardSize: number;
}

/**
 * A variant's documents: the states' at the top level, as before there
 * were variants; the others' under `variants/{id}`, with the records over
 * `shards/{0, 1, …}`.
 */
export function storeOf(variant: Variant): Store {
  if (variant.id === "states") {
    return {
      count: "meta/count",
      voted: "meta/voted",
      voter: (key) => `voters/${key}`,
      records: () => "meta/answers",
      shardSize: Number.POSITIVE_INFINITY,
    };
  } else {
    const root = `variants/${variant.id}`;
    const shardSize = SHARD_SIZES[variant.id];
    return {
      count: `${root}/meta/count`,
      voted: `${root}/meta/voted`,
      voter: (key) => `${root}/voters/${key}`,
      records: (n) => `${root}/shards/${Math.floor((n - 1) / shardSize)}`,
      shardSize,
    };
  }
}

/** The answers in a records document that parse and fit the variant. */
function answersIn(
  variant: Variant,
  snapshot: DocumentSnapshot,
): StoredAnswer[] {
  return answersInRecords(variant.id, snapshot.data()?.records ?? []);
}

/**
 * A full shard, from this device's cache when it holds it full, since a
 * full shard never changes; otherwise from the server.
 */
async function fullShard(
  database: Firestore,
  path: string,
  size: number,
): Promise<DocumentSnapshot> {
  try {
    const cached = await getDocFromCache(doc(database, path));
    if ((cached.data()?.records?.length ?? 0) >= size) return cached;
  } catch {
    // Not in the cache.
  }
  return getDoc(doc(database, path));
}

/**
 * Every answer to a variant. The states' are one read. Another variant's
 * are a read of its count, then of each shard: the last from the server,
 * the full ones before it from the cache once read.
 */
export async function readAnswers(
  database: Firestore,
  variant: Variant,
): Promise<StoredAnswer[]> {
  const store = storeOf(variant);
  if (variant.id === "states") {
    return answersIn(variant, await getDoc(doc(database, store.records(1))));
  }
  const countSnapshot = await getDoc(doc(database, store.count));
  const count: number = countSnapshot.data()?.count ?? 0;
  const shardCount = Math.ceil(count / store.shardSize);
  const shards = await Promise.all(
    Array.from({ length: shardCount }, (_, shard) => {
      const path = store.records(shard * store.shardSize + 1);
      return shard < shardCount - 1
        ? fullShard(database, path, store.shardSize)
        : getDoc(doc(database, path));
    }),
  );
  return shards.flatMap((snapshot) => answersIn(variant, snapshot));
}

/**
 * Firebase: Google sign-in, and answers kept apart from who gave them.
 * Each variant (`storeOf`) keeps three documents and a voter check:
 *
 * - records: every answer as an `encodeRecord` string (its number, number
 *   of colors, painting and UTC day, nothing about who gave it), in the
 *   order they came in. The states' in `meta/answers`, one document, so
 *   their results cost one read; the others' over `variants/{id}/shards/{i}`
 *   of `SHARD_SIZES` answers each. Voters in that variant and admins may
 *   read them.
 * - count: `{ count }`, the number of answers; anyone signed in may read
 *   it, to number the next one.
 * - voted: `{ voters }`, a map whose keys are every voter's `voterKey`. No
 *   client may read it, admins included.
 *
 * A vote is one transaction writing all three, and the rules accept it only
 * if the count goes up by exactly one, the records gain exactly that answer
 * and only the caller's key is added, so each account answers once in each
 * variant. Afterwards nothing ties a key to an answer; only someone
 * watching writes land one by one could pair them. Signed-in people learn
 * whether they've voted by asking for the voter check's document under
 * their key, which the rules allow only to those whose key is in voted.
 *
 * The states answers given before sharing existed are also each tied to
 * their account in `own/{uid}`, `{ record }`, readable only by that account
 * and written only by `scripts/restore-own-answers.ts`.
 *
 * Each variant's consensus for k regions, worked out once a day by the
 * `dailyConsensus` function in `functions/`, is in
 * `variants/{id}/consensus/{k}`, the states' too, as `StoredConsensus`:
 * readable by whoever may read the variant's answers, written by no client.
 *
 * Admins carry an `admin: true` custom claim, set with
 * `scripts/set-admin.ts`.
 */
export function firestoreBackend(): Backend {
  return {
    shared: true,
    watchAccount(listener) {
      return onAuthStateChanged(auth(), (user) => {
        listener(
          user
            ? {
                uid: user.uid,
                googleId:
                  user.providerData.find(
                    (provider) => provider.providerId === "google.com",
                  )?.uid ?? "",
                name: user.displayName ?? user.email ?? "",
              }
            : null,
        );
      });
    },
    // Popup only: a redirect would have to come back through the
    // `firebaseapp.com` auth domain, whose storage browsers now block as
    // third-party on regionally.hafa.cc.
    async signIn() {
      await signInWithPopup(auth(), new GoogleAuthProvider());
    },
    signOut() {
      return signOut(auth());
    },
    async status(account: Account, variant: Variant) {
      const user = auth().currentUser;
      const [voted, token] = await Promise.all([
        hasVoted(db(), variant, account.googleId),
        user?.uid === account.uid ? user.getIdTokenResult() : null,
      ]);
      return { voted, admin: token?.claims.admin === true };
    },
    async submit(
      account: Account,
      variant: Variant,
      colorCount: number,
      assignment: string,
    ) {
      requireAnswerable(variant);
      await submitVote(db(), variant, account.googleId, colorCount, assignment);
    },
    answers(variant: Variant) {
      return readAnswers(db(), variant);
    },
    async ownAnswer(account: Account) {
      const snapshot = await getDoc(doc(db(), "own", account.uid));
      const [answer] = answersInRecords(STATES_VARIANT.id, [
        snapshot.data()?.record,
      ]);
      return answer ?? null;
    },
    async storedConsensus(variant: Variant, groupCount: number) {
      try {
        const snapshot = await getDoc(
          doc(db(), consensusPath(variant.id, groupCount)),
        );
        return readStoredConsensus(
          snapshot.data(),
          groupCount,
          storedPieceCount(variant),
        );
      } catch (error) {
        console.warn("stored consensus", error);
        return null;
      }
    },
    // The emulators run no functions.
    refreshConsensus: usingEmulators()
      ? undefined
      : async (force: boolean) => {
          const { reports } = await callFunction<{ reports: MapReport[] }>(
            "refreshConsensusNow",
            { force },
            REFRESH_TIMEOUT,
          );
          return reports;
        },
  };
}

/** How long to wait for the consensus run by hand: its own timeout, an hour. */
const REFRESH_TIMEOUT = 60 * 60 * 1000;

/** How many times a vote is tried while others' votes keep taking its number. */
const VOTE_ATTEMPTS = 12;

/**
 * Save the Google account `googleId`'s one answer to `variant` as the next
 * one in order, with its voter key, in one transaction; resolves to the
 * answer's id.
 *
 * When someone else's vote takes the number first, the rules turn this one
 * down as permission denied rather than as a conflict Firestore would retry,
 * so it is tried again here, after a short random wait, as long as the
 * account still hasn't voted.
 */
export async function submitVote(
  database: Firestore,
  variant: Variant,
  googleId: string,
  colorCount: number,
  assignment: string,
): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await voteOnce(
        database,
        variant,
        googleId,
        colorCount,
        assignment,
      );
    } catch (error) {
      if (
        errorCode(error) !== "permission-denied" ||
        attempt >= VOTE_ATTEMPTS ||
        (await hasVoted(database, variant, googleId))
      ) {
        throw error;
      }
      await new Promise((resolve) =>
        setTimeout(resolve, Math.random() * 100 * attempt),
      );
    }
  }
}

async function voteOnce(
  database: Firestore,
  variant: Variant,
  googleId: string,
  colorCount: number,
  assignment: string,
): Promise<string> {
  const key = await voterKey(googleId, variant);
  const store = storeOf(variant);
  const countRef = doc(database, store.count);
  return runTransaction(database, async (transaction) => {
    const current = await transaction.get(countRef);
    const next = (current.exists() ? current.data().count : 0) + 1;
    const answer: StoredAnswer = {
      id: String(next),
      colorCount,
      assignment,
      day: utcDay(Date.now()),
    };
    transaction.set(countRef, { count: next });
    transaction.set(
      doc(database, store.records(next)),
      { records: arrayUnion(encodeRecord(answer)) },
      { merge: true },
    );
    transaction.set(
      doc(database, store.voted),
      { voters: { [key]: true } },
      { merge: true },
    );
    return answer.id;
  });
}

/**
 * Whether an account has voted in a variant: the rules let it read its
 * voter check (which never exists) only if its key is in the voted map.
 */
async function hasVoted(
  database: Firestore,
  variant: Variant,
  googleId: string,
): Promise<boolean> {
  try {
    await getDoc(
      doc(database, storeOf(variant).voter(await voterKey(googleId, variant))),
    );
    return true;
  } catch (error) {
    if (errorCode(error) === "permission-denied") {
      return false;
    } else {
      throw error;
    }
  }
}

/** A sign-in failure in words, never the SDK's own prose. */
export function signInErrorMessage(error: unknown): string {
  switch (errorCode(error)) {
    case "auth/popup-closed-by-user":
    case "auth/cancelled-popup-request":
      return "Sign-in was closed before it finished. Try again.";
    case "auth/popup-blocked":
      return "Your browser blocked the sign-in window. Allow pop-ups for this site and try again.";
    case "auth/unauthorized-domain":
      return "This site isn't on the project's list of authorized domains yet.";
    case "auth/operation-not-allowed":
      return "Google sign-in isn't turned on for this project yet.";
    case "auth/network-request-failed":
      return "Couldn't reach Google. Check the connection and try again.";
    case "auth/user-disabled":
      return "This account has been disabled.";
    default:
      return "Sign-in didn't work. Try again.";
  }
}

/** A failed submit in words: what went wrong and what to do. */
export function submitErrorMessage(error: unknown): string {
  switch (errorCode(error)) {
    case "permission-denied":
      return "The server turned this answer down. That happens when this device's date is off by more than a day; check it and try again.";
    case "invalid-argument":
      return "The server can't take more answers: its answer store is full.";
    case "unavailable":
    case "deadline-exceeded":
      return "Couldn't reach the server. Check the connection and try again.";
    default:
      return "The answer couldn't be saved. Try again.";
  }
}
