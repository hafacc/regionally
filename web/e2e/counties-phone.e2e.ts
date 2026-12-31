import { expect, type Page, test } from "@playwright/test";
import { paintTest } from "./accounts.ts";
import { gesture, type Point } from "./touch.ts";

const SCREENSHOTS = "node_modules/.cache/regionally-e2e";

/** Start a test on the counties as an admin dealt `colors` colors. */
async function signIn(page: Page, colors = 4): Promise<void> {
  await paintTest(page, colors, "Counties");
  await expect(page.getByTestId("county-map")).toBeVisible();
}

async function painted(page: Page): Promise<number> {
  return Number(
    await page.getByTestId("county-map").getAttribute("data-painted"),
  );
}

async function view(page: Page): Promise<number[]> {
  const value = await page.getByTestId("county-map").getAttribute("data-view");
  return (value ?? "").split(" ").map(Number);
}

/** The page's scroll and pinch zoom, which touches on the map must not move. */
function pageView(page: Page) {
  return page.evaluate(() => ({
    scrollY: Math.round(window.scrollY),
    scale: window.visualViewport?.scale ?? 1,
  }));
}

test("brush, pinch and pan the counties by touch", async ({ page }) => {
  await signIn(page);
  const box = await page.getByTestId("county-map").boundingBox();
  if (!box) throw new Error("no map");
  const at = (x: number, y: number): Point => [
    box.x + box.width * x,
    box.y + box.height * y,
  ];
  const before = await pageView(page);

  // One finger brushes.
  await gesture(page, [[at(0.3, 0.5), at(0.7, 0.5)]]);
  const afterStroke = await painted(page);
  expect(afterStroke).toBeGreaterThan(10);
  expect(await pageView(page)).toEqual(before);

  // Two fingers zoom the map, not the page, and paint nothing.
  const [, , homeWidth] = await view(page);
  await gesture(page, [
    [at(0.45, 0.5), at(0.3, 0.5)],
    [at(0.55, 0.5), at(0.7, 0.5)],
  ]);
  const [zoomedX, zoomedY, zoomedWidth] = await view(page);
  expect(zoomedWidth).toBeLessThan(homeWidth / 2);
  expect(await painted(page)).toBe(afterStroke);
  expect(await pageView(page)).toEqual(before);

  // One finger from off the land pans a closer view instead of painting.
  await page.getByRole("button", { name: "Fit" }).click();
  const home = await view(page);
  await gesture(page, [[at(0.5, 0.03), at(0.5, 0.3)]]);
  expect(await view(page)).toEqual(home);
  await page.getByRole("button", { name: "Zoom in" }).click();
  const [closerX, closerY] = await view(page);
  await gesture(page, [[at(0.5, 0.03), at(0.5, 0.3)]]);
  const [pannedX, pannedY] = await view(page);
  expect(pannedY).toBeLessThan(closerY);
  expect(pannedX).toBeCloseTo(closerX);
  expect(await painted(page)).toBe(afterStroke);
  expect(zoomedX).not.toBe(home[0]);
  expect(zoomedY).not.toBe(home[1]);
  await page.screenshot({ path: `${SCREENSHOTS}/counties-phone.png` });
});

test("a finger paints from off the land for as long as the brush reaches it", async ({
  page,
}) => {
  await signIn(page);
  const undo = page.getByRole("button", { name: "Undo" });
  /** The screen place `pixels` north of Montana's border. */
  const north = async (pixels: number): Promise<Point> => {
    const box = await page.getByTestId("county-map").boundingBox();
    if (!box) throw new Error("no map");
    const [left, top, width] = await view(page);
    const scale = box.width / width;
    return [
      box.x + (300 - left) * scale,
      box.y + (57.5 - top) * scale - pixels,
    ];
  };
  /** Tap with a brush, and say how many counties that painted, undone. */
  const tapWith = async (size: string, pixels: number): Promise<number> => {
    await page.getByRole("button", { name: `${size} brush` }).tap();
    const place = await north(pixels);
    await gesture(page, [[place, place]]);
    const count = await painted(page);
    if (count > 0) await undo.tap();
    expect(await painted(page)).toBe(0);
    return count;
  };
  expect(await tapWith("Small", 12)).toBe(0);
  expect(await tapWith("Medium", 12)).toBeGreaterThan(0);
  expect(await tapWith("Medium", 30)).toBe(0);
  expect(await tapWith("Large", 30)).toBeGreaterThan(0);

  // Closer in, a finger that lands past the brush's reach moves the map,
  // over the land as well.
  await page.getByRole("button", { name: "Medium brush" }).tap();
  await page.getByRole("button", { name: "Zoom in" }).tap();
  const [, closerY] = await view(page);
  await gesture(page, [[await north(30), await north(-60)]]);
  const [, pannedY] = await view(page);
  expect(pannedY).toBeLessThan(closerY);
  expect(await painted(page)).toBe(0);
  await gesture(page, [[await north(12), await north(-60)]]);
  expect((await view(page))[1]).toBeCloseTo(pannedY);
  expect(await painted(page)).toBeGreaterThan(0);
});

test("a phone on its side puts the brush tools beside the map", async ({
  page,
}) => {
  await page.setViewportSize({ width: 667, height: 375 });
  await signIn(page, 7);
  const map = page.getByTestId("county-map");
  const parts = [
    map,
    page.getByRole("button", { name: "Submit test" }),
    page.getByRole("button", { name: "Back" }),
    page.getByRole("button", { name: "Fill the rest" }),
    ...[
      "Paint",
      "Erase",
      "Move",
      "Small brush",
      "Medium brush",
      "Large brush",
    ].map((name) => page.getByRole("button", { name, exact: true })),
  ];
  for (const part of parts) await expect(part).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(
    375,
  );
  expect((await map.boundingBox())?.height ?? 0).toBeGreaterThan(300);

  // A stroke names a county, and Submit says what's missing over the map,
  // leaving the tools where they were.
  const box = await map.boundingBox();
  if (!box) throw new Error("no map");
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5, {
    steps: 12,
  });
  await page.mouse.up();
  await expect(page.getByTestId("named")).toBeVisible();
  await page.getByRole("button", { name: "Submit test" }).click();
  await expect(page.getByTestId("missing")).toContainText("Fill the rest");
  for (const part of parts) await expect(part).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: `${SCREENSHOTS}/counties-phone-side.png` });
});
