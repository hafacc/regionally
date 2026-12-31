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
import { consensusPath } from "../src/lib/consensus";
import {
  readAnswers,
  SHARD_SIZES,
  storeOf,
  submitVote,
} from "../src/lib/firestore-backend";
import { COUNTIES_MAP, STATES_MAP } from "../src/lib/maps";
import { encodePoints, type MapPoint } from "../src/lib/points";
import {
  COUNTIES_VARIANT,
  POINTS_VARIANT,
  STATES_VARIANT,
  type Variant,
} from "../src/lib/variants";

// Run through the Firestore emulator with `bun rules`; without it the whole
// file is skipped, so a plain `bun test` passes.
const emulated = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
const describe = emulated ? bunDescribe : bunDescribe.skip;

let testEnv: RulesTestEnvironment;

/** The rules as deployed. */
const RULES = readFileSync(
  new URL("../../firebase/firestore.rules", import.meta.url),
  "utf8",
);
/** The rules with every map open to all, to check how the closed ones will take votes. */
const OPEN_RULES = RULES.replace(
  /(function adminOnly\(v\) \{\s*return) v in \[.*\];/,
  "$1 false;",
);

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
  return voterKey(googleId(name), STATES_VARIANT);
}

/** `submitVote` to the states as the test account `name`. */
function vote(
  database: Firestore,
  name: string,
  colorCount: number,
  assignment: string,
): Promise<string> {
  return submitVote(
    database,
    STATES_VARIANT,
    googleId(name),
    colorCount,
    assignment,
  );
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

// The emulator is slow to answer at first.
beforeAll(async () => {
  if (!emulated) return;
  setLogLevel("silent");
  testEnv = await initializeTestEnvironment({
    projectId: "demo-regionally-rules",
    firestore: { rules: RULES },
  });
}, 30_000);

afterAll(async () => {
  await testEnv?.cleanup();
});

describe("firestore rules", () => {
  beforeAll(async () => {
    for (const [uid, count] of Object.entries(ACCOUNTS)) {
      googleIds.set(uid, await googleIdDealt(uid, count));
    }
  }, 30_000);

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

/** The variants stored in shards, by id. */
const SHARDED: readonly Variant[] = [COUNTIES_VARIANT, POINTS_VARIANT];

/** Test accounts for the sharded variants, each dealt 2 colors. */
const VARIANT_ACCOUNTS = ["vera", "walt", "xena", "vadmin"];

const COUNTY_PAINTING = COUNTIES_MAP.pieceIds
  .map((_, index) => index % 2)
  .join("");
// One point in each part: the lower 48, Alaska and Hawaii.
const POINT_PAINTING = encodePoints([
  { x: 480, y: 280, color: 0 },
  { x: 100, y: 520, color: 1 },
  { x: 310, y: 580, color: 0 },
]);

/** A well-formed painting for 2 colors in `variant`. */
function paintingFor(variant: Variant): string {
  return variant.id === "points" ? POINT_PAINTING : COUNTY_PAINTING;
}

/** Answer `n`'s record in `variant`, with `overrides`. */
function variantRecord(
  variant: Variant,
  n: number,
  overrides: { colorCount?: number; assignment?: string } = {},
): string {
  return encodeRecord({
    id: String(n),
    colorCount: overrides.colorCount ?? 2,
    assignment: overrides.assignment ?? paintingFor(variant),
    day: utcDay(Date.now()),
  });
}

/**
 * A hand-made vote batch in `variant`: `records` appended (default answer
 * n's) to `shard` (default the one answer n belongs in), the count set to n
 * and the caller's key added.
 */
async function variantBatch(
  database: Firestore,
  variant: Variant,
  name: string,
  n: number,
  options: { records?: string[]; shard?: string } = {},
) {
  const store = storeOf(variant);
  const batch = writeBatch(database);
  batch.set(
    doc(database, options.shard ?? store.records(n)),
    {
      records: arrayUnion(...(options.records ?? [variantRecord(variant, n)])),
    },
    { merge: true },
  );
  batch.set(doc(database, store.count), { count: n });
  batch.set(
    doc(database, store.voted),
    { voters: { [await voterKey(googleId(name), variant)]: true } },
    { merge: true },
  );
  return batch.commit();
}

/** `submitVote` to `variant` as the test account `name`. */
function variantVote(
  database: Firestore,
  variant: Variant,
  name: string,
): Promise<string> {
  return submitVote(database, variant, googleId(name), 2, paintingFor(variant));
}

/** The records in one of `variant`'s shards, past the rules. */
async function storedShard(variant: Variant, shard: number): Promise<string[]> {
  let records: string[] = [];
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const snapshot = await getDoc(
      doc(
        context.firestore() as unknown as Firestore,
        `variants/${variant.id}/shards/${shard}`,
      ),
    );
    records = snapshot.data()?.records ?? [];
  });
  return records;
}

/** Store `count` answers to `variant` as if `count` others had voted, past the rules. */
async function seedAnswers(variant: Variant, count: number): Promise<void> {
  const store = storeOf(variant);
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const database = context.firestore() as unknown as Firestore;
    const shards = new Map<string, string[]>();
    for (let n = 1; n <= count; n++) {
      const path = store.records(n);
      shards.set(path, [
        ...(shards.get(path) ?? []),
        variantRecord(variant, n),
      ]);
    }
    for (const [path, records] of shards) {
      await setDoc(doc(database, path), { records });
    }
    await setDoc(doc(database, store.count), { count });
    await setDoc(doc(database, store.voted), {
      voters: Object.fromEntries(
        Array.from({ length: count }, (_, index) => [`SEEDED${index}`, true]),
      ),
    });
  });
}

describe("firestore rules for the other maps, once open", () => {
  let closedEnv: RulesTestEnvironment;

  beforeAll(async () => {
    for (const name of VARIANT_ACCOUNTS) {
      googleIds.set(name, await googleIdDealt(name, 2));
    }
    expect(OPEN_RULES).not.toBe(RULES);
    closedEnv = testEnv;
    testEnv = await initializeTestEnvironment({
      projectId: "demo-regionally-rules-open",
      firestore: { rules: OPEN_RULES },
    });
  }, 30_000);

  afterAll(async () => {
    await testEnv?.cleanup();
    testEnv = closedEnv;
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
  }, 30_000);

  it("takes one vote per account in each map, each counted apart", async () => {
    const vera = google("vera");
    await assertSucceeds(vote(vera, "vera", 2, ASSIGNMENT));
    for (const variant of SHARDED) {
      expect(await variantVote(vera, variant, "vera")).toBe("1");
      await assertFails(variantVote(vera, variant, "vera"));
      await assertFails(variantBatch(vera, variant, "vera", 2));
    }
    const walt = google("walt");
    expect(await variantVote(walt, COUNTIES_VARIANT, "walt")).toBe("2");
    expect(await storedShard(COUNTIES_VARIANT, 0)).toHaveLength(2);
    expect(await storedShard(POINTS_VARIANT, 0)).toHaveLength(1);
    expect(await storedRecords()).toHaveLength(1);
    // Each map's voter check answers for that map alone.
    const check = async (database: Firestore, variant: Variant) =>
      getDoc(
        doc(
          database,
          storeOf(variant).voter(await voterKey(googleId("walt"), variant)),
        ),
      );
    await assertSucceeds(check(walt, COUNTIES_VARIANT));
    await assertFails(check(walt, POINTS_VARIANT));
    await assertFails(check(walt, STATES_VARIANT));
  });

  it("fills a shard to the end, then starts the next one", {
    timeout: 60_000,
  }, async () => {
    const size = SHARD_SIZES.counties;
    await seedAnswers(COUNTIES_VARIANT, size - 1);
    expect(await variantVote(google("vera"), COUNTIES_VARIANT, "vera")).toBe(
      String(size),
    );
    const walt = google("walt");
    // Answer 251 can't go in the full shard, nor start its shard with more.
    await assertFails(
      variantBatch(walt, COUNTIES_VARIANT, "walt", size + 1, {
        shard: storeOf(COUNTIES_VARIANT).records(1),
      }),
    );
    await assertFails(
      variantBatch(walt, COUNTIES_VARIANT, "walt", size + 1, {
        records: [
          variantRecord(COUNTIES_VARIANT, size),
          variantRecord(COUNTIES_VARIANT, size + 1),
        ],
      }),
    );
    expect(await variantVote(walt, COUNTIES_VARIANT, "walt")).toBe(
      String(size + 1),
    );
    expect(await storedShard(COUNTIES_VARIANT, 0)).toHaveLength(size);
    expect(await storedShard(COUNTIES_VARIANT, 1)).toEqual([
      variantRecord(COUNTIES_VARIANT, size + 1),
    ]);
    const answers = await readAnswers(walt, COUNTIES_VARIANT);
    expect(answers.map((answer) => answer.id)).toEqual(
      Array.from({ length: size + 1 }, (_, index) => String(index + 1)),
    );
    expect(answers.at(-1)?.assignment).toBe(COUNTY_PAINTING);
  });

  it("refuses malformed county records", async () => {
    const vera = google("vera");
    for (const assignment of [
      COUNTY_PAINTING.slice(1),
      `${COUNTY_PAINTING}0`,
      `2${COUNTY_PAINTING.slice(1)}`,
      `x${COUNTY_PAINTING.slice(1)}`,
      "0".repeat(COUNTIES_MAP.pieceIds.length),
      ASSIGNMENT,
      POINT_PAINTING,
    ]) {
      await assertFails(
        variantBatch(vera, COUNTIES_VARIANT, "vera", 1, {
          records: [variantRecord(COUNTIES_VARIANT, 1, { assignment })],
        }),
      );
    }
    await assertFails(
      variantBatch(vera, COUNTIES_VARIANT, "vera", 1, {
        records: [variantRecord(COUNTIES_VARIANT, 1, { colorCount: 3 })],
      }),
    );
    await assertSucceeds(variantBatch(vera, COUNTIES_VARIANT, "vera", 1));
  });

  it("refuses malformed point records", async () => {
    const vera = google("vera");
    const points = (count: number, colors = 2): MapPoint[] =>
      Array.from({ length: count }, (_, index) => ({
        x: 300 + index * 5,
        y: 200,
        color: index % colors,
      }));
    for (const assignment of [
      encodePoints(points(2)),
      encodePoints(points(61)),
      encodePoints(points(5, 3)),
      encodePoints(points(5, 1)),
      `${POINT_PAINTING}a1234`,
      POINT_PAINTING.replace("a", "A"),
      COUNTY_PAINTING,
    ]) {
      await assertFails(
        variantBatch(vera, POINTS_VARIANT, "vera", 1, {
          records: [variantRecord(POINTS_VARIANT, 1, { assignment })],
        }),
      );
    }
    await assertSucceeds(
      variantBatch(vera, POINTS_VARIANT, "vera", 1, {
        records: [
          variantRecord(POINTS_VARIANT, 1, {
            assignment: encodePoints(points(60)),
          }),
        ],
      }),
    );
  });

  it("refuses maps it doesn't know and parts of a vote alone", async () => {
    const vera = google("vera");
    const other = { ...COUNTIES_VARIANT, id: "towns" } as unknown as Variant;
    const write = writeBatch(vera);
    write.set(doc(vera, "variants/towns/shards/0"), {
      records: [variantRecord(COUNTIES_VARIANT, 1)],
    });
    write.set(doc(vera, "variants/towns/meta/count"), { count: 1 });
    write.set(doc(vera, "variants/towns/meta/voted"), {
      voters: { [await voterKey(googleId("vera"), other)]: true },
    });
    await assertFails(write.commit());
    await assertFails(
      setDoc(doc(vera, storeOf(COUNTIES_VARIANT).count), { count: 1 }),
    );
    await assertFails(
      setDoc(doc(vera, storeOf(COUNTIES_VARIANT).records(1)), {
        records: [variantRecord(COUNTIES_VARIANT, 1)],
      }),
    );
  });
});

describe("firestore rules for the maps that are admin only", () => {
  beforeAll(async () => {
    for (const name of VARIANT_ACCOUNTS) {
      googleIds.set(name, await googleIdDealt(name, 2));
    }
  }, 30_000);

  beforeEach(async () => {
    await testEnv.clearFirestore();
  }, 30_000);

  it("takes answers from nobody, admins included, and still takes theirs on the states", {
    timeout: 60_000,
  }, async () => {
    const closed = SHARDED.filter((variant) => variant.adminOnly);
    expect(closed.map((variant) => variant.id)).toEqual(["counties", "points"]);
    const admin = google("vadmin", true);
    for (const variant of closed) {
      const store = storeOf(variant);
      for (const [database, name] of [
        [admin, "vadmin"],
        [google("vera"), "vera"],
      ] as const) {
        await assertFails(variantVote(database, variant, name));
        await assertFails(variantBatch(database, variant, name, 1));
        await assertFails(setDoc(doc(database, store.count), { count: 1 }));
        await assertFails(
          setDoc(doc(database, store.voted), {
            voters: { [await voterKey(googleId(name), variant)]: true },
          }),
        );
      }
      expect(await storedShard(variant, 0)).toEqual([]);
    }
    await assertSucceeds(vote(admin, "vadmin", 2, ASSIGNMENT));
  });

  it("lets only admins read them", { timeout: 30_000 }, async () => {
    for (const variant of SHARDED) {
      await testEnv.clearFirestore();
      await seedAnswers(variant, 1);
      const store = storeOf(variant);
      const admin = google("vadmin", true);
      const vera = google("vera");
      // As if both had answered before the map closed.
      const checks = {
        vadmin: store.voter(await voterKey(googleId("vadmin"), variant)),
        vera: store.voter(await voterKey(googleId("vera"), variant)),
      };
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(
          doc(context.firestore() as unknown as Firestore, store.voted),
          {
            voters: {
              [await voterKey(googleId("vadmin"), variant)]: true,
              [await voterKey(googleId("vera"), variant)]: true,
            },
          },
        );
      });
      expect(await readAnswers(admin, variant)).toHaveLength(1);
      await assertSucceeds(getDoc(doc(admin, checks.vadmin)));
      await assertFails(getDoc(doc(admin, store.voted)));
      for (const database of [vera, signedOut()]) {
        await assertFails(getDoc(doc(database, store.count)));
        await assertFails(getDoc(doc(database, store.records(1))));
        await assertFails(getDoc(doc(database, checks.vera)));
      }
    }
  });

  it("shows each map's stored consensus to whoever may read its answers, and lets no client write it", async () => {
    const stored = {
      ways: [{ labels: ASSIGNMENT, loss: 0.5 }],
      answerCount: 1,
      sampleSize: 1,
      computedAt: new Date(Date.UTC(2026, 11, 1)),
      version: "0123456789ab",
      millis: 1000,
    };
    const paths = Object.fromEntries(
      [STATES_VARIANT, COUNTIES_VARIANT, POINTS_VARIANT].map((variant) => [
        variant.id,
        consensusPath(variant.id, 2),
      ]),
    );
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const database = context.firestore() as unknown as Firestore;
      for (const path of Object.values(paths)) {
        await setDoc(doc(database, path), stored);
      }
      await setDoc(doc(database, "variants/towns/consensus/2"), stored);
    });
    const vera = google("vera");
    const admin = google("vadmin", true);
    const readable = async (database: Firestore) =>
      Object.fromEntries(
        await Promise.all(
          Object.entries(paths).map(async ([id, path]) => [
            id,
            await getDoc(doc(database, path)).then(
              () => true,
              () => false,
            ),
          ]),
        ),
      );
    expect(await readable(signedOut())).toEqual({
      states: false,
      counties: false,
      points: false,
    });
    expect(await readable(vera)).toEqual({
      states: false,
      counties: false,
      points: false,
    });
    // A vote opens the states' results; the counties and the points are
    // admin only, so their results are too.
    await assertSucceeds(vote(vera, "vera", 2, ASSIGNMENT));
    await assertFails(variantVote(vera, COUNTIES_VARIANT, "vera"));
    expect(await readable(vera)).toEqual({
      states: true,
      counties: false,
      points: false,
    });
    expect(await readable(admin)).toEqual({
      states: true,
      counties: true,
      points: true,
    });
    await assertFails(getDoc(doc(admin, "variants/towns/consensus/2")));
    for (const database of [vera, admin]) {
      for (const path of Object.values(paths)) {
        await assertFails(setDoc(doc(database, path), stored));
        await assertFails(updateDoc(doc(database, path), { loss: 0 }));
        await assertFails(deleteDoc(doc(database, path)));
      }
      await assertFails(
        setDoc(doc(database, consensusPath("counties", 3)), stored),
      );
    }
  });
});
