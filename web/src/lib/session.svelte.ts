import type { Account, Backend } from "./backend";
import { configured, usingEmulators } from "./firebase";
import { firestoreBackend } from "./firestore-backend";
import { localBackend } from "./local-backend";
import { STATES_VARIANT } from "./variants";

/**
 * Whether this build keeps everything in the browser instead of Firebase:
 * when built with `VITE_BACKEND=local` (the end-to-end checks), on the dev
 * server unless it runs on the emulators (so local work never touches the
 * real project), or with no Firebase config.
 */
export function usingLocalBackend(): boolean {
  return (
    import.meta.env.VITE_BACKEND === "local" ||
    (import.meta.env.DEV && !usingEmulators()) ||
    !configured()
  );
}

/** The backend for this build. */
function chooseBackend(): Backend {
  return usingLocalBackend() ? localBackend() : firestoreBackend();
}

/** Who is signed in on this device, and where they stand. */
class Session {
  /** Whether sign-in and the account's vote are known; until then wait. */
  ready = $state(false);
  /** The signed-in account, if any. */
  account = $state.raw<Account | null>(null);
  /** Whether the account has submitted its answer. */
  voted = $state(false);
  /** Whether the account is an admin. */
  admin = $state(false);
  /** Whether an admin has the admin page open in place of their own. */
  adminOpen = $state(false);
  /** Whether an answer was just turned down, since the account already had one. */
  refused = $state(false);
  /** Why it isn't known whether the account has voted, if that couldn't be read. */
  failure = $state("");
}

/** The app's one session. */
export const session = new Session();

/** The backend for this build. */
export const backend: Backend = chooseBackend();

let started = false;

/**
 * Read whether the signed-in account has voted and is an admin, or why that
 * can't be read. `ready` is off until one is known.
 */
export async function readStatus(): Promise<void> {
  const account = session.account;
  session.ready = false;
  session.voted = false;
  session.admin = false;
  session.refused = false;
  session.failure = "";
  let failure = "";
  const status = await (account
    ? backend.status(account, STATES_VARIANT).catch((error) => {
        console.warn("status", error);
        failure = "Couldn't reach the server to check whether you've answered.";
        return null;
      })
    : null);
  if (session.account?.uid !== account?.uid) return;
  session.voted = status?.voted ?? false;
  session.admin = status?.admin ?? false;
  session.failure = failure;
  session.ready = true;
}

/** Start following sign-in. Safe to call more than once. */
export function startSession(): void {
  if (started) return;
  started = true;
  backend.watchAccount((account) => {
    session.account = account;
    readStatus();
  });
}
