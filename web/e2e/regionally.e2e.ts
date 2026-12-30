import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { GOOGLE_ID_KEY, googleIdDealt } from "./accounts.ts";

const SCREENSHOTS = "node_modules/.cache/regionally-e2e";

/** The local backend's one account and its keys, as `local-backend.ts`. */
const LOCAL_UID = "local-user";
const DRAFT_KEY = `regionally:draft:${LOCAL_UID}:states`;
const OWN_ANSWER_KEY = `regionally:answer:${LOCAL_UID}:states`;

function piece(page: Page, index: number) {
  return page.locator(`path[data-index="${index}"]`);
}

/**
 * Click a point that is on the piece itself (its box's center can be a
 * neighbor's, as for Maryland or Michigan): the one nearest the middle of
 * the piece's own points that the page reports as the piece.
 */
async function clickPiece(page: Page, index: number): Promise<void> {
  const point = await piece(page, index).evaluate((element) => {
    const path = element as SVGPathElement;
    path.scrollIntoView({ block: "center", inline: "center" });
    const matrix = path.getScreenCTM();
    if (!matrix) throw new Error("map not laid out");
    const box = path.getBBox();
    const inside: DOMPoint[] = [];
    for (let row = 0; row <= 20; row++) {
      for (let column = 0; column <= 20; column++) {
        const candidate = new DOMPoint(
          box.x + (box.width * column) / 20,
          box.y + (box.height * row) / 20,
        );
        if (path.isPointInFill(candidate)) inside.push(candidate);
      }
    }
    const middleX = inside.reduce((sum, at) => sum + at.x, 0) / inside.length;
    const middleY = inside.reduce((sum, at) => sum + at.y, 0) / inside.length;
    inside.sort(
      (left, right) =>
        Math.hypot(left.x - middleX, left.y - middleY) -
        Math.hypot(right.x - middleX, right.y - middleY),
    );
    for (const candidate of inside) {
      const onScreen = candidate.matrixTransform(matrix);
      if (document.elementFromPoint(onScreen.x, onScreen.y) === path) {
        return { x: onScreen.x, y: onScreen.y };
      }
    }
    throw new Error("no point on the piece to click");
  });
  await page.mouse.click(point.x, point.y);
}

/** DC's center in the atlas's projected coordinates. */
const DC_CENTER = { x: 827.8, y: 267.3 };

async function clickMapPoint(
  page: Page,
  point: { x: number; y: number },
): Promise<void> {
  const screen = await page
    .locator("svg[role=application]")
    .evaluate((svg, { x, y }) => {
      svg.scrollIntoView({ block: "center" });
      const matrix = (svg as SVGSVGElement).getScreenCTM();
      if (!matrix) throw new Error("map not laid out");
      const onScreen = new DOMPoint(x, y).matrixTransform(matrix);
      return { x: onScreen.x, y: onScreen.y };
    }, point);
  await page.mouse.click(screen.x, screen.y);
}

function colorButton(page: Page, name: string) {
  return page
    .getByRole("toolbar", { name: "Colors" })
    .getByRole("button", { name: new RegExp(`^${name} \\d`) });
}

test("sign in, paint, submit once, see results, then admin", async ({
  page,
}) => {
  const seeded = execFileSync("bun", [
    fileURLToPath(new URL("camps.ts", import.meta.url)),
  ]).toString();

  // Landing: a blurb and Google sign-in, nothing else to pick.
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const signIn = page.getByRole("button", { name: "Sign in with Google" });
  await expect(signIn).toBeEnabled();
  await expect(page.locator("select")).toHaveCount(0);
  await expect(page.getByRole("img")).toBeVisible();
  await page.screenshot({ path: `${SCREENSHOTS}/landing-desktop.png` });

  // Thirty other people have answered; this account is dealt 3 colors.
  await page.evaluate(
    ([answers, idKey, googleId]) => {
      localStorage.setItem("regionally:local:answers", answers);
      localStorage.setItem(
        "regionally:local:voters",
        JSON.stringify(Array.from({ length: 30 }, (_, index) => `p${index}`)),
      );
      localStorage.setItem(idKey, googleId);
    },
    [seeded, GOOGLE_ID_KEY, googleIdDealt(3)],
  );
  await signIn.click();

  // Painting: the dealt colors, and no way to pick another number.
  await expect(
    page.getByRole("heading", {
      name: "Paint the states into 3 regions",
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("toolbar", { name: "Colors" }).getByRole("button"),
  ).toHaveText(["Orange 0", "Light blue 0", "Green 0"]);
  await expect(page.getByRole("group", { name: /colors/i })).toHaveCount(0);
  await expect(page.locator("select")).toHaveCount(0);
  await expect(page.getByTestId("painted")).toHaveText("0/50");

  // A click paints only the state under it; a click on DC paints Maryland
  // (index 19).
  await colorButton(page, "Green").click();
  for (const index of [0, 1, 2, 3]) await clickPiece(page, index);
  await clickMapPoint(page, DC_CENTER);
  await expect(piece(page, 19)).toHaveAttribute(
    "style",
    (await piece(page, 0).getAttribute("style")) ?? "",
  );
  await expect(colorButton(page, "Green")).toHaveText("Green 5");

  // The last state painted is named and outlined.
  await expect(page.getByTestId("named")).toContainText("Maryland · Green");

  // Submit with states unpainted blinks exactly those, says how many, and
  // asks nothing.
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByRole("button", { name: "Submit" }).click();
  await expect(page.locator("path.flash-unpainted")).toHaveCount(45);
  await expect(page.getByTestId("missing")).toHaveText(
    "Paint 45 more states and use 2 more colors to submit.",
  );
  await expect(page.locator("button.flash-unused")).toHaveCount(2);
  await expect(
    page.getByRole("dialog", { name: "Submit for good?" }),
  ).toBeHidden();
  await expect(piece(page, 0)).not.toHaveClass(/flash-unpainted/);
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${SCREENSHOTS}/painting-flash-desktop.png` });
  await expect(page.locator("path.flash-unpainted")).toHaveCount(0);

  // The draft survives a reload.
  await page.reload();
  await expect(page.getByTestId("painted")).toHaveText("5/50");
  await page.evaluate((draftKey) => {
    localStorage.setItem(
      draftKey,
      "0".repeat(20) + "1".repeat(20) + "2".repeat(10),
    );
  }, DRAFT_KEY);
  await page.reload();
  await expect(page.getByTestId("painted")).toHaveText("50/50");
  await page.screenshot({ path: `${SCREENSHOTS}/painting-desktop.png` });

  // Submitting asks first; Keep painting saves nothing.
  const dialog = page.getByRole("dialog", { name: "Submit for good?" });
  await page.getByRole("button", { name: "Submit" }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Keep painting" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: "Submit" })).toBeVisible();
  await page.getByRole("button", { name: "Submit" }).click();
  await dialog.getByRole("button", { name: "Submit for good" }).click();

  // Results, on the same page: the exact method only, with a choice of how
  // many groups, opening on the number of colors dealt.
  await expect(
    page.getByRole("heading", { name: "The consensus regions" }),
  ).toBeVisible();
  await expect(page.getByTestId("answer-count")).toHaveText("From 31 answers");
  await expect(
    page.getByRole("heading", { name: "Best split into 3 regions" }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("group", { name: "Regions" })
      .getByRole("button", { name: "3", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");

  // Their own map beside the consensus, in their colors.
  const compare = page.getByTestId("compare-card");
  await expect(compare.getByRole("img")).toHaveCount(2);
  await expect(compare.getByTestId("agreement")).toHaveText(
    /^Your map agrees with the consensus on \d+ of 50 states\./,
  );
  await expect(
    page.getByText("Colors are only labels. Each split takes"),
  ).toBeVisible();
  await page.screenshot({
    path: `${SCREENSHOTS}/compare-desktop.png`,
    fullPage: true,
  });
  await expect(page.getByRole("group", { name: "Method" })).toHaveCount(0);
  await expect(
    page.getByRole("group", { name: "Near-identical splits" }),
  ).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Region size by" })).toHaveCount(
    0,
  );
  await page
    .getByRole("group", { name: "Regions" })
    .getByRole("button", { name: "2", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Best split into 2 regions" }),
  ).toBeVisible();
  const ways = page.getByTestId("ways").getByRole("button");
  await expect(ways.first()).toHaveAttribute("aria-pressed", "true");
  expect(await ways.count()).toBeGreaterThan(1);
  expect(await ways.count()).toBeLessThanOrEqual(10);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `${SCREENSHOTS}/results-desktop.png` });
  await ways.nth(1).click();
  await expect(
    page.getByRole("heading", { name: "Option 2 for 2 regions" }),
  ).toBeVisible();

  // One answer per account, and no draft left behind.
  const stored = await page.evaluate((draftKey) => {
    const answers = JSON.parse(
      localStorage.getItem("regionally:local:answers") ?? "[]",
    );
    return {
      count: answers.length,
      last: answers.at(-1),
      draft: localStorage.getItem(draftKey),
    };
  }, DRAFT_KEY);
  expect(stored.count).toBe(31);
  expect(Object.keys(stored.last).sort()).toEqual([
    "assignment",
    "colorCount",
    "day",
    "id",
  ]);
  expect(stored.last.id).toBe("31");
  expect(stored.draft).toBeNull();

  // Later visits go straight to the results, with no way to admin, behind a
  // splash that lifts only once the results are worked out.
  await page.reload();
  await expect(page.getByTestId("splash")).toBeHidden();
  await expect(
    page.getByTestId("ways").getByRole("button").first(),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "The consensus regions" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Admin" })).toHaveCount(0);
  await expect(compare.getByTestId("agreement")).toBeVisible();

  // The map is kept only on the device it was painted on: without it, the
  // results are the consensus alone.
  await page.evaluate((key) => localStorage.removeItem(key), OWN_ANSWER_KEY);
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Best split into 4 regions" }),
  ).toBeVisible();
  await expect(compare).toHaveCount(0);

  // An admin gets the admin view: every answer, and the extra controls.
  await page.evaluate((uid) => {
    localStorage.setItem("regionally:local:admins", JSON.stringify([uid]));
  }, LOCAL_UID);
  await page.reload();
  await page.getByRole("button", { name: "Admin" }).click();
  await expect(page.getByTestId("submission-count")).toHaveText("31 answers");
  await page.getByRole("button", { name: "Fast" }).click();
  await page.getByRole("button", { name: "Population" }).click();
  await expect(
    page.getByRole("heading", { name: "Best split into 4 regions" }),
  ).toBeVisible();
  // Grouping near-identical splits never adds cards.
  const cards = page.getByTestId("ways").getByRole("button");
  await page.getByRole("button", { name: "Exact" }).click();
  await expect(page.locator("[aria-busy=true]")).toHaveCount(0);
  const apart = await cards.count();
  await page.getByRole("button", { name: "Grouped" }).click();
  await expect(page.locator("[aria-busy=true]")).toHaveCount(0);
  expect(await cards.count()).toBeLessThanOrEqual(apart);
  await expect(cards.first()).toBeVisible();
  await page.screenshot({
    path: `${SCREENSHOTS}/admin-grouped-desktop.png`,
    fullPage: true,
  });
  // No score is shown.
  await expect(page.locator("main")).not.toContainText(/loss|bits|0\.\d/i);
  await page.getByRole("button", { name: "All answers" }).click();
  const submissions = page.getByTestId("submissions").locator("li");
  await expect(submissions).toHaveCount(31);
  await expect(submissions.first()).toContainText("3 colors");
  await page.screenshot({ path: `${SCREENSHOTS}/admin-desktop.png` });
  await page.getByRole("button", { name: "Close admin" }).click();
  await expect(
    page.getByRole("heading", { name: "The consensus regions" }),
  ).toBeVisible();

  // Signing out goes back to the start.
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(
    page.getByRole("button", { name: "Sign in with Google" }),
  ).toBeVisible();
});

/** A map with 3 colors, as the device keeps it. */
const THREE_REGIONS = `3-${"0".repeat(20)}${"1".repeat(20)}${"2".repeat(10)}`;

/**
 * Sign in as someone who has answered, on this device, with
 * `THREE_REGIONS`, among the seeded two-camp answers.
 */
async function seedAnswered(page: Page): Promise<void> {
  const seeded = JSON.parse(
    execFileSync("bun", [
      fileURLToPath(new URL("camps.ts", import.meta.url)),
    ]).toString(),
  );
  const assignment = THREE_REGIONS.slice(2);
  await page.goto("/");
  await page.evaluate(
    ([answers, ownKey, code]) => {
      localStorage.setItem("regionally:local:answers", answers);
      localStorage.setItem(
        "regionally:local:voters",
        JSON.stringify(["local-user"]),
      );
      localStorage.setItem("regionally:local:account", "local-user");
      localStorage.setItem(ownKey, code);
    },
    [
      JSON.stringify([
        ...seeded,
        {
          id: String(seeded.length + 1),
          colorCount: 3,
          assignment,
          day: Date.UTC(2026, 10, 30),
        },
      ]),
      OWN_ANSWER_KEY,
      THREE_REGIONS,
    ],
  );
  await page.reload();
  await expect(
    page.getByTestId("compare-card").getByTestId("agreement"),
  ).toBeVisible();
}

test("a vote that can't be checked says so instead of asking for another", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const getItem = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      if (key === "regionally:local:voters" && !("online" in window))
        throw new Error("offline");
      else return getItem.call(this, key);
    };
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Sign in with Google" }).click();
  await expect(page.getByRole("alert")).toHaveText(
    "Couldn't reach the server to check whether you've answered.",
  );
  await expect(page.getByTestId("painted")).toHaveCount(0);
  await page.evaluate(() => Object.assign(window, { online: true }));
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByTestId("painted")).toHaveText("0/50");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

for (const [which, saved] of [
  ["whose reply was lost is kept", true],
  ["after another from this account is turned down", false],
] as const) {
  test(`an answer ${which}`, async ({ page }) => {
    const painted = "0".repeat(20) + "1".repeat(20) + "2".repeat(10);
    await page.goto("/");
    await page.evaluate(
      ([idKey, googleId, draftKey, draft]) => {
        localStorage.setItem(idKey, googleId);
        localStorage.setItem(draftKey, draft);
      },
      [GOOGLE_ID_KEY, googleIdDealt(3), DRAFT_KEY, painted],
    );
    await page.getByRole("button", { name: "Sign in with Google" }).click();
    await expect(page.getByTestId("painted")).toHaveText("50/50");
    // Saved behind this page's back: this very answer, or an earlier one.
    await page.evaluate(
      ([uid, assignment]) => {
        localStorage.setItem("regionally:local:voters", JSON.stringify([uid]));
        localStorage.setItem(
          "regionally:local:answers",
          JSON.stringify([{ id: "1", colorCount: 3, assignment, day: 0 }]),
        );
      },
      [LOCAL_UID, saved ? painted : painted.split("").reverse().join("")],
    );
    await page.getByRole("button", { name: "Submit" }).click();
    await page.getByRole("button", { name: "Submit for good" }).click();
    await expect(
      page.getByRole("heading", { name: "The consensus regions" }),
    ).toBeVisible();
    if (saved) {
      await expect(page.getByTestId("agreement")).toHaveText(
        "Your map matches the consensus on all 50 states.",
      );
      await expect(page.getByRole("alert")).toHaveCount(0);
    } else {
      await expect(page.getByRole("alert")).toHaveText(
        "This account has already submitted an answer, so this one wasn't saved.",
      );
      await expect(page.getByTestId("own-map-note")).toBeVisible();
    }
  });
}

test("someone who answered elsewhere is told why their map isn't here", async ({
  page,
}) => {
  const note = page.getByTestId("own-map-note");
  const missing =
    "Answers are saved anonymously, so we can't look up which one is yours. To see your map, open this page in the browser you answered from.";
  // Every note shown as the page loads, so one that only flashes counts.
  await page.addInitScript(() => {
    const notes: string[] = [];
    Object.assign(window, { notes });
    new MutationObserver(() => {
      const text = document
        .querySelector("[data-testid=own-map-note]")
        ?.textContent?.trim();
      if (text) notes.push(text);
    }).observe(document, { childList: true, subtree: true });
  });
  const notesShown = () =>
    page.evaluate(() => (window as unknown as { notes: string[] }).notes);
  await seedAnswered(page);
  expect(await notesShown()).toEqual([]);

  await page.evaluate((key) => localStorage.removeItem(key), OWN_ANSWER_KEY);
  await page.reload();
  await expect(note).toHaveText(missing);
  await expect(
    page.getByRole("heading", { name: /^Best split into/ }),
  ).toBeVisible();
  await expect(page.getByTestId("compare-card")).toHaveCount(0);
});

test("a mouse drag from off the states pans the map", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(
    ([idKey, googleId]) => localStorage.setItem(idKey, googleId),
    [GOOGLE_ID_KEY, googleIdDealt(3)],
  );
  await page.getByRole("button", { name: "Sign in with Google" }).click();
  const map = page.locator("svg[role=application]");
  await expect(map).toBeVisible();
  const box = await map.boundingBox();
  if (!box) throw new Error("no map");
  const at = (x: number, y: number): [number, number] => [
    box.x + box.width * x,
    box.y + box.height * y,
  ];
  const viewBox = async (): Promise<number[]> =>
    ((await map.getAttribute("viewBox")) ?? "").split(" ").map(Number);
  // In the Gulf of Mexico.
  const seaAt = async (): Promise<[number, number]> => {
    const [left, top, width] = await viewBox();
    const scale = box.width / width;
    return [box.x + (660 - left) * scale, box.y + (535 - top) * scale];
  };
  const dragFromSea = async (): Promise<void> => {
    const [seaX, seaY] = await seaAt();
    expect(
      await page.evaluate(
        ([x, y]) => document.elementFromPoint(x, y)?.hasAttribute("data-index"),
        [seaX, seaY],
      ),
    ).toBe(false);
    await page.mouse.move(seaX, seaY);
    await page.mouse.down();
    await page.mouse.move(seaX, seaY - 200, { steps: 12 });
    await page.mouse.up();
  };

  // The whole map has nowhere to go.
  await expect(map).toHaveClass(/cursor-crosshair/);
  const home = await viewBox();
  await dragFromSea();
  await expect(map).toHaveClass(/cursor-default/);
  expect(await viewBox()).toEqual(home);

  // Closer, a drag up across the states moves the map instead of painting,
  // as far as the map goes.
  await page.mouse.move(...at(0.5, 0.5));
  await page.mouse.wheel(0, -100);
  await expect.poll(async () => (await viewBox())[2]).toBeLessThan(home[2]);
  const [zoomedX, zoomedY, zoomedWidth] = await viewBox();
  await dragFromSea();
  await expect(map).toHaveClass(/cursor-grab/);
  const [movedX, movedY, movedWidth, movedHeight] = await viewBox();
  expect(movedY).toBeGreaterThan(zoomedY);
  expect(movedY + movedHeight).toBeCloseTo(home[1] + home[3]);
  expect(movedX).toBeCloseTo(zoomedX);
  expect(movedWidth).toBeCloseTo(zoomedWidth);
  await expect(page.getByTestId("painted")).toHaveText("0/50");

  // A drag that starts on a state still paints.
  await page.getByRole("button", { name: "Fit" }).click();
  await page.mouse.move(...at(0.5, 0.5));
  await expect(map).toHaveClass(/cursor-crosshair/);
  await page.mouse.down();
  await page.mouse.move(...at(0.6, 0.5), { steps: 12 });
  await page.mouse.up();
  await expect(page.getByTestId("painted")).not.toHaveText("0/50");
  expect((await viewBox())[1]).toBeCloseTo(home[1]);
});
