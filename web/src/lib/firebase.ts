import { type FirebaseApp, getApps, initializeApp } from "firebase/app";
import { type Auth, connectAuthEmulator, getAuth } from "firebase/auth";
import {
  connectFirestoreEmulator,
  type Firestore,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from "firebase/firestore";

/**
 * The `regionally-hafa` project's web app config, from the Firebase console's
 * Project settings, Your apps. Public by design: security lives in the rules.
 * Blanking `appId` makes every build keep everything in the browser.
 */
export const firebaseConfig = {
  apiKey: "AIzaSyCjJJEJVqxh5JrIB31gg3VtCV9vnK6cTJ4",
  authDomain: "regionally-hafa.firebaseapp.com",
  projectId: "regionally-hafa",
  storageBucket: "regionally-hafa.firebasestorage.app",
  messagingSenderId: "879331995143",
  appId: "1:879331995143:web:3a8f244acc0864fd4084a2",
};

/** The emulators' project; any `demo-` id runs without a real project. */
export const EMULATOR_PROJECT = "demo-regionally";

const emulatorConfig = {
  apiKey: "demo-api-key",
  authDomain: `${EMULATOR_PROJECT}.firebaseapp.com`,
  projectId: EMULATOR_PROJECT,
  appId: "demo-app",
};

/**
 * Whether this build talks to the local emulators. Only ever in dev: Vite
 * folds `import.meta.env.DEV` to `false` in a build, so the emulator branches
 * vanish from production.
 */
export function usingEmulators(): boolean {
  return import.meta.env.DEV && import.meta.env.VITE_EMULATORS === "1";
}

/** Whether there is a backend to talk to: the emulators, or a pasted config. */
export function configured(): boolean {
  return usingEmulators() || firebaseConfig.appId !== "";
}

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;
let cachedDb: Firestore | null = null;

function app(): FirebaseApp {
  if (!configured()) {
    throw new Error("regionally has no Firebase config yet");
  }
  cachedApp ??=
    getApps()[0] ??
    initializeApp(usingEmulators() ? emulatorConfig : firebaseConfig);
  return cachedApp;
}

/** The Auth instance, on the emulator when emulated. */
export function auth(): Auth {
  if (cachedAuth) return cachedAuth;
  cachedAuth = getAuth(app());
  if (import.meta.env.DEV && import.meta.env.VITE_EMULATORS === "1") {
    connectAuthEmulator(cachedAuth, "http://127.0.0.1:9099", {
      disableWarnings: true,
    });
  }
  return cachedAuth;
}

/** The Firestore instance, on the emulator when emulated. */
export function db(): Firestore {
  if (cachedDb) return cachedDb;
  try {
    // On disk, so a variant's full shards, which never change, are read from
    // the server once per device; everything else is still read from the
    // server first.
    cachedDb = initializeFirestore(app(), {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
      }),
    });
  } catch (error) {
    // Already initialized, e.g. HMR reusing the app instance.
    console.warn("firestore: reusing existing instance", error);
    cachedDb = getFirestore(app());
  }
  if (import.meta.env.DEV && import.meta.env.VITE_EMULATORS === "1") {
    connectFirestoreEmulator(cachedDb, "127.0.0.1", 8080);
  }
  return cachedDb;
}

/** The `code` every Firebase error carries, or an empty string. */
export function errorCode(error: unknown): string {
  return typeof error === "object" && error !== null && "code" in error
    ? String((error as { code: unknown }).code)
    : "";
}

/** Where the functions run, as `setGlobalOptions` in `functions/src/index.ts` says. */
const FUNCTIONS_REGION = "us-central1";

/**
 * Call one of the project's callable functions. The Functions SDK loads on
 * the first call, since only admins ever make one.
 */
export async function callFunction<Result>(
  name: string,
  data: unknown,
  timeoutMillis: number,
): Promise<Result> {
  const { getFunctions, httpsCallable } = await import("firebase/functions");
  const functions = getFunctions(app(), FUNCTIONS_REGION);
  const call = httpsCallable<unknown, Result>(functions, name, {
    timeout: timeoutMillis,
  });
  return (await call(data)).data;
}
