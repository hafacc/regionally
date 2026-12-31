import { describe as bunDescribe, expect, it } from "bun:test";
import { deleteApp, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { colorCountFor, voterKey } from "../src/lib/backend";
import { STATES_MAP } from "../src/lib/maps";
import { STATES_VARIANT } from "../src/lib/variants";

// Run through the Auth and Firestore emulators with `bun rules`; skipped
// without them.
const emulated = Boolean(
  process.env.FIREBASE_AUTH_EMULATOR_HOST &&
    process.env.FIRESTORE_EMULATOR_HOST,
);
const describe = emulated ? bunDescribe : bunDescribe.skip;

const PROJECT = "demo-regionally-rules";

async function run(...args: string[]) {
  const child = Bun.spawn(
    ["bun", "scripts/restore-own-answers.ts", ...args, "--project", PROJECT],
    { cwd: new URL("..", import.meta.url).pathname, stderr: "pipe" },
  );
  const [code, output, errors] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { code, output, errors };
}

/** A Google id, unique to this run, that is dealt `count` colors. */
async function googleIdDealt(name: string, count: number): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    const googleId = `${name}-${Date.now()}-${attempt}`;
    if ((await colorCountFor(googleId)) === count) {
      return googleId;
    }
  }
}

/** A states painting with `count` colors, every one used. */
function painting(count: number, shift = 0): string {
  return STATES_MAP.pieceIds
    .map((_, index) => (index + shift) % count)
    .join("");
}

describe("restore-own-answers script", () => {
  it("ties each voter to its one answer, and only on --write", async () => {
    const app = initializeApp({ projectId: PROJECT }, "restore-test");
    const auth = getAuth(app);
    const firestore = getFirestore(app);
    const stamp = Date.now();
    // Paired: dealt 3 and 5, made on days with one such answer each.
    // Twins: both dealt 4 on the same day, with one answer between them.
    // Crowded: dealt 6 on a day with two such answers.
    // Missing: dealt 7, no answer that day.
    // Unvoted: matches an answer but never voted.
    // Early and late: both dealt 3. Early signed up a day before late and
    // answered on late's day, so the one such answer that day isn't late's.
    const people = [
      { name: "three", colors: 3, day: "2026-11-02", voted: true },
      { name: "five", colors: 5, day: "2026-11-03", voted: true },
      { name: "twin-a", colors: 4, day: "2026-11-04", voted: true },
      { name: "twin-b", colors: 4, day: "2026-11-04", voted: true },
      { name: "crowded", colors: 6, day: "2026-11-05", voted: true },
      { name: "missing", colors: 7, day: "2026-11-06", voted: true },
      { name: "unvoted", colors: 2, day: "2026-11-07", voted: false },
      { name: "early", colors: 3, day: "2026-11-08", voted: true },
      { name: "late", colors: 3, day: "2026-11-09", voted: true },
    ];
    const accounts = await Promise.all(
      people.map(async (person) => ({
        ...person,
        uid: `${person.name}-${stamp}`,
        googleId: await googleIdDealt(person.name, person.colors),
      })),
    );
    const imported = await auth.importUsers(
      accounts.map((account) => ({
        uid: account.uid,
        email: `${account.uid}@example.com`,
        providerData: [
          {
            uid: account.googleId,
            providerId: "google.com",
            email: `${account.uid}@example.com`,
          },
        ],
        metadata: {
          // Late in the day, so the UTC day is the one meant.
          creationTime: new Date(`${account.day}T23:30:00Z`).toUTCString(),
          lastSignInTime: new Date(`${account.day}T23:30:00Z`).toUTCString(),
        },
      })),
    );
    expect(imported.failureCount).toBe(0);

    const records = [
      `1:3:${painting(3)}:20261102`,
      `2:3:${painting(3, 1)}:20261103`,
      `3:5:${painting(5)}:20261103`,
      `4:4:${painting(4)}:20261104`,
      `5:6:${painting(6)}:20261105`,
      `6:6:${painting(6, 1)}:20261105`,
      `7:2:${painting(2)}:20261107`,
      `8:3:${painting(3, 2)}:20261109`,
      `9:3:${painting(3)}:20261110`,
    ];
    const voters: Record<string, boolean> = {};
    for (const account of accounts.filter(({ voted }) => voted)) {
      voters[await voterKey(account.googleId, STATES_VARIANT)] = true;
    }
    await firestore.doc("meta/answers").set({ records });
    await firestore.doc("meta/voted").set({ voters });
    const own = async (name: string) =>
      (await firestore.doc(`own/${name}-${stamp}`).get()).data();

    const dry = await run();
    expect(dry.code).toBe(0);
    expect(dry.output).toContain(`three-${stamp} → answer 1\n`);
    expect(dry.output).toContain(`five-${stamp} → answer 3\n`);
    expect(dry.output).toContain(
      `twin-a-${stamp}: answer 4 could be another account's; skipped`,
    );
    expect(dry.output).toContain(
      `twin-b-${stamp}: answer 4 could be another account's; skipped`,
    );
    expect(dry.output).toContain(
      `crowded-${stamp}: 2 answers with 6 colors on 20261105 (5, 6); skipped`,
    );
    expect(dry.output).toContain(
      `missing-${stamp}: no answer with 7 colors on 20261106; skipped`,
    );
    expect(dry.output).toContain(
      `late-${stamp}: answer 8 could be another account's; skipped`,
    );
    expect(dry.output).not.toContain(`unvoted-${stamp}`);
    expect(dry.output).toContain("Dry run");
    expect(await own("three")).toBeUndefined();

    const written = await run("--write");
    expect(written.code).toBe(0);
    expect(written.output).toContain(`three-${stamp} → answer 1\n`);
    expect(await own("three")).toEqual({ record: records[0] });
    expect(await own("five")).toEqual({ record: records[2] });
    for (const name of [
      "twin-a",
      "twin-b",
      "crowded",
      "missing",
      "unvoted",
      "early",
      "late",
    ]) {
      expect(await own(name)).toBeUndefined();
    }

    await deleteApp(app);
  }, 60_000);
});
