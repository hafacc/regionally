import { beforeAll, describe, expect, it } from "bun:test";
import type { StoredAnswer } from "../src/lib/backend";
import {
  deleteTest,
  readDraft,
  readTest,
  readTestDraft,
  voteDraftKey,
  writeDraft,
  writeTest,
  writeTestDraft,
} from "../src/lib/drafts";
import { STATE_IDS, STATES_MAP } from "../src/lib/maps";
import { combinedAnswers, testAnswerId } from "../src/lib/state-answers";

/** Each state in a color of its place in the list, 7 colors in all. */
const ASSIGNMENT = STATE_IDS.map((_, index) => index % 7).join("");

beforeAll(() => {
  const kept = new Map<string, string>();
  globalThis.localStorage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
    clear: () => kept.clear(),
    key: (index: number) => [...kept.keys()][index] ?? null,
    get length() {
      return kept.size;
    },
  };
});

describe("answers with a test among them", () => {
  it("adds the test as one answer more, another for every weight", () => {
    const answers: StoredAnswer[] = Array.from({ length: 2000 }, (_, n) => ({
      id: String(n + 1),
      colorCount: 7,
      assignment: ASSIGNMENT,
      day: 0,
    }));
    const test = { colorCount: 7, assignment: ASSIGNMENT };
    expect(combinedAnswers(answers, null)).toHaveLength(2000);
    const combined = combinedAnswers(answers, test);
    expect(combined).toHaveLength(2001);
    const added = combined.at(-1);
    expect(added).toMatchObject(test);
    expect(added?.countsAs).toBe(1);
    const tenTimes = combinedAnswers(answers, { ...test, countsAs: 10 }).at(-1);
    expect(tenTimes?.countsAs).toBe(10);
    expect(tenTimes?.id).not.toBe(added?.id);
    // Repainted, it is another answer to the analysis.
    expect(testAnswerId("states", test)).not.toBe(
      testAnswerId("states", {
        ...test,
        assignment: `1${ASSIGNMENT.slice(1)}`,
      }),
    );
  });
});

describe("tests kept on this device", () => {
  it("are kept per account until removed", () => {
    const test = { colorCount: 7, assignment: ASSIGNMENT };
    expect(readTest("someone", "states")).toBeNull();
    writeTest("someone", "states", test);
    expect(readTest("someone", "states")).toEqual(test);
    expect(readTest("someone-else", "states")).toBeNull();
    writeTest("someone", "states", { ...test, countsAs: 20 });
    expect(readTest("someone", "states")).toEqual({ ...test, countsAs: 20 });
    deleteTest("someone", "states");
    expect(readTest("someone", "states")).toBeNull();
    // More colors than it says, or too few states.
    writeTest("someone", "states", { ...test, colorCount: 3 });
    expect(readTest("someone", "states")).toBeNull();
    writeTest("someone", "states", { colorCount: 7, assignment: "0123" });
    expect(readTest("someone", "states")).toBeNull();
  });

  it("leave the unsubmitted vote alone, and unfinished keep their number of colors", () => {
    const colors = Array.from(ASSIGNMENT, Number);
    writeDraft(voteDraftKey("someone"), colors);
    writeTestDraft("someone", STATES_MAP, 7, colors);
    deleteTest("someone", "states");
    expect(readDraft(voteDraftKey("someone"), STATES_MAP, 7)).toEqual(colors);
    expect(readTestDraft("someone", STATES_MAP)).toBeNull();
    expect(readDraft(voteDraftKey("someone"), STATES_MAP, 6)).toBeNull();

    writeTestDraft("someone", STATES_MAP, 7, colors);
    expect(readTestDraft("someone", STATES_MAP)).toEqual({
      colorCount: 7,
      colors,
    });
    writeTestDraft("someone", STATES_MAP, 3, colors);
    expect(readTestDraft("someone", STATES_MAP)).toBeNull();
  });
});
