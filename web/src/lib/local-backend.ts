import type { Account, Backend, StoredAnswer } from "./backend";
import { decodeRecord, utcDay } from "./backend";

/** The one pretend account's uid. */
const LOCAL_UID = "local-user";

/** Where this backend keeps things in `localStorage`. */
export const LOCAL_KEYS = {
  /** Present while signed in. */
  account: "regionally:local:account",
  /** Every answer, as `StoredAnswer[]`. */
  answers: "regionally:local:answers",
  /** Uids that have voted (kept apart from the answers, as in Firestore). */
  voters: "regionally:local:voters",
  /** The pretend account's Google id, which fixes its number of colors; set by hand or by a test. */
  googleId: "regionally:local:google-id",
  /** Uids that are admins; set by hand or by a test. */
  admins: "regionally:local:admins",
  /** The pretend account's answer as a record, as `own/{uid}` keeps one; set by hand or by a test. */
  own: "regionally:local:own",
} as const;

function readList<Item>(key: string): Item[] {
  const kept = localStorage.getItem(key) ?? "[]";
  try {
    const value = JSON.parse(kept);
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

/**
 * Everything in this browser, for working on the app without Firebase: a
 * pretend Google sign-in, and answers, votes and admins in `localStorage`.
 * The dev server uses it when no Firebase config is pasted in, and the
 * end-to-end checks build with it.
 */
export function localBackend(): Backend {
  const listeners = new Set<(account: Account | null) => void>();
  const current = (): Account | null => {
    try {
      if (localStorage.getItem(LOCAL_KEYS.account)) {
        return {
          uid: LOCAL_UID,
          googleId: localStorage.getItem(LOCAL_KEYS.googleId) ?? LOCAL_UID,
          name: "Local tester",
        };
      } else {
        return null;
      }
    } catch {
      return null;
    }
  };
  const announce = () => {
    for (const listener of listeners) listener(current());
  };
  return {
    shared: false,
    watchAccount(listener) {
      listeners.add(listener);
      listener(current());
      // Signing in or out in another tab counts here too, as with Firebase.
      const follow = (event: StorageEvent) => {
        if (event.key === LOCAL_KEYS.account) listener(current());
      };
      window.addEventListener("storage", follow);
      return () => {
        listeners.delete(listener);
        window.removeEventListener("storage", follow);
      };
    },
    async signIn() {
      localStorage.setItem(LOCAL_KEYS.account, LOCAL_UID);
      announce();
    },
    async signOut() {
      localStorage.removeItem(LOCAL_KEYS.account);
      announce();
    },
    async status(account) {
      return {
        voted: readList<string>(LOCAL_KEYS.voters).includes(account.uid),
        admin: readList<string>(LOCAL_KEYS.admins).includes(account.uid),
      };
    },
    async submit(account, colorCount, assignment) {
      const voters = readList<string>(LOCAL_KEYS.voters);
      if (voters.includes(account.uid)) {
        throw new Error("this account has already voted");
      }
      const earlier = readList<StoredAnswer>(LOCAL_KEYS.answers);
      const answer: StoredAnswer = {
        id: String(earlier.length + 1),
        colorCount,
        assignment,
        day: utcDay(Date.now()),
      };
      localStorage.setItem(
        LOCAL_KEYS.answers,
        JSON.stringify([...earlier, answer]),
      );
      localStorage.setItem(
        LOCAL_KEYS.voters,
        JSON.stringify([...voters, account.uid]),
      );
    },
    async answers() {
      return readList<StoredAnswer>(LOCAL_KEYS.answers);
    },
    async ownAnswer() {
      return decodeRecord(localStorage.getItem(LOCAL_KEYS.own) ?? "");
    },
  };
}
