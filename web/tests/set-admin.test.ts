import { describe as bunDescribe, expect, it } from "bun:test";
import { deleteApp, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

// Run through the Auth emulator with `bun rules`; skipped without it.
const emulated = Boolean(process.env.FIREBASE_AUTH_EMULATOR_HOST);
const describe = emulated ? bunDescribe : bunDescribe.skip;

const PROJECT = "demo-regionally-rules";

async function run(...args: string[]) {
  const child = Bun.spawn(
    ["bun", "scripts/set-admin.ts", ...args, "--project", PROJECT],
    { cwd: new URL("..", import.meta.url).pathname, stderr: "pipe" },
  );
  const [code, output, errors] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { code, output, errors };
}

describe("set-admin script", () => {
  it("sets and removes the admin claim, by email or uid", async () => {
    const app = initializeApp({ projectId: PROJECT }, "set-admin-test");
    const auth = getAuth(app);
    const email = `admin-${Date.now()}@example.com`;
    const user = await auth.createUser({ email });
    await auth.setCustomUserClaims(user.uid, { beta: true });

    const added = await run(email);
    expect(added.code).toBe(0);
    expect(added.output).toContain("is now an admin");
    expect((await auth.getUser(user.uid)).customClaims).toEqual({
      beta: true,
      admin: true,
    });

    const removed = await run(user.uid, "--remove");
    expect(removed.code).toBe(0);
    expect(removed.output).toContain("no longer an admin");
    expect((await auth.getUser(user.uid)).customClaims).toEqual({
      beta: true,
    });

    const missing = await run("nobody@example.com");
    expect(missing.code).toBe(1);

    await deleteApp(app);
  });
});
