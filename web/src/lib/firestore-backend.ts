import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from "firebase/auth";
import {
  arrayUnion,
  doc,
  type Firestore,
  getDoc,
  runTransaction,
} from "firebase/firestore";
import type { Account, Backend, StoredAnswer } from "./backend";
import { answersInRecords, encodeRecord, utcDay, voterKey } from "./backend";
import { auth, db, errorCode } from "./firebase";

/**
 * Firebase: Google sign-in, and answers kept apart from who gave them.
 *
 * - `meta/answers`: `{ records }`, every answer as an `encodeRecord` string
 *   (its number, number of colors, painting and UTC day, nothing about who
 *   gave it), in the order they came in. One document, so the results cost
 *   one read. Voters and admins may read it.
 * - `meta/count`: `{ count }`, the number of answers; anyone signed in may
 *   read it, to number the next one.
 * - `meta/voted`: `{ voters }`, a map whose keys are every voter's
 *   `voterKey`. No client may read it, admins included.
 *
 * A vote is one transaction writing all three, and the rules accept it only
 * if the count goes up by exactly one, the records gain exactly that answer
 * and only the caller's key is added, so each account answers once.
 * Afterwards nothing ties a key to an answer; only someone watching writes
 * land one by one could pair them. Signed-in people learn whether they've
 * voted by asking for `voters/{their key}`, which the rules allow only to
 * those whose key is in `meta/voted`.
 *
 * The answers given before sharing existed are also each tied to their
 * account in `own/{uid}`, `{ record }`, readable only by that account and
 * written only by `scripts/restore-own-answers.ts`.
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
    async status(account: Account) {
      const user = auth().currentUser;
      const [voted, token] = await Promise.all([
        hasVoted(db(), account.googleId),
        user?.uid === account.uid ? user.getIdTokenResult() : null,
      ]);
      return { voted, admin: token?.claims.admin === true };
    },
    async submit(account: Account, colorCount: number, assignment: string) {
      await submitVote(db(), account.googleId, colorCount, assignment);
    },
    async answers() {
      const snapshot = await getDoc(doc(db(), "meta", "answers"));
      return answersInRecords(snapshot.data()?.records ?? []);
    },
    async ownAnswer(account: Account) {
      const snapshot = await getDoc(doc(db(), "own", account.uid));
      const [answer] = answersInRecords([snapshot.data()?.record]);
      return answer ?? null;
    },
  };
}

/** How many times a vote is tried while others' votes keep taking its number. */
const VOTE_ATTEMPTS = 12;

/**
 * Save the Google account `googleId`'s one answer as the next one in order, with its voter key, in
 * one transaction; resolves to the answer's id.
 *
 * When someone else's vote takes the number first, the rules turn this one
 * down as permission denied rather than as a conflict Firestore would retry,
 * so it is tried again here, after a short random wait, as long as the
 * account still hasn't voted.
 */
export async function submitVote(
  database: Firestore,
  googleId: string,
  colorCount: number,
  assignment: string,
): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await voteOnce(database, googleId, colorCount, assignment);
    } catch (error) {
      if (
        errorCode(error) !== "permission-denied" ||
        attempt >= VOTE_ATTEMPTS ||
        (await hasVoted(database, googleId))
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
  googleId: string,
  colorCount: number,
  assignment: string,
): Promise<string> {
  const key = await voterKey(googleId);
  const countRef = doc(database, "meta", "count");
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
      doc(database, "meta", "answers"),
      { records: arrayUnion(encodeRecord(answer)) },
      { merge: true },
    );
    transaction.set(
      doc(database, "meta", "voted"),
      { voters: { [key]: true } },
      { merge: true },
    );
    return answer.id;
  });
}

/**
 * Whether an account has voted: the rules let it read `voters/{its key}`
 * (which never exists) only if its key is in `meta/voted`.
 */
async function hasVoted(
  database: Firestore,
  googleId: string,
): Promise<boolean> {
  try {
    await getDoc(doc(database, "voters", await voterKey(googleId)));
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
