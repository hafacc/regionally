import { beforeEach, describe, expect, it } from "bun:test";
import type { Account, AccountStatus } from "../src/lib/backend";

// Outside the compiler a rune is only a name; reading what it holds is enough here.
const rune = <Value>(value: Value): Value => value;
Object.assign(globalThis, { $state: Object.assign(rune, { raw: rune }) });
process.env.VITE_BACKEND = "local";
const { backend, readStatus, session, startSession } = await import(
  "../src/lib/session.svelte.ts"
);

const first: Account = { uid: "first", googleId: "1", name: "First" };
const second: Account = { uid: "second", googleId: "2", name: "Second" };

/** Signs an account in or out, once the session follows sign-in. */
let signIn: (account: Account | null) => void = () => {};
/** The reads of an account's status still waiting for a reply. */
let asked: {
  account: Account;
  reply: (status: AccountStatus) => void;
  fail: (error: Error) => void;
}[] = [];

backend.watchAccount = (listener) => {
  signIn = listener;
  return () => {};
};
backend.status = (account) =>
  new Promise((reply, fail) => asked.push({ account, reply, fail }));
startSession();

/** Let what waits on a reply run. */
const settle = () => new Promise((resolve) => setTimeout(resolve));

beforeEach(() => {
  signIn(null);
  asked = [];
});

describe("session", () => {
  it("says why when it can't tell whether the account has voted, until it can", async () => {
    signIn(first);
    expect(session.ready).toBe(false);
    asked[0].fail(new Error("offline"));
    await settle();
    expect(session.ready).toBe(true);
    expect(session.voted).toBe(false);
    expect(session.failure).not.toBe("");

    const again = readStatus();
    expect([session.ready, session.failure]).toEqual([false, ""]);
    asked[1].reply({ voted: true, admin: false });
    await again;
    expect([session.ready, session.voted]).toEqual([true, true]);
    expect(session.failure).toBe("");
  });

  it("forgets one account's standing as soon as another signs in", async () => {
    signIn(first);
    asked[0].reply({ voted: true, admin: true });
    await settle();
    session.refused = true;
    expect([session.voted, session.admin]).toEqual([true, true]);
    signIn(second);
    expect([session.voted, session.admin]).toEqual([false, false]);
    expect([session.ready, session.refused]).toEqual([false, false]);
  });

  it("ignores a late reply about another account", async () => {
    signIn(first);
    signIn(second);
    asked[1].reply({ voted: false, admin: false });
    await settle();
    asked[0].fail(new Error("offline"));
    await settle();
    expect([session.ready, session.failure]).toEqual([true, ""]);
  });
});
