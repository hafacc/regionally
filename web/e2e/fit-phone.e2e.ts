import { expect, type Page, test } from "@playwright/test";
import {
  GOOGLE_ID_KEY,
  googleIdDealt,
  openAdmin,
  seedStates,
} from "./accounts.ts";

const SCREENSHOTS = "node_modules/.cache/regionally-e2e";

/** Phones on their side, down to one with the browser's bars showing. */
const SIDEWAYS = [
  [844, 340],
  [740, 280],
  [667, 331],
  [568, 320],
] as const;

/** Small phones held upright, and the least height the map may have. */
const UPRIGHT = [
  [375, 553, 215],
  [320, 568, 200],
  [375, 500, 160],
  [320, 480, 130],
  [480, 500, 160],
  [500, 480, 140],
] as const;

/** Every button and note of the page that isn't wholly on the screen and in the open. */
function cutOff(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    // Only on test builds, and in the way there alone.
    document.querySelector<HTMLElement>(".fixed.bottom-2")?.remove();
    const controls = document.querySelectorAll<HTMLElement>(
      "main button:not([aria-hidden]), [data-testid=missing] span",
    );
    return [...controls]
      .filter((control) => control.checkVisibility())
      .filter((control) => {
        const box = control.getBoundingClientRect();
        const middleX = box.left + box.width / 2;
        const middleY = box.top + box.height / 2;
        const open =
          control.closest("[data-testid=missing]") !== null ||
          (
            [
              [box.left + 4, middleY],
              [box.right - 4, middleY],
              [middleX, box.top + 2],
              [middleX, box.bottom - 2],
            ] as const
          ).every(([x, y]) =>
            control.contains(document.elementFromPoint(x, y)),
          );
        return (
          !open ||
          box.height < 24 ||
          box.left < 0 ||
          box.top < 0 ||
          box.right > innerWidth ||
          box.bottom > innerHeight
        );
      })
      .map(
        (control) =>
          control.getAttribute("aria-label") ?? control.innerText.trim(),
      );
  });
}

/** Sign in as someone new, dealt `colors` colors. */
async function signInDealt(page: Page, colors: number): Promise<void> {
  await page.goto("/");
  await page.evaluate(
    ([idKey, googleId]) => {
      localStorage.clear();
      localStorage.setItem(idKey, googleId);
    },
    [GOOGLE_ID_KEY, googleIdDealt(colors)],
  );
  await page.reload();
  await page.getByRole("button", { name: "Sign in with Google" }).click();
}

test("nothing is cut off painting on a small phone", async ({ page }) => {
  const map = page.getByRole("application");
  const colors = page.getByRole("toolbar", { name: "Colors" });
  for (const count of [7, 3]) {
    await signInDealt(page, count);
    for (const [width, height, mapHeight] of [...SIDEWAYS, ...UPRIGHT]) {
      await page.setViewportSize({ width, height });
      await expect(colors.getByRole("button")).toHaveCount(count);
      // The page takes a frame or two to settle once turned.
      await page.waitForTimeout(300);
      const at = `${count} colors at ${width}x${height}`;
      expect(await cutOff(page), at).toEqual([]);
      const before = await map.boundingBox();
      await page.getByRole("button", { name: /^Submit/ }).tap();
      await expect(page.getByTestId("missing")).toContainText("submit");
      expect(await cutOff(page), `${at}, with a note`).toEqual([]);
      expect(await map.boundingBox()).toEqual(before);
      expect(before?.height ?? 0, at).toBeGreaterThanOrEqual(
        mapHeight ?? height - 60,
      );
      expect(
        await page.evaluate(() => [
          document.documentElement.scrollWidth,
          document.documentElement.scrollHeight,
        ]),
        at,
      ).toEqual([width, height]);
      // The instructions open over the map, and leave the rest alone.
      const help = page.getByRole("button", { name: /^How to/ });
      const panel = page.getByTestId("how-to");
      await help.tap();
      await expect(panel).toBeVisible();
      expect(await map.boundingBox(), at).toEqual(before);
      expect(await cutOff(page), `${at}, with help`).toEqual([]);
      const text = await panel.boundingBox();
      if (!text || !before) throw new Error("no instructions");
      expect(text.x).toBeGreaterThanOrEqual(before.x);
      expect(text.y).toBeGreaterThanOrEqual(before.y);
      expect(text.x + text.width).toBeLessThanOrEqual(before.x + before.width);
      expect(text.y + text.height).toBeLessThanOrEqual(
        before.y + before.height,
      );
      await page.screenshot({
        path: `${SCREENSHOTS}/help-${count}-${width}x${height}.png`,
      });
      await panel.getByRole("button", { name: "Close" }).tap();
      await expect(panel).toHaveCount(0);
      await page.screenshot({
        path: `${SCREENSHOTS}/fit-${count}-${width}x${height}.png`,
      });
    }
  }
});

test("on a phone on its side the main map is the largest", async ({ page }) => {
  await signInDealt(page, 3);
  await page.evaluate(() =>
    localStorage.setItem("regionally:local:admins", '["local-user"]'),
  );
  await seedStates(page);
  await page.reload();
  for (const [width, height] of [...SIDEWAYS, [390, 664]] as const) {
    await page.setViewportSize({ width, height });
    if (await page.getByRole("button", { name: "Close admin" }).count())
      await page.getByRole("button", { name: "Close admin" }).tap();
    await openAdmin(page);
    await expect(page.locator("[data-map-image] img").nth(1)).toBeAttached();
    const widths = await page
      .locator("[data-map-image]")
      .evaluateAll((maps) => maps.map((map) => map.clientWidth));
    const [main, ...others] = widths;
    expect(main, `${width}x${height}`).toBeGreaterThan(Math.max(...others));
  }
});

test("the instructions close by a tap beside them, the button or Escape", async ({
  page,
}) => {
  await signInDealt(page, 3);
  const help = page.getByRole("button", { name: "How to paint" });
  const panel = page.getByTestId("how-to");
  await help.tap();
  await expect(help).toHaveAttribute("aria-expanded", "true");
  await help.tap();
  await expect(panel).toHaveCount(0);
  await help.tap();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await help.tap();
  const map = await page.getByRole("application").boundingBox();
  if (!map) throw new Error("no map");
  await page.touchscreen.tap(map.x + map.width * 0.5, map.y + map.height - 4);
  await expect(panel).toHaveCount(0);
  // That tap painted nothing.
  await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled();
});
