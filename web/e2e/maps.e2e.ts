import { expect, type Page, test } from "@playwright/test";
import { GOOGLE_ID_KEY, googleIdDealt, seedStates } from "./accounts.ts";

const SCREENSHOTS = "node_modules/.cache/regionally-e2e";

/** Sign in as an admin with other people's answers. */
async function seedTests(page: Page): Promise<void> {
  await page.goto("/");
  await page.evaluate(
    ([idKey, googleId]) => {
      localStorage.setItem(idKey, googleId);
      localStorage.setItem("regionally:local:admins", '["local-user"]');
    },
    [GOOGLE_ID_KEY, googleIdDealt(2)],
  );
  await page.getByRole("button", { name: "Sign in with Google" }).click();
  await seedStates(page);
  await page.reload();
}

test("the splash lifts for the progress bar when the work is slow", async ({
  page,
}) => {
  await seedTests(page);
  await page.evaluate(() => {
    localStorage.setItem("regionally:local:admins", "[]");
    localStorage.setItem("regionally:local:voters", '["local-user"]');
  });
  await page.addInitScript(() => {
    // Held up as slow work is: messages to a worker wait for the test.
    const send = Worker.prototype.postMessage;
    Object.assign(window, { waiting: [] as (() => void)[] });
    Worker.prototype.postMessage = function (...message: unknown[]) {
      const { waiting } = window as unknown as { waiting: (() => void)[] };
      waiting.push(() => Reflect.apply(send, this, message));
    };
  });
  await page.reload();
  await expect(page.getByRole("progressbar")).toBeVisible();
  await expect(page.getByTestId("splash")).toHaveCount(0);
  await page.screenshot({ path: `${SCREENSHOTS}/splash-lifted.png` });
  await page.evaluate(() => {
    const { waiting } = window as unknown as { waiting: (() => void)[] };
    for (const send of waiting) send();
    waiting.length = 0;
    waiting.push = (...sends) => {
      for (const send of sends) send();
      return 0;
    };
  });
  await expect(page.getByTestId("answer-count")).toBeVisible();
});
