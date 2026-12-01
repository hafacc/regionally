/**
 * Give an account the `admin: true` custom claim, or take it away. Admins see
 * every answer and the extra results controls.
 *
 * Signs in with Application Default Credentials, so run
 * `gcloud auth application-default login` once first; no key file is needed.
 * Against the Auth emulator, set `FIREBASE_AUTH_EMULATOR_HOST` instead.
 *
 *     bun run set-admin you@example.com --project your-project-id
 *     bun run set-admin <uid> --remove --project your-project-id
 *
 * The project defaults to the one in `.firebaserc`. The account must sign out
 * and back in (or wait up to an hour for its token to refresh) to pick up the
 * change.
 */

import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { applicationDefault, initializeApp } from "firebase-admin/app";
import { type Auth, getAuth, type UserRecord } from "firebase-admin/auth";

/** Find an account by email or uid. */
export async function findUser(auth: Auth, who: string): Promise<UserRecord> {
  if (who.includes("@")) {
    return auth.getUserByEmail(who);
  } else {
    return auth.getUser(who);
  }
}

/** Set or clear `admin` on an account, keeping its other claims. */
export async function setAdmin(
  auth: Auth,
  who: string,
  admin: boolean,
): Promise<UserRecord> {
  const user = await findUser(auth, who);
  const { admin: _previous, ...others } = user.customClaims ?? {};
  await auth.setCustomUserClaims(
    user.uid,
    admin ? { ...others, admin: true } : others,
  );
  return auth.getUser(user.uid);
}

function defaultProject(): string | undefined {
  try {
    const rc = JSON.parse(
      readFileSync(new URL("../../.firebaserc", import.meta.url), "utf8"),
    );
    return rc.projects?.default;
  } catch {
    return undefined;
  }
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      remove: { type: "boolean", default: false },
      project: { type: "string" },
    },
  });
  const [who] = positionals;
  const projectId = values.project ?? defaultProject();
  if (!who || positionals.length > 1 || !projectId) {
    console.error(
      "usage: bun run set-admin <email or uid> [--remove] [--project <id>]",
    );
    process.exit(2);
  }
  const app = initializeApp(
    process.env.FIREBASE_AUTH_EMULATOR_HOST
      ? { projectId }
      : { projectId, credential: applicationDefault() },
  );
  const user = await setAdmin(getAuth(app), who, !values.remove);
  console.log(
    `${user.email ?? user.uid} (${user.uid}) is ${
      user.customClaims?.admin === true ? "now" : "no longer"
    } an admin of ${projectId}. Sign out and back in to pick it up.`,
  );
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
