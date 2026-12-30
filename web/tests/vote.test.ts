import { describe, expect, it } from "bun:test";
import type { Account, Backend, StoredAnswer } from "../src/lib/backend";
import { submitAnswer } from "../src/lib/vote";

const account: Account = { uid: "someone", googleId: "1", name: "Someone" };
const LOST = new Error("the reply was lost");

/** A backend whose submit always fails, with these answers already saved. */
function failing(voted: boolean, assignments: string[]): Backend {
  const answers = assignments.map(
    (assignment, index): StoredAnswer => ({
      id: String(index + 1),
      colorCount: 3,
      assignment,
      day: 0,
    }),
  );
  return {
    submit: () => Promise.reject(LOST),
    status: async () => ({ voted, admin: false }),
    answers: async () => answers,
  } as unknown as Backend;
}

describe("submitAnswer", () => {
  it("counts an answer whose reply was lost as saved", async () => {
    const backend = failing(true, ["012", "210"]);
    expect(await submitAnswer(backend, account, 3, "210")).toBe("saved");
  });

  it("says so when the account had given another answer", async () => {
    const backend = failing(true, ["012", "210"]);
    expect(await submitAnswer(backend, account, 3, "021")).toBe("refused");
    // The same digits with another number of colors are another answer.
    expect(await submitAnswer(backend, account, 4, "210")).toBe("refused");
  });

  it("fails while the account still has no answer", async () => {
    const backend = failing(false, ["210"]);
    await expect(submitAnswer(backend, account, 3, "210")).rejects.toBe(LOST);
  });
});
