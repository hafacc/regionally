import type { Account, Backend } from "./backend";
import { configured, usingEmulators } from "./firebase";
import { firestoreBackend } from "./firestore-backend";
import { localBackend } from "./local-backend";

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
  /** Whether sign-in and status have been worked out; until then wait. */
  ready = $state(false);
  /** The signed-in account, if any. */
  account = $state.raw<Account | null>(null);
  /** Whether the account has submitted its answer. */
  voted = $state(false);
  /** Whether the account is an admin. */
  admin = $state(false);
  /** Why the status couldn't be read, if it couldn't. */
  failure = $state("");
}

/** The app's one session. */
export const session = new Session();

/** The backend for this build. */
export const backend: Backend = chooseBackend();

let started = false;

/** Re-read whether the signed-in account has voted and is an admin. */
export async function refreshStatus(): Promise<void> {
  const account = session.account;
  if (!account) {
    session.voted = false;
    session.admin = false;
    return;
  }
  try {
    const status = await backend.status(account);
    if (session.account?.uid === account.uid) {
      session.voted = status.voted;
      session.admin = status.admin;
      session.failure = "";
    }
  } catch (error) {
    console.warn("status", error);
    session.failure = "Couldn't reach the server. Reload to try again.";
  }
}

/** Start following sign-in. Safe to call more than once. */
export function startSession(): void {
  if (started) return;
  started = true;
  backend.watchAccount((account) => {
    session.account = account;
    session.ready = false;
    refreshStatus().finally(() => {
      if (session.account?.uid === account?.uid) session.ready = true;
    });
  });
}

/** Where the session belongs: sign-in, painting, or results. */
export function stageHome(): "/" | "/paint/" | "/results/" {
  if (!session.account) {
    return "/";
  } else {
    return session.voted ? "/results/" : "/paint/";
  }
}
