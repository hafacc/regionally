import { expect, type Page, test } from "@playwright/test";
import { openAdmin, paintTest, seedStates } from "./accounts.ts";

const SCREENSHOTS = "node_modules/.cache/regionally-e2e";

/** Start a test on the counties as an admin dealt `colors` colors. */
async function signIn(page: Page, colors: number): Promise<void> {
  await paintTest(page, colors, "Counties");
  await expect(page.getByTestId("county-map")).toBeVisible();
}

/** Counties painted so far. */
async function painted(page: Page): Promise<number> {
  return Number(
    await page.getByTestId("county-map").getAttribute("data-painted"),
  );
}

/** Drag the mouse across the map between two points given as shares of its box. */
async function brush(
  page: Page,
  from: [number, number],
  to: [number, number],
): Promise<void> {
  const box = await page.getByTestId("county-map").boundingBox();
  if (!box) throw new Error("no map");
  const at = ([x, y]: [number, number]): [number, number] => [
    box.x + box.width * x,
    box.y + box.height * y,
  ];
  await page.mouse.move(...at(from));
  await page.mouse.down();
  await page.mouse.move(...at(to), { steps: 12 });
  await page.mouse.up();
}

test("brush the counties, fill the rest and submit a test", async ({
  page,
}) => {
  await signIn(page, 2);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Brush the counties into 2 regions",
  );

  // Nothing painted: Submit says what's missing, and there is nothing to
  // fill from.
  const submit = page.getByRole("button", { name: "Submit test" });
  const fillRest = page.getByRole("button", { name: "Fill the rest" });
  await expect(fillRest).toBeDisabled();
  await submit.click();
  await expect(page.getByTestId("missing")).toHaveText(
    "Paint with all 2 colors to submit.",
  );

  // A stroke with the mouse paints a band of counties and names the one under
  // the pointer.
  await brush(page, [0.3, 0.45], [0.45, 0.45]);
  const first = await painted(page);
  expect(first).toBeGreaterThan(10);
  await expect(page.getByTestId("named")).toContainText("Orange");
  await submit.click();
  await expect(page.getByTestId("missing")).toHaveText(
    /^Paint [\d,]+ more counties and use 1 more color to submit\. Fill the rest paints the counties left with the nearest color\.$/,
  );

  // A bigger brush paints more for the same stroke; Undo takes it back.
  await page.getByRole("button", { name: /^Light blue/ }).click();
  await page.getByRole("button", { name: "Large brush" }).click();
  await brush(page, [0.6, 0.45], [0.75, 0.45]);
  const second = (await painted(page)) - first;
  expect(second).toBeGreaterThan(first);
  await page.getByRole("button", { name: "Undo" }).click();
  expect(await painted(page)).toBe(first);
  await page.getByRole("button", { name: "Small brush" }).click();
  await brush(page, [0.6, 0.45], [0.75, 0.45]);
  expect(await painted(page)).toBeLessThan(first + second);

  // Erase takes counties back to unpainted.
  const beforeErase = await painted(page);
  await page.getByRole("button", { name: "Erase" }).click();
  await brush(page, [0.7, 0.45], [0.75, 0.45]);
  expect(await painted(page)).toBeLessThan(beforeErase);
  await page.getByRole("button", { name: "Paint", exact: true }).click();

  // The wheel zooms the map in.
  const map = page.getByTestId("county-map");
  const homeWidth = Number(
    (await map.getAttribute("data-view"))?.split(" ")[2],
  );
  await map.hover();
  await page.mouse.wheel(0, -100);
  await expect
    .poll(async () =>
      Number((await map.getAttribute("data-view"))?.split(" ")[2]),
    )
    .toBeLessThan(homeWidth);
  await page.getByRole("button", { name: "Fit" }).click();
  await page.screenshot({ path: `${SCREENSHOTS}/counties-painting.png` });

  // The draft survives a reload.
  const kept = await painted(page);
  await seedStates(page);
  await page.reload();
  await openAdmin(page, "Counties");
  await page.getByRole("button", { name: "Paint a test" }).click();
  await expect(page.getByTestId("county-map")).toBeVisible();
  expect(await painted(page)).toBe(kept);

  // Submit needs every county painted; Fill the rest paints them in one step
  // that Undo takes back.
  await submit.click();
  await expect(page.getByTestId("missing")).toHaveText(
    /^Paint [\d,]+ more counties to submit\. Fill the rest/,
  );
  await fillRest.click();
  expect(await painted(page)).toBe(3142);
  await expect(fillRest).toBeDisabled();
  await page.getByRole("button", { name: "Undo" }).click();
  expect(await painted(page)).toBe(kept);
  await fillRest.click();
  expect(await painted(page)).toBe(3142);

  // The test goes in with the states' answers, only on this device.
  await submit.click();
  await expect(page.getByTestId("answer-count")).toHaveText(
    "From 30 answers and your test",
  );
  await expect(
    page.getByTestId("compare-card").getByText("Your test", { exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId("agreement")).toHaveText(
    /^Your test agrees with the consensus on [\d,]+ of 3,142 counties\.$/,
  );
  await page.screenshot({
    path: `${SCREENSHOTS}/counties-test.png`,
    fullPage: true,
  });
  const stored = await page.evaluate(() => ({
    test: localStorage.getItem("regionally:test:local-user:counties"),
    draft: localStorage.getItem("regionally:test-draft:local-user:counties"),
    answers: localStorage.getItem("regionally:local:counties:answers"),
    states: JSON.parse(localStorage.getItem("regionally:local:answers") ?? "[]")
      .length,
  }));
  expect(stored.test).toMatch(/^2-[01]{3142}$/);
  expect(stored).toMatchObject({ draft: null, answers: null, states: 30 });
});

test("a mouse drag from off the land pans the counties", async ({ page }) => {
  await signIn(page, 2);
  const map = page.getByTestId("county-map");
  const view = async (): Promise<number[]> =>
    ((await map.getAttribute("data-view")) ?? "").split(" ").map(Number);

  // Dragged from the sea across the land, the whole map stays put, and a
  // closer view of it moves, instead of painting.
  const home = await view();
  const [, homeY] = home;
  await brush(page, [0.7, 0.03], [0.7, 0.3]);
  expect(await view()).toEqual(home);
  await page.getByRole("button", { name: "Zoom in" }).click();
  const [zoomedX, zoomedY, zoomedWidth] = await view();
  await brush(page, [0.8, 0.98], [0.6, 0.5]);
  const [pannedX, pannedY, pannedWidth] = await view();
  expect(pannedX).toBeGreaterThan(zoomedX);
  expect(pannedY).toBeGreaterThan(zoomedY);
  expect(pannedWidth).toBeCloseTo(zoomedWidth);
  expect(await painted(page)).toBe(0);

  // A drag that starts on the land still paints.
  await page.getByRole("button", { name: "Fit" }).click();
  await brush(page, [0.4, 0.5], [0.6, 0.5]);
  expect(await painted(page)).toBeGreaterThan(10);
  expect((await view())[1]).toBeCloseTo(homeY);
});

/** The screen place `pixels` west of the Oregon coast, wherever the view is. */
async function offCoast(page: Page, pixels: number): Promise<[number, number]> {
  const map = page.getByTestId("county-map");
  const box = await map.boundingBox();
  const view = (await map.getAttribute("data-view"))?.split(" ").map(Number);
  if (!box || !view) throw new Error("no map");
  const [left, top, width] = view;
  const scale = box.width / width;
  return [box.x + (21.5 - left) * scale - pixels, box.y + (220 - top) * scale];
}

test("the brush paints from off the coast for as long as it reaches it", async ({
  page,
}) => {
  await signIn(page, 2);
  const map = page.getByTestId("county-map");
  const outline = page.getByTestId("brush");
  const undo = page.getByRole("button", { name: "Undo" });
  // Chosen by keyboard, so the pointer stays where it is.
  const choose = async (name: string): Promise<void> => {
    await page.getByRole("button", { name, exact: true }).focus();
    await page.keyboard.press("Enter");
  };

  // The medium brush reaches 18 pixels, whatever the zoom.
  for (const cursorOff of ["default", "grab"]) {
    await page.mouse.move(...(await offCoast(page, 12)));
    await expect(outline).toBeVisible();
    await expect(map).toHaveCSS("cursor", "none");
    await page.mouse.down();
    await page.mouse.up();
    expect(await painted(page)).toBeGreaterThan(0);
    await choose("Erase");
    await expect(outline).toBeVisible();
    await page.mouse.down();
    await page.mouse.up();
    expect(await painted(page)).toBe(0);

    const before = await map.getAttribute("data-view");
    const [farX, farY] = await offCoast(page, 30);
    await page.mouse.move(farX, farY);
    await expect(outline).toHaveCount(0);
    await expect(map).toHaveCSS("cursor", cursorOff);
    await choose("Paint");
    await expect(outline).toHaveCount(0);
    await page.mouse.down();
    await page.mouse.move(farX + 200, farY + 40, { steps: 8 });
    await expect(outline).toHaveCount(0);
    await page.mouse.up();
    expect(await painted(page)).toBe(0);
    if (cursorOff === "default") {
      expect(await map.getAttribute("data-view")).toBe(before);
      await page.mouse.move(...(await offCoast(page, 0)));
      await page.mouse.wheel(0, -100);
      await expect(map).not.toHaveAttribute("data-view", before ?? "");
    } else {
      expect(await map.getAttribute("data-view")).not.toBe(before);
    }
  }

  // The size alone decides, even while the pointer is still.
  await page.getByRole("button", { name: "Fit" }).click();
  await page.mouse.move(...(await offCoast(page, 30)));
  await choose("Large brush");
  await expect(outline).toBeVisible();
  await choose("Move");
  await expect(outline).toHaveCount(0);
  await choose("Paint");
  await page.mouse.down();
  await page.mouse.up();
  expect(await painted(page)).toBeGreaterThan(0);
  await undo.click();
  await page.mouse.move(...(await offCoast(page, 12)));
  await choose("Small brush");
  await expect(outline).toHaveCount(0);
  await page.mouse.down();
  await page.mouse.up();
  expect(await painted(page)).toBe(0);

  // A stroke that leaves the coast is still one when it comes back.
  await choose("Medium brush");
  await page.mouse.down();
  const first = await painted(page);
  await page.mouse.move(...(await offCoast(page, 60)), { steps: 8 });
  await expect(outline).toBeVisible();
  await page.mouse.move(...(await offCoast(page, -100)), { steps: 8 });
  await page.mouse.up();
  expect(await painted(page)).toBeGreaterThan(first);
  await undo.click();
  expect(await painted(page)).toBe(0);
});

test("the county options work out the test with the states' answers", async ({
  page,
}) => {
  await signIn(page, 2);
  await seedStates(page);
  await page.evaluate(() =>
    localStorage.setItem(
      "regionally:test:local-user:counties",
      `2-${"0".repeat(1571)}${"1".repeat(1571)}`,
    ),
  );
  await page.reload();
  await openAdmin(page, "Counties");
  const ways = page.getByTestId("ways").getByRole("button");
  const settled = async (): Promise<void> => {
    await expect(page.locator("[aria-busy=true]")).toHaveCount(0, {
      timeout: 120_000,
    });
    await expect(ways.first()).toBeVisible();
    await expect(page.getByTestId("answer-count")).toHaveText(
      "From 30 answers and your test",
    );
  };
  await settled();
  for (const [group, before, after] of [
    ["Method", "Exact", "Fast"],
    ["County moves", "Nearby only", "Anywhere"],
    ["Small regions", "Count more", "Count the same"],
    ["Region size by", "Land area", "Population"],
  ]) {
    const choice = page.getByRole("group", { name: group });
    const chosen = choice.getByRole("button", { name: after });
    await expect(choice.getByRole("button", { name: before })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await chosen.click();
    await expect(chosen).toHaveAttribute("aria-pressed", "true");
    await settled();
  }
});
