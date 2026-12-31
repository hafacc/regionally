import type { Account, Backend, StoredAnswer } from "./backend";
import {
  decodeRecord,
  requireAnswerable,
  storedPieceCount,
  utcDay,
} from "./backend";
import { readStoredConsensus } from "./consensus";
import type { Variant } from "./variants";

/** The one pretend account's uid. */
const LOCAL_UID = "local-user";

/** Where this backend keeps things in `localStorage`. */
export const LOCAL_KEYS = {
  /** Present while signed in. */
  account: "regionally:local:account",
  /** The states' answers, as `StoredAnswer[]`; see `variantKey`. */
  answers: "regionally:local:answers",
  /** Uids that have voted in the states (kept apart from the answers, as in Firestore). */
  voters: "regionally:local:voters",
  /** The pretend account's Google id, which fixes its number of colors; set by hand or by a test. */
  googleId: "regionally:local:google-id",
  /** Uids that are admins; set by hand or by a test. */
  admins: "regionally:local:admins",
  /** The pretend account's states answer as a record, as `own/{uid}` keeps one; set by hand or by a test. */
  own: "regionally:local:own",
} as const;

/**
 * Where a variant's stored consensus for a number of regions is kept, as a
 * `StoredConsensus` in JSON, `computedAt` in milliseconds; set by hand or by
 * a test, since nothing here runs the daily run.
 */
export function consensusKey(variant: Variant, groupCount: number): string {
  return `regionally:local:${variant.id}:consensus:${groupCount}`;
}

/**
 * Where a variant's answers or voters are kept: the states' keys as before
 * there were variants, the others' with the variant's id in them.
 */
export function variantKey(
  key: typeof LOCAL_KEYS.answers | typeof LOCAL_KEYS.voters,
  variant: Variant,
): string {
  return variant.id === "states"
    ? key
    : key.replace("regionally:local:", `regionally:local:${variant.id}:`);
}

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
    async status(account, variant) {
      return {
        voted: readList<string>(
          variantKey(LOCAL_KEYS.voters, variant),
        ).includes(account.uid),
        admin: readList<string>(LOCAL_KEYS.admins).includes(account.uid),
      };
    },
    async submit(account, variant, colorCount, assignment) {
      requireAnswerable(variant);
      const votersKey = variantKey(LOCAL_KEYS.voters, variant);
      const answersKey = variantKey(LOCAL_KEYS.answers, variant);
      const voters = readList<string>(votersKey);
      if (voters.includes(account.uid)) {
        throw new Error("this account has already voted");
      }
      const earlier = readList<StoredAnswer>(answersKey);
      const answer: StoredAnswer = {
        id: String(earlier.length + 1),
        colorCount,
        assignment,
        day: utcDay(Date.now()),
      };
      localStorage.setItem(answersKey, JSON.stringify([...earlier, answer]));
      localStorage.setItem(votersKey, JSON.stringify([...voters, account.uid]));
    },
    async answers(variant) {
      return readList<StoredAnswer>(variantKey(LOCAL_KEYS.answers, variant));
    },
    async ownAnswer() {
      return decodeRecord(localStorage.getItem(LOCAL_KEYS.own) ?? "");
    },
    async storedConsensus(variant, groupCount) {
      try {
        return readStoredConsensus(
          JSON.parse(
            localStorage.getItem(consensusKey(variant, groupCount)) ?? "null",
          ),
          groupCount,
          storedPieceCount(variant),
        );
      } catch {
        return null;
      }
    },
  };
}
