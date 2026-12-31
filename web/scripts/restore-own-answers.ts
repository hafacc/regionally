/**
 * Tie each states answer given before sharing existed back to its account,
 * in `own/{uid}` as `{ record }`, so its owner's results can show and share
 * it again. Newer answers are kept only on the device they came from.
 *
 * An account is paired with an answer when its voter key is in `meta/voted`,
 * exactly one record in `meta/answers` has the number of colors the account
 * is dealt and the day (UTC) the account was made, and nobody else who voted
 * could have given it: anyone dealt as many colors who had an account by
 * then may have answered later than they signed up. Anything else is printed
 * and left alone.
 *
 * Signs in with Application Default Credentials, as `set-admin.ts` does.
 * Against the emulators, set `FIREBASE_AUTH_EMULATOR_HOST` and
 * `FIRESTORE_EMULATOR_HOST` instead.
 *
 *     bun run restore-own-answers            # print what it would write
 *     bun run restore-own-answers --write    # write it
 *
 * The project defaults to the one in `.firebaserc`; `--project` picks another.
 */

import { parseArgs } from "node:util";
import { applicationDefault, initializeApp } from "firebase-admin/app";
import { type Auth, getAuth, type UserRecord } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import {
  colorCountFor,
  dayStamp,
  decodeRecord,
  voterKey,
} from "../src/lib/backend";
import { STATES_VARIANT } from "../src/lib/variants";
import { defaultProject } from "./default-project";

/** An account as the pairing needs it. */
export interface AccountFacts {
  /** Firebase uid. */
  uid: string;
  /** Google's id for the account. */
  googleId: string;
  /** The UTC day the account was made, as `YYYYMMDD`. */
  createdDay: string;
}

/** What became of one account that voted. */
export type Pairing =
  | { uid: string; record: string; id: string }
  | { uid: string; problem: string };

/** The facts of an Auth user signed in with Google, or null for any other. */
export function accountFacts(user: UserRecord): AccountFacts | null {
  const googleId = user.providerData.find(
    (provider) => provider.providerId === "google.com",
  )?.uid;
  return googleId
    ? {
        uid: user.uid,
        googleId,
        createdDay: dayStamp(Date.parse(user.metadata.creationTime)),
      }
    : null;
}

/**
 * Pair each account whose voter key is in `voters` with the one record
 * that has its dealt number of colors and its sign-up day; one that matches
 * none or several, or whose record could be another voter's, gets a problem
 * instead. A record could be any voter's who is dealt its number of colors
 * and signed up on its day or before.
 */
export async function pairAccounts(
  accounts: readonly AccountFacts[],
  records: readonly string[],
  voters: ReadonlySet<string>,
): Promise<Pairing[]> {
  const answers = records.flatMap((record) => {
    const answer = decodeRecord(record);
    return answer ? [{ record, answer }] : [];
  });
  const voted: AccountFacts[] = [];
  for (const account of accounts) {
    if (voters.has(await voterKey(account.googleId, STATES_VARIANT))) {
      voted.push(account);
    }
  }
  const found = await Promise.all(
    voted.map(async (account) => {
      const dealt = await colorCountFor(account.googleId);
      const matches = answers.filter(
        ({ answer }) =>
          answer.colorCount === dealt &&
          dayStamp(answer.day) === account.createdDay,
      );
      return { account, dealt, matches };
    }),
  );
  return found.map(({ account, dealt, matches }): Pairing => {
    const what = `${dealt} colors on ${account.createdDay}`;
    if (matches.length === 0) {
      return { uid: account.uid, problem: `no answer with ${what}` };
    } else if (matches.length > 1) {
      const ids = matches.map(({ answer }) => answer.id).join(", ");
      return {
        uid: account.uid,
        problem: `${matches.length} answers with ${what} (${ids})`,
      };
    } else {
      const [{ record, answer }] = matches;
      const shared = found.some(
        (other) =>
          other.account !== account &&
          other.dealt === dealt &&
          other.account.createdDay <= account.createdDay,
      );
      return shared
        ? {
            uid: account.uid,
            problem: `answer ${answer.id} could be another account's`,
          }
        : { uid: account.uid, record, id: answer.id };
    }
  });
}

/** Every Auth user signed in with Google, a page at a time. */
async function googleAccounts(auth: Auth): Promise<AccountFacts[]> {
  const accounts: AccountFacts[] = [];
  let pageToken: string | undefined;
  do {
    const page = await auth.listUsers(1000, pageToken);
    for (const user of page.users) {
      const facts = accountFacts(user);
      if (facts) accounts.push(facts);
    }
    pageToken = page.pageToken;
  } while (pageToken);
  return accounts;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      write: { type: "boolean", default: false },
      project: { type: "string" },
    },
  });
  const projectId = values.project ?? defaultProject();
  if (!projectId) {
    console.error(
      "usage: bun run restore-own-answers [--write] [--project <id>]",
    );
    process.exit(2);
  }
  // Either emulator alone drops the credentials, so nothing reaches the
  // real project.
  const emulated = Boolean(
    process.env.FIREBASE_AUTH_EMULATOR_HOST ||
      process.env.FIRESTORE_EMULATOR_HOST,
  );
  const app = initializeApp(
    emulated ? { projectId } : { projectId, credential: applicationDefault() },
  );
  const firestore = getFirestore(app);
  const [accounts, answersDoc, votedDoc] = await Promise.all([
    googleAccounts(getAuth(app)),
    firestore.doc("meta/answers").get(),
    firestore.doc("meta/voted").get(),
  ]);
  const records: string[] = answersDoc.get("records") ?? [];
  const voters = new Set(Object.keys(votedDoc.get("voters") ?? {}));
  const pairings = await pairAccounts(accounts, records, voters);

  let paired = 0;
  for (const pairing of pairings) {
    if ("record" in pairing) {
      paired++;
      console.log(`${pairing.uid} → answer ${pairing.id}`);
      if (values.write) {
        await firestore
          .doc(`own/${pairing.uid}`)
          .set({ record: pairing.record });
      }
    } else {
      console.log(`${pairing.uid}: ${pairing.problem}; skipped`);
    }
  }
  console.log(
    values.write
      ? `Wrote ${paired} of ${pairings.length} voters' answers to own/{uid} in ${projectId}.`
      : `Dry run on ${projectId}: would write ${paired} of ${pairings.length} voters' answers. Run with --write to write them.`,
  );
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
