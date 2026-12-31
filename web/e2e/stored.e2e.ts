import { expect, type Page, test } from "@playwright/test";
import { GOOGLE_ID_KEY, googleIdDealt } from "./accounts.ts";

/** When the seeded results were worked out: noon UTC, December 1 in every US time zone. */
const COMPUTED_AT = Date.UTC(2026, 11, 1, 12);
const UPDATED = "Updated December 1, 2026, from 999 answers";

/** What the daily run stores for every result, past its ways or points. */
const RUN = {
  answerCount: 999,
  sampleSize: 999,
  computedAt: COMPUTED_AT,
  version: "e2e",
  millis: 1000,
};

/** Store a daily run's result for the states and a number of regions, as the local backend keeps it. */
async function seedStored(
  page: Page,
  groupCount: number,
  stored: object,
): Promise<void> {
  await page.evaluate(
    ([key, value]) => localStorage.setItem(key, value),
    [
      `regionally:local:states:consensus:${groupCount}`,
      JSON.stringify({ ...stored, ...RUN }),
    ],
  );
}

/** Make the local account an admin, for the next load. */
async function makeAdmin(page: Page): Promise<void> {
  await page.evaluate(() =>
    localStorage.setItem(
      "regionally:local:admins",
      JSON.stringify(["local-user"]),
    ),
  );
}

test("the states show the daily run's ways, and an admin's other options work them out here", async ({
  page,
}) => {
  // One answer of four regions, and a stored result that disagrees with it,
  // so only the stored one can show two ways.
  const mine = `${"0".repeat(20)}${"1".repeat(15)}${"2".repeat(10)}${"3".repeat(5)}`;
  const first = `${"0".repeat(25)}${"1".repeat(10)}${"2".repeat(10)}${"3".repeat(5)}`;
  const second = `${"3".repeat(5)}${"0".repeat(20)}${"1".repeat(15)}${"2".repeat(10)}`;
  await page.goto("/");
  await page.evaluate(
    ([googleIdKey, googleId, assignment]) => {
      localStorage.setItem("regionally:local:account", "local-user");
      localStorage.setItem(googleIdKey, googleId);
      localStorage.setItem(
        "regionally:local:answers",
        JSON.stringify([
          { id: "1", colorCount: 4, assignment, day: Date.UTC(2026, 10, 30) },
        ]),
      );
      localStorage.setItem(
        "regionally:local:voters",
        JSON.stringify(["local-user"]),
      );
    },
    [GOOGLE_ID_KEY, googleIdDealt(4), mine],
  );
  await seedStored(page, 4, {
    kind: "ways",
    ways: [
      { labels: first, loss: 0.5 },
      { labels: second, loss: 0.75 },
    ],
  });
  await page.reload();
  await expect(page.getByTestId("answer-count")).toHaveText(UPDATED);
  await expect(page.getByTestId("ways").getByRole("button")).toHaveCount(2);
  await expect(page.locator("[aria-busy=true]")).toHaveCount(0);

  // The admin view opens on the same defaults, then works out the fast
  // method here, from the one answer.
  await makeAdmin(page);
  await page.reload();
  await page.getByRole("button", { name: "Admin" }).click();
  await expect(page.getByTestId("answer-count")).toHaveText(UPDATED);
  await page.getByRole("button", { name: "Fast" }).click();
  await expect(page.getByTestId("answer-count")).toHaveText("From 1 answer");
  await page.getByRole("button", { name: "Exact" }).click();
  await expect(page.getByTestId("answer-count")).toHaveText(UPDATED);

  // The other maps come from the states' answers, never from the daily run.
  await page.evaluate(() =>
    localStorage.setItem(
      "regionally:local:counties:consensus:4",
      localStorage.getItem("regionally:local:states:consensus:4") ?? "",
    ),
  );
  await page.getByRole("button", { name: "Counties" }).click();
  await expect(page.getByTestId("answer-count")).toHaveText("From 1 answer");
});
