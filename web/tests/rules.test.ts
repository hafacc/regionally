import {
  afterAll,
  beforeAll,
  beforeEach,
  describe as bunDescribe,
  expect,
  it,
} from "bun:test";
import { readFileSync } from "node:fs";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  arrayUnion,
  deleteDoc,
  doc,
  type Firestore,
  getDoc,
  setDoc,
  setLogLevel,
  updateDoc,
  writeBatch,
} from "firebase/firestore";
import {
  colorCountFor,
  decodeRecord,
  encodeRecord,
  utcDay,
  voterKey,
} from "../src/lib/backend";
import { submitVote } from "../src/lib/firestore-backend";
import { STATES_MAP } from "../src/lib/maps";

// Run through the Firestore emulator with `bun rules`; without it the whole
// file is skipped, so a plain `bun test` passes.
const emulated = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
const describe = emulated ? bunDescribe : bunDescribe.skip;

let testEnv: RulesTestEnvironment;

/** The test accounts, each with the number of colors its Google id is dealt. */
const ACCOUNTS: Record<string, number> = {
  alice: 2,
  bob: 2,
  carol: 2,
  dan: 2,
  erin: 2,
  person0: 2,
  person1: 2,
  person2: 2,
  late: 2,
  admin: 2,
  seven: 7,
};

/** Each test account's Google id, found in `beforeAll` to deal its number. */
const googleIds = new Map<string, string>();

/** A Google id for `name` that is dealt `count` colors. */
async function googleIdDealt(name: string, count: number): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    const googleId = `${name}-${attempt}`;
    if ((await colorCountFor(googleId)) === count) return googleId;
  }
}

/** The Google id of the test account `name`, or `name` for one not listed. */
function googleId(name: string): string {
  return googleIds.get(name) ?? name;
}

/** The voter key of the test account `name`. */
function keyOf(name: string): Promise<string> {
  return voterKey(googleId(name));
}

/** `submitVote` as the test account `name`. */
function vote(
  database: Firestore,
  name: string,
  colorCount: number,
  assignment: string,
): Promise<string> {
  return submitVote(database, googleId(name), colorCount, assignment);
}

/**
 * A client signed in with Google as the test account `name`, an admin if
 * `admin`. Its Firebase uid is `name` unless `firebaseUid` gives another.
 */
function google(name: string, admin = false, firebaseUid = name): Firestore {
  return testEnv
    .authenticatedContext(firebaseUid, {
      firebase: {
        sign_in_provider: "google.com",
        identities: { "google.com": [googleId(name)] },
      },
      ...(admin ? { admin: true } : {}),
    } as never)
    .firestore() as unknown as Firestore;
}

/** A client signed in some other way, e.g. anonymously. */
function otherProvider(uid: string): Firestore {
  return testEnv
    .authenticatedContext(uid, {
      firebase: { sign_in_provider: "anonymous" },
    } as never)
    .firestore() as unknown as Firestore;
}

function signedOut(): Firestore {
  return testEnv.unauthenticatedContext().firestore() as unknown as Firestore;
}

const ASSIGNMENT = STATES_MAP.pieceIds.map((_, index) => index % 2).join("");
// Every one of seven colors, as an answer must use.
const SEVEN_COLORS = STATES_MAP.pieceIds.map((_, index) => index % 7).join("");
const DAY_MILLIS = 864e5;

/** Answer `n`'s record, as the client writes it, with `overrides`. */
function record(
  n: number,
  overrides: { colorCount?: number; assignment?: string; day?: number } = {},
) {
  return encodeRecord({
    id: String(n),
    colorCount: overrides.colorCount ?? 2,
    assignment: overrides.assignment ?? ASSIGNMENT,
    day: overrides.day ?? utcDay(Date.now()),
  });
}

/**
 * A hand-made vote batch: `records` appended (default answer n's), the
 * count set to `count` (default n) and `keys` added to the voters (default
 * the uid's).
 */
async function voteBatch(
  database: Firestore,
  uid: string,
  n: number,
  options: { records?: string[]; count?: number; keys?: string[] } = {},
) {
  const batch = writeBatch(database);
  batch.set(
    doc(database, "meta", "answers"),
    { records: arrayUnion(...(options.records ?? [record(n)])) },
    { merge: true },
  );
  batch.set(doc(database, "meta", "count"), { count: options.count ?? n });
  const keys = options.keys ?? [await keyOf(uid)];
  batch.set(
    doc(database, "meta", "voted"),
    { voters: Object.fromEntries(keys.map((key) => [key, true])) },
    { merge: true },
  );
  return batch.commit();
}

async function votedCheck(database: Firestore, uid: string) {
  return getDoc(doc(database, "voters", await keyOf(uid)));
}

/** Every stored record, past the rules. */
async function storedRecords(): Promise<string[]> {
  let records: string[] = [];
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const snapshot = await getDoc(
      doc(context.firestore() as unknown as Firestore, "meta", "answers"),
    );
    records = snapshot.data()?.records ?? [];
  });
  return records;
}

describe("firestore rules", () => {
  // The emulator is slow to answer at first.
  beforeAll(async () => {
    setLogLevel("silent");
    for (const [uid, count] of Object.entries(ACCOUNTS)) {
      googleIds.set(uid, await googleIdDealt(uid, count));
    }
    testEnv = await initializeTestEnvironment({
      projectId: "demo-regionally-rules",
      firestore: {
        rules: readFileSync(
          new URL("../../firebase/firestore.rules", import.meta.url),
          "utf8",
        ),
      },
    });
  }, 30_000);

  afterAll(async () => {
    await testEnv?.cleanup();
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
  }, 30_000);

  it("hashes the voter key the way the client does", {
    timeout: 30_000,
  }, async () => {
    // The rules accept only the caller's own key, so a vote going through
    // proves `hashing.sha256(...).toHexString()` matches `voterKey`.
    await assertSucceeds(voteBatch(google("alice"), "alice", 1));
    await assertFails(voteBatch(google("bob"), "bob", 2, { keys: ["BOB"] }));
  });

  it("numbers answers in order when people submit at once", async () => {
    const uids = ["alice", "bob", "carol", "dan", "erin"];
    const ids = await Promise.all(
      uids.map((uid) => vote(google(uid), uid, 2, ASSIGNMENT)),
    );
    expect(ids.sort()).toEqual(["1", "2", "3", "4", "5"]);
    const records = await storedRecords();
    expect(records.map((entry) => decodeRecord(entry)?.id)).toEqual(ids);
  });

  it("lets an account vote once", async () => {
    const alice = google("alice");
    await assertSucceeds(vote(alice, "alice", 2, ASSIGNMENT));
    await assertFails(vote(alice, "alice", 2, ASSIGNMENT));
    await assertFails(voteBatch(alice, "alice", 2));
    await assertFails(
      updateDoc(doc(alice, "meta", "answers"), { records: [] }),
    );
    await assertFails(deleteDoc(doc(alice, "meta", "answers")));
    expect(await storedRecords()).toHaveLength(1);
  });

  it("lets a Google account vote once, even with a new Firebase account", async () => {
    await assertSucceeds(vote(google("alice"), "alice", 2, ASSIGNMENT));
    const again = google("alice", false, "alice-new-firebase-account");
    await assertFails(vote(again, "alice", 2, ASSIGNMENT));
    await assertFails(voteBatch(again, "alice", 2));
    expect(await storedRecords()).toHaveLength(1);
  });

  it("refuses two answers in one batch", async () => {
    const alice = google("alice");
    await assertFails(
      voteBatch(alice, "alice", 1, { records: [record(1), record(2)] }),
    );
    await assertFails(
      voteBatch(alice, "alice", 2, { records: [record(1), record(2)] }),
    );
    await assertFails(
      voteBatch(alice, "alice", 2, {
        records: [record(1), record(2)],
        keys: [await keyOf("alice"), await keyOf("ghost")],
      }),
    );
  });

  it("refuses an append that doesn't match the count", async () => {
    await assertSucceeds(vote(google("bob"), "bob", 2, ASSIGNMENT));
    const alice = google("alice");
    await assertFails(voteBatch(alice, "alice", 2, { records: [record(3)] }));
    await assertFails(voteBatch(alice, "alice", 2, { records: [record(1)] }));
    await assertFails(voteBatch(alice, "alice", 2, { records: [] }));
    await assertFails(voteBatch(alice, "alice", 3, { records: [record(3)] }));
    // Rewriting what's there, keeping the length, is refused too.
    const rewritten = writeBatch(alice);
    rewritten.set(doc(alice, "meta", "answers"), {
      records: [record(1, { colorCount: 3 }), record(2)],
    });
    rewritten.set(doc(alice, "meta", "count"), { count: 2 });
    rewritten.set(
      doc(alice, "meta", "voted"),
      { voters: { [await keyOf("alice")]: true } },
      { merge: true },
    );
    await assertFails(rewritten.commit());
    await assertSucceeds(voteBatch(alice, "alice", 2));
  });

  it("refuses any part of a vote on its own", async () => {
    const alice = google("alice");
    await assertFails(
      setDoc(doc(alice, "meta", "answers"), { records: [record(1)] }),
    );
    await assertFails(setDoc(doc(alice, "meta", "count"), { count: 1 }));
    await assertFails(
      setDoc(doc(alice, "meta", "voted"), {
        voters: { [await keyOf("alice")]: true },
      }),
    );
  });

  it("refuses accounts that didn't sign in with Google", async () => {
    await assertFails(voteBatch(otherProvider("anon"), "anon", 1));
    await assertFails(voteBatch(signedOut(), "nobody", 1));
  });

  it("takes yesterday, today or tomorrow, and no other day", async () => {
    const today = utcDay(Date.now());
    for (const [index, offset] of [-1, 0, 1].entries()) {
      const uid = `person${index}`;
      await assertSucceeds(
        voteBatch(google(uid), uid, index + 1, {
          records: [record(index + 1, { day: today + offset * DAY_MILLIS })],
        }),
      );
    }
    for (const offset of [-2, 2, 30]) {
      await assertFails(
        voteBatch(google("late"), "late", 4, {
          records: [record(4, { day: today + offset * DAY_MILLIS })],
        }),
      );
    }
  });

  it("stores nothing about who answered", async () => {
    const key = await keyOf("alice");
    const alice = google("alice");
    for (const bad of [
      `${record(1)}:alice`,
      `${record(1)}:${key}`,
      record(1).replace(/:\d{8}$/, ":202611301200"),
    ]) {
      await assertFails(voteBatch(alice, "alice", 1, { records: [bad] }));
    }
    await assertSucceeds(vote(alice, "alice", 2, ASSIGNMENT));
    const text = JSON.stringify(await storedRecords());
    expect(text).not.toContain("alice");
    expect(text).not.toContain(key);
  });

  it("checks the answer's shape", async () => {
    const alice = google("alice");
    for (const overrides of [
      { colorCount: 1, assignment: "0".repeat(50) },
      { colorCount: 8, assignment: "0".repeat(50) },
      { assignment: "01".repeat(24) },
      { assignment: `${"0".repeat(49)}2` },
      { assignment: "x".repeat(50) },
      { assignment: "0".repeat(50) },
      { assignment: "1".repeat(50) },
    ]) {
      await assertFails(
        voteBatch(alice, "alice", 1, { records: [record(1, overrides)] }),
      );
    }
    // Six of seven colors isn't enough.
    await assertFails(
      voteBatch(google("seven"), "seven", 1, {
        records: [
          record(1, {
            colorCount: 7,
            assignment: SEVEN_COLORS.replaceAll("6", "5"),
          }),
        ],
      }),
    );
    await assertSucceeds(
      voteBatch(google("seven"), "seven", 1, {
        records: [record(1, { colorCount: 7, assignment: SEVEN_COLORS })],
      }),
    );
  });

  it("takes only the number of colors the Google id was dealt", async () => {
    const alice = google("alice");
    for (const colorCount of [3, 7]) {
      await assertFails(
        voteBatch(alice, "alice", 1, { records: [record(1, { colorCount })] }),
      );
    }
    await assertFails(voteBatch(google("seven"), "seven", 1));
    await assertSucceeds(vote(alice, "alice", 2, ASSIGNMENT));
  });

  it("tells each person only whether they voted", async () => {
    await assertSucceeds(vote(google("bob"), "bob", 2, ASSIGNMENT));
    const alice = google("alice");
    await assertFails(votedCheck(alice, "alice"));
    await assertFails(votedCheck(alice, "bob"));
    await assertSucceeds(vote(alice, "alice", 2, ASSIGNMENT));
    await assertSucceeds(votedCheck(alice, "alice"));
    await assertFails(votedCheck(alice, "bob"));
  });

  it("shows answers only after voting", async () => {
    await assertSucceeds(vote(google("bob"), "bob", 2, ASSIGNMENT));
    const alice = google("alice");
    await assertFails(getDoc(doc(alice, "meta", "answers")));
    await assertFails(getDoc(doc(signedOut(), "meta", "answers")));
    await assertSucceeds(vote(alice, "alice", 2, ASSIGNMENT));
    const all = await assertSucceeds(getDoc(doc(alice, "meta", "answers")));
    expect(all.data()?.records).toHaveLength(2);
  });

  it("lets no client read the voter list, admins included", async () => {
    const alice = google("alice");
    await assertSucceeds(vote(alice, "alice", 2, ASSIGNMENT));
    await assertFails(getDoc(doc(alice, "meta", "voted")));
    await assertFails(getDoc(doc(signedOut(), "meta", "voted")));
    await assertFails(getDoc(doc(google("admin", true), "meta", "voted")));
  });

  it("lets an admin read every answer without voting", async () => {
    await assertSucceeds(vote(google("bob"), "bob", 2, ASSIGNMENT));
    const admin = google("admin", true);
    await assertSucceeds(getDoc(doc(admin, "meta", "answers")));
    await assertFails(getDoc(doc(google("carol"), "meta", "answers")));
  });

  it("lets only its own account read an answer tied back to it", async () => {
    const record = encodeRecord({
      id: "1",
      colorCount: 2,
      assignment: ASSIGNMENT,
      day: utcDay(Date.now()),
    });
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(
        doc(context.firestore() as unknown as Firestore, "own", "alice"),
        { record },
      );
    });
    const own = await assertSucceeds(
      getDoc(doc(google("alice"), "own", "alice")),
    );
    expect(own.data()?.record).toBe(record);
    // A uid with nothing tied to it reads as missing, not refused.
    await assertSucceeds(getDoc(doc(google("bob"), "own", "bob")));
    await assertFails(getDoc(doc(google("bob"), "own", "alice")));
    await assertFails(getDoc(doc(google("admin", true), "own", "alice")));
    await assertFails(getDoc(doc(signedOut(), "own", "alice")));
    await assertFails(setDoc(doc(google("alice"), "own", "alice"), { record }));
    await assertFails(setDoc(doc(google("bob"), "own", "bob"), { record }));
    await assertFails(deleteDoc(doc(google("alice"), "own", "alice")));
  });
});
