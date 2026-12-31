import { expect, test } from "@playwright/test";
import { openAdmin, seedStates } from "./accounts.ts";
import {
  onScreen,
  PLACES,
  pointCenter,
  pointCount,
  signInToPoints,
  view,
} from "./points-map.ts";
import { gesture } from "./touch.ts";

const SCREENSHOTS = "node_modules/.cache/regionally-e2e";

test("place, drag, pinch and pan the points by touch", async ({ page }) => {
  await signInToPoints(page, 4);
  const scroll = () => page.evaluate(() => Math.round(window.scrollY));
  const before = await scroll();

  // A tap on the land puts down a point.
  const kansas = await onScreen(page, ...PLACES.kansas);
  await gesture(page, [[kansas, kansas]], 1);
  expect(await pointCount(page)).toBe(1);

  // A finger landing near a point, not on it, still picks it up and drags it.
  const [pointX, pointY] = await pointCenter(page, 0);
  await gesture(page, [
    [
      [pointX + 15, pointY + 12],
      [pointX + 55, pointY + 12],
    ],
  ]);
  expect(await pointCount(page)).toBe(1);
  const [movedX] = await pointCenter(page, 0);
  expect(movedX).toBeGreaterThan(pointX + 30);

  // Two fingers zoom the map and add nothing.
  const [, , homeWidth] = await view(page);
  const box = await page.getByTestId("point-map").boundingBox();
  if (!box) throw new Error("no map");
  const at = (x: number, y: number): [number, number] => [
    box.x + box.width * x,
    box.y + box.height * y,
  ];
  await gesture(page, [
    [at(0.45, 0.5), at(0.3, 0.5)],
    [at(0.55, 0.5), at(0.7, 0.5)],
  ]);
  const [, , zoomedWidth] = await view(page);
  expect(zoomedWidth).toBeLessThan(homeWidth / 2);
  expect(await pointCount(page)).toBe(1);

  // One finger from off the land pans a closer view.
  await page.getByRole("button", { name: "Fit" }).click();
  const home = await view(page);
  await gesture(page, [[at(0.5, 0.03), at(0.5, 0.2)]]);
  expect(await view(page)).toEqual(home);
  await page.getByRole("button", { name: "Zoom in" }).click();
  const [closerX, closerY] = await view(page);
  await gesture(page, [[at(0.5, 0.03), at(0.5, 0.2)]]);
  const [pannedX, pannedY] = await view(page);
  expect(pannedY).toBeLessThan(closerY);
  expect(pannedX).toBeCloseTo(closerX);
  expect(await pointCount(page)).toBe(1);
  expect(await scroll()).toBe(before);
  await page.screenshot({ path: `${SCREENSHOTS}/points-phone.png` });
});

test("a phone on its side puts the point tools beside the map", async ({
  page,
}) => {
  await page.setViewportSize({ width: 667, height: 375 });
  await signInToPoints(page, 7);
  const map = page.getByTestId("point-map");
  const parts = [
    map,
    page.getByRole("button", { name: "Submit test" }),
    page.getByRole("button", { name: "Back" }),
    ...["Add", "Move", "Delete", "Undo", "Clear", "Fit"].map((name) =>
      page.getByRole("button", { name, exact: true }),
    ),
  ];
  for (const part of parts) await expect(part).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(
    375,
  );
  expect((await map.boundingBox())?.height ?? 0).toBeGreaterThan(300);
  await page.screenshot({ path: `${SCREENSHOTS}/points-phone-side.png` });
});

test("the consensus from two camps fits a phone", async ({ page }) => {
  await signInToPoints(page, 2);
  await seedStates(page);
  await page.reload();
  await openAdmin(page, "Points");
  await page.getByRole("button", { name: "Paint a test" }).click();
  await page.getByTestId("point-map").waitFor();
  const tap = async (x: number, y: number) => {
    const at = await onScreen(page, x, y);
    await gesture(page, [[at, at]], 1);
  };
  await tap(300, 250);
  await page.getByRole("button", { name: "Light blue" }).click();
  await tap(800, 250);
  await page.getByRole("button", { name: /^Orange/ }).click();
  await tap(...PLACES.alaska);
  await tap(...PLACES.hawaii);
  expect(await pointCount(page)).toBe(4);
  await page.screenshot({ path: `${SCREENSHOTS}/points-phone-painting.png` });

  await page.getByRole("button", { name: "Submit test" }).click();
  await expect(page.getByTestId("answer-count")).toHaveText(
    "From 30 answers and your test",
    { timeout: 120_000 },
  );
  await expect(page.getByTestId("agreement")).toBeVisible({
    timeout: 120_000,
  });
  await page.screenshot({
    path: `${SCREENSHOTS}/points-phone-results.png`,
    fullPage: true,
  });
});
