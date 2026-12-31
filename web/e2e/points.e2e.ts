import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { openAdmin, seedStates } from "./accounts.ts";
import {
  encodePoints,
  onScreen,
  PLACES,
  pointCenter,
  pointCount,
  signInToPoints,
  view,
} from "./points-map.ts";

const SCREENSHOTS = "node_modules/.cache/regionally-e2e";

test("place, move, recolor and delete points, then submit a test", async ({
  page,
}) => {
  await signInToPoints(page, 2);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Color the map into 2 regions with points",
  );
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByTestId("hint")).toBeVisible();

  // Nothing placed: Submit says what's missing.
  const submit = page.getByRole("button", { name: "Submit test" });
  await submit.click();
  await expect(page.getByTestId("missing")).toHaveText(
    "Use all 2 colors and put a point in the lower 48, Alaska and Hawaii to submit.",
  );

  // A click on the land puts down a point; one on the sea doesn't.
  await page.mouse.click(...(await onScreen(page, ...PLACES.kansas)));
  expect(await pointCount(page)).toBe(1);
  await expect(page.getByTestId("hint")).toHaveCount(0);
  await page.mouse.click(...(await onScreen(page, ...PLACES.gulf)));
  expect(await pointCount(page)).toBe(1);

  await page.getByRole("button", { name: /^Light blue/ }).click();
  await page.mouse.click(...(await onScreen(page, ...PLACES.ohio)));
  expect(await pointCount(page)).toBe(2);

  // Dragging a point moves it.
  const [fromX, fromY] = await pointCenter(page, 1);
  await page.mouse.move(fromX, fromY);
  await page.mouse.down();
  await page.mouse.move(fromX - 40, fromY + 30, { steps: 8 });
  await page.mouse.up();
  expect(await pointCount(page)).toBe(2);
  const [movedX, movedY] = await pointCenter(page, 1);
  expect(movedX).toBeCloseTo(fromX - 40, 0);
  expect(movedY).toBeCloseTo(fromY + 30, 0);

  // A click on a point picks it: a color changes it, Delete removes it,
  // Undo brings it back.
  await page.mouse.click(movedX, movedY);
  const map = page.getByTestId("point-map");
  await expect(map).toHaveAttribute("data-selected", "1");
  await page.getByRole("button", { name: /^Orange/ }).click();
  await expect(page.getByRole("button", { name: /^Orange/ })).toContainText(
    "2",
  );
  await page.getByRole("button", { name: "Light blue" }).click();
  await page.getByRole("button", { name: "Delete" }).click();
  expect(await pointCount(page)).toBe(1);
  await page.getByRole("button", { name: "Undo" }).click();
  expect(await pointCount(page)).toBe(2);

  // Alaska and Hawaii take points of their own.
  await page.getByRole("button", { name: /^Orange/ }).click();
  await page.mouse.click(...(await onScreen(page, ...PLACES.alaska)));
  await page.mouse.click(...(await onScreen(page, ...PLACES.hawaii)));
  expect(await pointCount(page)).toBe(4);
  await page.screenshot({ path: `${SCREENSHOTS}/points-placing.png` });

  // The draft survives a reload.
  await seedStates(page);
  await page.reload();
  await openAdmin(page, "Points");
  await page.getByRole("button", { name: "Paint a test" }).click();
  await expect(map).toBeVisible();
  expect(await pointCount(page)).toBe(4);

  // The test goes in with the states' answers, only on this device.
  await submit.click();
  await expect(page.getByTestId("answer-count")).toHaveText(
    "From 30 answers and your test",
    { timeout: 120_000 },
  );
  await expect(page.getByTestId("consensus-map")).toBeVisible();
  await expect(page.getByTestId("agreement")).toHaveText(
    /^Your test agrees with the consensus on \d+% of the land\.$/,
  );
  const stored = await page.evaluate(() => ({
    test: localStorage.getItem("regionally:test:local-user:points"),
    answers: localStorage.getItem("regionally:local:points:answers"),
  }));
  expect(stored.test).toMatch(/^2-a\d{8}b\d{8}a\d{8}a\d{8}$/);
  expect(stored.answers).toBeNull();
});

test("state lines lie over the colors, and a click on one puts down a point", async ({
  page,
}) => {
  await signInToPoints(page, 2);
  const lines = page.getByTestId("state-lines");
  await expect(lines).toBeVisible();
  // Somewhere along a line in the middle of the lower 48.
  const [x, y] = await lines.evaluate((path: SVGPathElement) => {
    const length = path.getTotalLength();
    for (let along = 0; along < length; along += 5) {
      const { x: left, y: top } = path.getPointAtLength(along);
      if (Math.hypot(left - 480, top - 280) < 60) return [left, top];
    }
    throw new Error("no line there");
  });
  await page.mouse.click(...(await onScreen(page, x, y)));
  expect(await pointCount(page)).toBe(1);
  const [pointX, pointY] = await pointCenter(page, 0);
  const [lineX, lineY] = await onScreen(page, x, y);
  expect(Math.hypot(pointX - lineX, pointY - lineY)).toBeLessThan(1);
  // As thick on the screen from closer up.
  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect(lines).toHaveCSS("vector-effect", "non-scaling-stroke");
  await expect(lines).toBeVisible();
});

/** Red, green and blue from 0 to 255. */
type Rgb = [number, number, number];

/** A point as the page keeps it, in map units. */
interface MapPoint {
  x: number;
  y: number;
  color: number;
}

test("a test is kept with every point, also those that don't show", async ({
  page,
}) => {
  // Only one of the four western points and one of the eastern ones show.
  const west = [250, 270, 290, 310].map((x) => ({ x, y: 250, color: 0 }));
  const east = [650, 670, 690, 710].map((x) => ({ x, y: 250, color: 1 }));
  const encoded = encodePoints([
    ...west,
    ...east,
    { x: 100, y: 520, color: 0 },
    { x: 310, y: 580, color: 1 },
  ]);
  await signInToPoints(page, 2);
  await page.evaluate(
    (draft) =>
      localStorage.setItem("regionally:test-draft:local-user:points", draft),
    `2-${encoded}`,
  );
  await page.reload();
  await openAdmin(page, "Points");
  await page.getByRole("button", { name: "Paint a test" }).click();
  await page.getByRole("button", { name: "Submit test" }).click();
  await expect(page.getByRole("img", { name: "Your 2 regions" })).toBeVisible();
  expect(
    await page.evaluate(() =>
      localStorage.getItem("regionally:test:local-user:points"),
    ),
  ).toBe(`2-${encoded}`);
  await page.getByRole("button", { name: "Repaint the test" }).click();
  expect(await pointCount(page)).toBe(10);
});

test("the colors drawn are gridShares', mixed by mixColors", async ({
  page,
}) => {
  const points: MapPoint[] = [
    { x: 300, y: 200, color: 0 },
    { x: 520, y: 220, color: 1 },
    { x: 560, y: 160, color: 1 },
    { x: 700, y: 330, color: 2 },
    { x: 420, y: 360, color: 0 },
    { x: 100, y: 520, color: 2 },
    { x: 310, y: 580, color: 1 },
  ];
  await signInToPoints(page, 3);
  await page.evaluate(
    (encoded) =>
      localStorage.setItem("regionally:test-draft:local-user:points", encoded),
    `3-${encodePoints(points)}`,
  );
  await page.reload();
  await openAdmin(page, "Points");
  await page.getByRole("button", { name: "Paint a test" }).click();
  const map = page.getByTestId("point-map");
  await expect(map).toHaveAttribute("data-points", String(points.length));
  // The splash fades out over the page after a load.
  await expect(page.getByTestId("splash")).toHaveCount(0);
  // Only the canvas: no coast, mask or points over it.
  await map.locator("svg").evaluateAll((overlays) => {
    for (const overlay of overlays)
      (overlay as SVGElement).style.visibility = "hidden";
  });
  const { groups, background } = await map.evaluate((element) => {
    const style = getComputedStyle(element);
    const hex = (name: string) => style.getPropertyValue(name).trim();
    return {
      groups: [0, 1, 2].map((color) => hex(`--color-group-${color}`)),
      background: hex("--color-unpainted"),
    };
  });
  const toRgb = (hex: string): Rgb => [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
  const canvas = map.locator("canvas");
  const shot = (await canvas.screenshot()).toString("base64");
  const { width, height, pixels } = await page.evaluate(async (png) => {
    const image = new Image();
    image.src = `data:image/png;base64,${png}`;
    await image.decode();
    const context = document.createElement("canvas").getContext("2d");
    if (!context) throw new Error("no 2d canvas");
    context.canvas.width = image.width;
    context.canvas.height = image.height;
    context.drawImage(image, 0, 0);
    const data = context.getImageData(0, 0, image.width, image.height).data;
    return {
      width: image.width,
      height: image.height,
      pixels: Array.from(data),
    };
  }, shot);
  const [left, top, viewWidth, viewHeight] = await view(page);
  const samples: { offset: number; location: [number, number] }[] = [];
  for (let row = 20; row < height - 20; row += 23) {
    for (let column = 20; column < width - 20; column += 23) {
      samples.push({
        offset: (row * width + column) * 4,
        location: [
          left + ((column + 0.5) / width) * viewWidth,
          top + ((row + 0.5) / height) * viewHeight,
        ],
      });
    }
  }
  const expected: Rgb[] = JSON.parse(
    execFileSync(
      "bun",
      [fileURLToPath(new URL("field-colors.ts", import.meta.url))],
      {
        input: JSON.stringify({
          points,
          locations: samples.map(({ location }) => location),
          groups: groups.map(toRgb),
          background: toRgb(background),
        }),
      },
    ).toString(),
  );
  samples.forEach(({ offset, location }, sample) => {
    expected[sample].forEach((channel, index) => {
      expect(
        Math.abs(pixels[offset + index] - channel),
        `at ${location}`,
      ).toBeLessThanOrEqual(3);
    });
  });
  const checked = samples.length;
  expect(checked).toBeGreaterThan(500);
});

test("a mouse drag from off the land pans the points map", async ({ page }) => {
  await signInToPoints(page, 2);

  // Dragged from the sea, the whole map stays put, and a closer view of it
  // moves, instead of putting down a point.
  const dragFromSea = async (): Promise<void> => {
    const [fromX, fromY] = await onScreen(page, ...PLACES.gulf);
    await page.mouse.move(fromX, fromY);
    await page.mouse.down();
    await page.mouse.move(fromX + 60, fromY - 80, { steps: 12 });
    await page.mouse.up();
  };
  const home = await view(page);
  await dragFromSea();
  expect(await view(page)).toEqual(home);
  await page.getByTestId("point-map").hover();
  await page.mouse.wheel(0, -100);
  await expect.poll(async () => (await view(page))[2]).toBeLessThan(home[2]);
  const [zoomedX, zoomedY, zoomedWidth] = await view(page);
  await dragFromSea();
  const [pannedX, pannedY, pannedWidth] = await view(page);
  expect(pannedX).toBeLessThan(zoomedX);
  expect(pannedY).toBeGreaterThan(zoomedY);
  expect(pannedWidth).toBeCloseTo(zoomedWidth);
  expect(await pointCount(page)).toBe(0);

  // A click on the land still puts one down.
  await page.mouse.click(...(await onScreen(page, ...PLACES.kansas)));
  expect(await pointCount(page)).toBe(1);
});

test("the points' similarity can be switched and the consensus redraws", async ({
  page,
}) => {
  await signInToPoints(page, 2);
  await seedStates(page);
  await page.evaluate(
    (encoded) =>
      localStorage.setItem("regionally:test:local-user:points", `2-${encoded}`),
    encodePoints([
      { x: 300, y: 250, color: 0 },
      { x: 800, y: 250, color: 1 },
      { x: PLACES.alaska[0], y: PLACES.alaska[1], color: 0 },
      { x: PLACES.hawaii[0], y: PLACES.hawaii[1], color: 0 },
    ]),
  );
  await page.reload();
  await openAdmin(page, "Points");
  const median = page.getByRole("button", { name: "Median" });
  const mean = page.getByRole("button", { name: "Mean" });
  await expect(median).toHaveAttribute("aria-pressed", "true");
  const busy = page.locator("[aria-busy=true]");
  // The picture's own pixels, as text.
  const picture = (): Promise<string> =>
    page
      .getByTestId("consensus-map")
      .getByRole("img")
      .evaluate(async (image: HTMLImageElement) => {
        await image.decode();
        const context = document.createElement("canvas").getContext("2d");
        if (!context) throw new Error("no 2d canvas");
        context.canvas.width = image.naturalWidth;
        context.canvas.height = image.naturalHeight;
        context.drawImage(image, 0, 0);
        return context.canvas.toDataURL();
      });
  const settled = async (): Promise<void> => {
    await expect(busy).toHaveCount(0, { timeout: 120_000 });
    await expect(page.getByTestId("answer-count")).toHaveText(
      "From 30 answers and your test",
    );
    await expect(page.getByTestId("agreement")).toBeVisible();
    // A new map is a canvas at first, over the picture before it.
    await expect(
      page.getByTestId("consensus-map").locator("canvas"),
    ).toHaveCount(0);
  };
  await settled();
  const medianImage = await picture();
  await mean.click();
  await expect(mean).toHaveAttribute("aria-pressed", "true");
  await settled();
  await expect.poll(async () => (await picture()) === medianImage).toBe(false);
  await page.screenshot({
    path: `${SCREENSHOTS}/points-mean.png`,
    fullPage: true,
  });

  // Back again, the first consensus comes back as it was.
  await median.click();
  await settled();
  await expect
    .poll(async () => (await picture()) === medianImage, {
      timeout: 30_000,
    })
    .toBe(true);
});

test("the consensus keeps only the points that show, and Mean's tries stop when it's left", async ({
  page,
}) => {
  await signInToPoints(page, 2);
  await seedStates(page);
  await page.reload();
  await openAdmin(page, "Points");
  await expect(page.getByTestId("answer-count")).toHaveText("From 30 answers", {
    timeout: 120_000,
  });
  // Median makes both its starts with nothing to pick.
  const tries = page.getByRole("group", { name: "Tries" });
  await expect(tries).toHaveCount(0);
  const consensus = page.getByTestId("consensus-map");
  const pointsLeft = Number(await consensus.getAttribute("data-points"));
  expect(pointsLeft).toBeGreaterThan(10);
  // The search ends with about 50; those that don't show are gone.
  expect(pointsLeft).toBeLessThan(45);
  await expect(page.getByTestId("splash")).toHaveCount(0);
  await expect(consensus.getByRole("img")).toBeVisible();
  await page
    .getByRole("group", { name: "Regions" })
    .getByRole("button", { name: "2", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Best split into 2 regions" }),
  ).toBeVisible();
  await expect(page.locator("[aria-busy=true]")).toHaveCount(0, {
    timeout: 120_000,
  });

  // Mean has tries: one, until more are picked. The map before them stays up
  // until they're all done; fewer stop them and keep it.
  await page.getByRole("button", { name: "Mean" }).click();
  await expect(
    tries.getByRole("button", { name: "1", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[aria-busy=true]")).toHaveCount(0, {
    timeout: 120_000,
  });
  await tries.getByRole("button", { name: "9", exact: true }).click();
  await expect(page.getByTestId("progress")).toContainText(/Try \d of 9/, {
    timeout: 60_000,
  });
  await expect(consensus).toBeVisible();
  await tries.getByRole("button", { name: "1", exact: true }).click();
  await expect(consensus).toBeVisible();
  await expect(page.locator("[aria-busy=true]")).toHaveCount(0);
  await tries.getByRole("button", { name: "9", exact: true }).click();
  await expect(page.getByTestId("progress")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Counties" }).click();
  await expect(
    page.getByTestId("ways").getByRole("button").first(),
  ).toBeVisible({ timeout: 30_000 });
});
