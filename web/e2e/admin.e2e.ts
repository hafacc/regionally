import { expect, type Page, test } from "@playwright/test";
import {
  GOOGLE_ID_KEY,
  googleIdDealt,
  type Input,
  openAdmin,
  paintTest,
  seedStates,
} from "./accounts.ts";
import { onScreen, PLACES } from "./points-map.ts";

const DRAFT = `${"0".repeat(25)}${"1".repeat(25)}`;

/** Each input: its title for 2 colors, and how to finish a test on it. */
const INPUTS: readonly {
  input: Input;
  heading: string;
  paint: (page: Page) => Promise<void>;
}[] = [
  {
    input: "States",
    heading: "Paint the states into 2 regions",
    paint: async (page) => {
      // Fifty clicks are tested elsewhere: take up an unfinished test.
      await page.getByRole("button", { name: "Back" }).click();
      await page.evaluate(
        (draft) =>
          localStorage.setItem(
            "regionally:test-draft:local-user:states",
            `2-${draft}`,
          ),
        DRAFT,
      );
      await page.getByRole("button", { name: "Paint a test" }).click();
      await expect(page.getByTestId("named")).toHaveCount(0);
    },
  },
  {
    input: "Counties",
    heading: "Brush the counties into 2 regions",
    paint: async (page) => {
      const box = await page.getByTestId("county-map").boundingBox();
      if (!box) throw new Error("no map");
      for (const [color, from] of [
        [/^Orange/, 0.3],
        [/^Light blue/, 0.6],
      ] as const) {
        await page.getByRole("button", { name: color }).click();
        await page.mouse.move(
          box.x + box.width * from,
          box.y + box.height * 0.45,
        );
        await page.mouse.down();
        await page.mouse.move(
          box.x + box.width * (from + 0.1),
          box.y + box.height * 0.45,
          { steps: 8 },
        );
        await page.mouse.up();
      }
      await page.getByRole("button", { name: "Fill the rest" }).click();
    },
  },
  {
    input: "Points",
    heading: "Color the map into 2 regions with points",
    paint: async (page) => {
      for (const [x, y] of [PLACES.kansas, PLACES.alaska, PLACES.hawaii]) {
        await page.mouse.click(...(await onScreen(page, x, y)));
      }
      await page.getByRole("button", { name: /^Light blue/ }).click();
      await page.mouse.click(...(await onScreen(page, ...PLACES.ohio)));
    },
  },
];

for (const { input, heading, paint } of INPUTS) {
  test(`an admin tests the ${input.toLowerCase()} with the states' answers, repaints and removes it`, async ({
    page,
  }) => {
    await paintTest(page, 2, input);
    await seedStates(page);
    await page.reload();
    await openAdmin(page, input);

    // The states' answers alone, until there is a test.
    const count = page.getByTestId("answer-count");
    const compare = page.getByTestId("compare-card");
    await expect(count).toHaveText("From 30 answers", { timeout: 120_000 });
    await expect(compare).toHaveCount(0);

    await page.getByRole("button", { name: "Paint a test" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
    await expect(page.getByText("until you submit")).toHaveCount(0);
    await paint(page);
    await page.getByRole("button", { name: "Submit test" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(count).toHaveText("From 30 answers and your test", {
      timeout: 120_000,
    });
    await expect(compare.getByText("Your test", { exact: true })).toBeVisible();
    await expect(compare).not.toContainText("saved");
    await expect(compare.getByTestId("agreement")).toBeVisible();
    await expect(page.getByRole("button", { name: /Share/ })).toHaveCount(0);
    await expect(page.locator("main")).not.toContainText(/loss|bits|0\.\d/i);
    await expect(page.getByText("How this works")).toHaveCount(0);

    // Kept over a reload, and apart from the answers.
    await page.reload();
    await openAdmin(page, input);
    await expect(count).toHaveText("From 30 answers and your test", {
      timeout: 120_000,
    });
    expect(
      await page.evaluate(() => ({
        answers: JSON.parse(
          localStorage.getItem("regionally:local:answers") ?? "[]",
        ).length,
        voters: localStorage.getItem("regionally:local:voters"),
      })),
    ).toEqual({ answers: 30, voters: null });

    // Counting it several times works the results out again, over a reload too.
    const counts = page.getByRole("group", { name: "Test counts as" });
    await expect(
      counts.getByRole("button", { name: "1", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await counts.getByRole("button", { name: "50", exact: true }).click();
    const countedOften = "From 30 answers and your test, counted 50 times";
    await expect(count).toHaveText(countedOften, { timeout: 120_000 });
    await page.reload();
    await openAdmin(page, input);
    await expect(count).toHaveText(countedOften, { timeout: 120_000 });

    // Repainting starts from the test; Back leaves it as it was.
    await page.getByRole("button", { name: "Repaint the test" }).click();
    await page.getByRole("button", { name: "Submit test" }).click();
    await expect(compare).toBeVisible();
    await page.getByRole("button", { name: "Repaint the test" }).click();
    await page.getByRole("button", { name: "Back" }).click();
    await expect(compare).toBeVisible();

    await page.getByRole("button", { name: "Remove the test" }).click();
    await expect(count).toHaveText("From 30 answers", { timeout: 120_000 });
    await expect(compare).toHaveCount(0);

    // The admin's own vote is still theirs to give.
    await page.getByRole("button", { name: "Close admin" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Paint the states into 2 regions",
    );
    await expect(page.getByTestId("painted")).toHaveText("0/50");
    await expect(
      page.getByRole("button", { name: /^Submit \d/ }),
    ).toBeVisible();
  });
}

test("an account paints with the same number of colors on every map", async ({
  page,
}) => {
  await paintTest(page, 5, "States");
  const title = page.getByRole("heading", { level: 1 });
  await expect(title).toHaveText("Paint the states into 5 regions");
  for (const [input, heading] of [
    ["Counties", "Brush the counties into 5 regions"],
    ["Points", "Color the map into 5 regions with points"],
  ] as const) {
    await page.getByRole("button", { name: input }).click();
    await page.getByRole("button", { name: "Paint a test" }).click();
    await expect(title).toHaveText(heading);
  }
  await page.getByRole("button", { name: "Close admin" }).click();
  await expect(title).toHaveText("Paint the states into 5 regions");
});

test("an admin picks how many colors a test has", async ({ page }) => {
  await paintTest(page, 3, "Points");
  const title = page.getByRole("heading", { level: 1 });
  const counts = page.getByRole("group", { name: "Regions" });
  const count = counts.locator("[aria-pressed=true]");
  const pick = (picked: string) =>
    counts.getByRole("button", { name: picked }).click();
  const map = page.getByTestId("point-map");
  await expect(count).toHaveText("3");
  for (const [place, color] of [
    [PLACES.kansas, /^Orange/],
    [PLACES.ohio, /^Light blue/],
    [PLACES.alaska, /^Green/],
  ] as const) {
    await page.getByRole("button", { name: color }).click();
    await page.mouse.click(...(await onScreen(page, place[0], place[1])));
  }

  // More colors change nothing; fewer clear what had the dropped ones, until undone.
  await pick("7");
  await expect(title).toHaveText("Color the map into 7 regions with points");
  await expect(map).toHaveAttribute("data-points", "3");
  await pick("2");
  await expect(title).toHaveText("Color the map into 2 regions with points");
  await expect(map).toHaveAttribute("data-points", "2");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(map).toHaveAttribute("data-points", "3");
  await expect(count).toHaveText("7");
  // Only undoing a change of the number changes it back.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(count).toHaveText("3");
  await expect(map).toHaveAttribute("data-points", "3");
  await pick("7");
  await page.mouse.click(...(await onScreen(page, ...PLACES.hawaii)));
  await expect(map).toHaveAttribute("data-points", "4");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(map).toHaveAttribute("data-points", "3");
  await expect(count).toHaveText("7");

  // Kept with the unfinished test.
  await page.reload();
  await openAdmin(page, "Points");
  await page.getByRole("button", { name: "Paint a test" }).click();
  await expect(count).toHaveText("7");

  // The states' own answers have at most 4 colors; the results take the test's 7.
  await seedStates(page);
  await page.evaluate(
    (test) => localStorage.setItem("regionally:test:local-user:states", test),
    `7-${"0123456".repeat(8).slice(0, 50)}`,
  );
  await page.reload();
  await openAdmin(page, "States");
  await expect(
    page.getByRole("heading", { name: "Best split into 7 regions" }),
  ).toBeVisible({ timeout: 120_000 });
  await expect(page.getByTestId("agreement")).toBeVisible();
  await page.getByRole("button", { name: "Repaint the test" }).click();
  await expect(count).toHaveText("7");
  await pick("4");
  await expect(title).toHaveText("Paint the states into 4 regions");
  await expect(page.getByRole("button", { name: /^Orange/ })).toContainText(
    "8",
  );
  await page.getByRole("button", { name: "Submit test" }).click();
  await expect(page.getByTestId("missing")).toHaveText(
    "Paint 21 more states to submit.",
  );
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(count).toHaveText("7");
  // A stroke before a change that clears nothing comes back after it.
  await page.getByRole("button", { name: "Clear" }).click();
  await pick("4");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(count).toHaveText("7");
  await expect(page.getByRole("button", { name: /^Pink/ })).toContainText("0");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(count).toHaveText("7");
  await expect(page.getByRole("button", { name: /^Pink/ })).toContainText("7");

  // The counties the same, from the number dealt.
  await page.getByRole("button", { name: "Counties" }).click();
  await page.getByRole("button", { name: "Paint a test" }).click();
  await expect(count).toHaveText("3");
  await pick("6");
  await expect(title).toHaveText("Brush the counties into 6 regions");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(count).toHaveText("3");

  // A vote has the number dealt.
  await page.getByRole("button", { name: "Close admin" }).click();
  await expect(title).toHaveText("Paint the states into 3 regions");
  await expect(counts).toHaveCount(0);
});

test("nobody else sees the admin page or another map", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText(/count(y|ies)|points/i)).toHaveCount(0);
  await page.evaluate(
    ([idKey, googleId]) => localStorage.setItem(idKey, googleId),
    [GOOGLE_ID_KEY, googleIdDealt(2)],
  );
  await page.getByRole("button", { name: "Sign in with Google" }).click();
  await expect(page.getByTestId("painted")).toBeVisible();
  await expect(page.getByText(/count(y|ies)|points/i)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Admin" })).toHaveCount(0);
  await expect(page.locator("header a")).toHaveCount(1);
  for (const path of ["/counties/", "/points/"]) {
    await page.goto(path);
    await expect(page.getByTestId("county-map")).toHaveCount(0);
    await expect(page.getByTestId("point-map")).toHaveCount(0);
  }
});

for (const input of ["States", "Counties", "Points"] as const) {
  test(`painting the ${input.toLowerCase()} fits a desktop window without scrolling`, async ({
    page,
  }) => {
    await paintTest(page, 3, input);
    const map = page.getByRole("application");
    const inputs = page.getByRole("group", { name: "Input" });
    await expect(map).toBeVisible();
    for (const height of [900, 800]) {
      await page.setViewportSize({ width: 1440, height });
      for (const count of ["2", "7"]) {
        await page
          .getByRole("group", { name: "Regions" })
          .getByRole("button", { name: count })
          .click();
        await expect(
          page.getByRole("toolbar", { name: "Colors" }).getByRole("button"),
        ).toHaveCount(Number(count));
        const buttons = await page.locator("main button:visible").all();
        for (const button of buttons) {
          await expect(button).toBeInViewport({ ratio: 1 });
        }
        expect(
          await page.evaluate(() => document.documentElement.scrollHeight),
        ).toBe(height);
        // As wide as the page's column, with the tools near the bottom.
        const box = await map.boundingBox();
        const column = await page.locator("main").boundingBox();
        expect(box?.width).toBe(column?.width);
        expect(box?.height ?? 0).toBeGreaterThan(height * 0.6);
      }
    }
    // Starting left the choice of input where it was.
    const before = await inputs.boundingBox();
    await page.getByRole("button", { name: "Back" }).click();
    expect(await inputs.boundingBox()).toEqual(before);

    // A window too short for a map scrolls.
    await page.getByRole("button", { name: "Paint a test" }).click();
    await page.setViewportSize({ width: 1440, height: 500 });
    await expect.poll(async () => (await map.boundingBox())?.height).toBe(320);
  });
}
