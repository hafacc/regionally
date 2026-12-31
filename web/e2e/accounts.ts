import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";

/** Where the local backend's pretend account takes its Google id from, as `local-backend.ts`. */
export const GOOGLE_ID_KEY = "regionally:local:google-id";

/** A Google id that is dealt `count` colors. */
export function googleIdDealt(count: number): string {
  return execFileSync("bun", [
    fileURLToPath(new URL("dealt-id.ts", import.meta.url)),
    String(count),
  ])
    .toString()
    .trim();
}

/** Open the admin page, from the page an admin lands on. */
export async function openAdmin(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Admin", exact: true }).click();
}

/** Sign in as an admin dealt `colors` colors, and start a test. */
export async function paintTest(page: Page, colors: number): Promise<void> {
  await page.goto("/");
  await page.evaluate(
    ([idKey, googleId]) => {
      localStorage.setItem(idKey, googleId);
      localStorage.setItem("regionally:local:admins", '["local-user"]');
    },
    [GOOGLE_ID_KEY, googleIdDealt(colors)],
  );
  await page.getByRole("button", { name: "Sign in with Google" }).click();
  await openAdmin(page);
  await page.getByRole("button", { name: "Paint a test" }).click();
}

/** Save the states' two-camp answers, thirty other people's. */
export async function seedStates(page: Page): Promise<void> {
  const answers = execFileSync("bun", [
    fileURLToPath(new URL("camps.ts", import.meta.url)),
  ]).toString();
  await page.evaluate(
    (stored) => localStorage.setItem("regionally:local:answers", stored),
    answers,
  );
}
