import { expect, type Locator, type Page, test } from "@playwright/test";
import { openAdmin, paintTest, seedStates } from "./accounts.ts";
import { encodePoints } from "./points-map.ts";
import { COLORADO, GULF, placeOn } from "./shared-map.ts";

const SCREENSHOTS = "node_modules/.cache/regionally-e2e";

/** Places at the map's edges, where a name could run off it, in map units. */
const EDGES = [
  ["Maine", 900, 90],
  ["Washington", 110, 40],
  ["California", 60, 260],
  ["Florida", 795, 520],
] as const;

/** Sign in as an admin with other people's answers and a test on every map. */
async function seedTests(page: Page): Promise<void> {
  await paintTest(page, 2, "States");
  await seedStates(page);
  await page.evaluate(
    ([states, points]) => {
      localStorage.setItem("regionally:test:local-user:states", states);
      localStorage.setItem("regionally:test:local-user:points", points);
    },
    [
      `2-${"0".repeat(25)}${"1".repeat(25)}`,
      `2-${encodePoints([
        { x: 300, y: 250, color: 0 },
        { x: 800, y: 250, color: 1 },
        { x: 100, y: 520, color: 0 },
        { x: 310, y: 580, color: 0 },
      ])}`,
    ],
  );
  await page.reload();
}

/** Wait for every map on the page to be a PNG, and give their sizes. */
async function pictureSizes(page: Page): Promise<string[]> {
  await expect(page.locator("[aria-busy=true]")).toHaveCount(0, {
    timeout: 120_000,
  });
  const frames = page.locator("[data-map-image]");
  await expect(frames.first()).toBeVisible();
  await expect(frames.locator("img")).toHaveCount(await frames.count());
  return frames.locator("img").evaluateAll((images) =>
    Promise.all(
      (images as HTMLImageElement[]).map(async (image) => {
        await image.decode();
        const { type } = await (await fetch(image.src)).blob();
        return `${type} ${image.naturalWidth}x${image.naturalHeight}`;
      }),
    ),
  );
}

/** Places off the land: the Gulf of Mexico and the corners, in map units. */
const CLEAR = [GULF, [-60, 10], [958, 10], [-60, 608], [958, 608]] as const;

/** The color a place on a picture, in map units, has on the screen. */
async function colorOnPage(
  page: Page,
  picture: Locator,
  mapX: number,
  mapY: number,
): Promise<number[]> {
  const [x, y] = await placeOn(picture, mapX, mapY);
  const shot = await page.screenshot({
    clip: { x: Math.round(x), y: Math.round(y), width: 1, height: 1 },
  });
  return page.evaluate(async (png) => {
    const image = new Image();
    image.src = `data:image/png;base64,${png}`;
    await image.decode();
    const context = document.createElement("canvas").getContext("2d");
    if (!context) throw new Error("no 2D canvas");
    context.drawImage(image, 0, 0);
    return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)];
  }, shot.toString("base64"));
}

/** Check pictures' PNGs are clear off the land, where the card shows, in both themes. */
async function checkSeeThrough(
  page: Page,
  pictures: readonly Locator[],
): Promise<void> {
  for (const [colorScheme, surface] of [
    ["dark", [23, 32, 38]],
    ["light", [255, 255, 255]],
  ] as const) {
    const before = await pictures[0].getAttribute("src");
    await page.emulateMedia({ colorScheme });
    await expect(pictures[0]).not.toHaveAttribute("src", before ?? "");
    await expect(page.locator("[data-map-image] canvas")).toHaveCount(0);
    for (const picture of pictures) {
      const [land, ...clear] = await picture.evaluate(
        async (image: HTMLImageElement, places) => {
          const png = await (await fetch(image.src)).blob();
          const bitmap = await createImageBitmap(png);
          const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
          const context = canvas.getContext("2d");
          if (!context) throw new Error("no 2D canvas");
          context.drawImage(bitmap, 0, 0);
          const scale = bitmap.width / 1025;
          return places.map(([x, y]) => [
            ...context.getImageData((x + 63) * scale, (y - 7) * scale, 1, 1)
              .data,
          ]);
        },
        [COLORADO, ...CLEAR],
      );
      expect(land[3]).toBe(255);
      expect(clear).toEqual(CLEAR.map(() => [0, 0, 0, 0]));
      expect(await colorOnPage(page, picture, ...GULF)).toEqual(surface);
      const [red, green, blue] = await colorOnPage(page, picture, ...COLORADO);
      expect(Math.abs(red - land[0])).toBeLessThan(6);
      expect(Math.abs(green - land[1])).toBeLessThan(6);
      expect(Math.abs(blue - land[2])).toBeLessThan(6);
    }
  }
}

const LARGE = "image/png 2460x1452";
const SMALL = "image/png 820x484";

/** Check the name floats on the map, off what it names and out of the pointer's way. */
async function checkName(page: Page, picture: Locator): Promise<void> {
  const name = page.getByTestId("named").first();
  await expect(name).toHaveCSS("pointer-events", "none");
  const [tag, map, outline] = await Promise.all([
    name.boundingBox(),
    picture.boundingBox(),
    page.locator("[data-highlight]").last().boundingBox(),
  ]);
  if (!tag || !map || !outline) throw new Error("nothing named");
  expect(tag.x).toBeGreaterThanOrEqual(map.x - 1);
  expect(tag.y).toBeGreaterThanOrEqual(map.y - 1);
  expect(tag.x + tag.width).toBeLessThanOrEqual(map.x + map.width + 1);
  expect(tag.y + tag.height).toBeLessThanOrEqual(map.y + map.height + 1);
  const covers =
    tag.x < outline.x + outline.width &&
    tag.x + tag.width > outline.x &&
    tag.y < outline.y + outline.height &&
    tag.y + tag.height > outline.y;
  expect(covers).toBe(false);
}

test("the results' maps are pictures that name what's pointed at", async ({
  page,
}) => {
  await seedTests(page);
  await openAdmin(page, "States");
  const sizes = await pictureSizes(page);
  // The test and the consensus beside it, the best split, then the ways to pick from.
  expect(sizes.slice(0, 3)).toEqual([LARGE, LARGE, LARGE]);
  expect(sizes.length).toBeGreaterThan(4);
  expect(new Set(sizes.slice(3))).toEqual(new Set([SMALL]));
  const pictures = page.locator("[data-map-image] img");
  const names = page.getByTestId("named");
  await page.mouse.move(...(await placeOn(pictures.nth(1), ...COLORADO)));
  await expect(names).toHaveText([/Colorado/, /Colorado/]);
  await page.screenshot({ path: `${SCREENSHOTS}/maps-named.png` });
  await page.mouse.move(...(await placeOn(pictures.nth(2), ...GULF)));
  await expect(names).toHaveCount(0);
  for (const [state, x, y] of EDGES) {
    await page.mouse.move(...(await placeOn(pictures.nth(2), x, y)));
    await expect(names).toHaveText([new RegExp(state)]);
    await checkName(page, pictures.nth(2));
  }

  // A small map names on hover and still picks its split when clicked.
  const second = page.getByTestId("ways").getByRole("button").nth(1);
  await page.mouse.move(
    ...(await placeOn(second.getByRole("img"), ...COLORADO)),
  );
  await expect(names).toHaveText([/Colorado/]);
  await second.getByRole("img").click();
  await expect(second).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByRole("heading", { name: /^Option 2 for \d regions$/ }),
  ).toBeVisible();
});

test("only the map covers the page behind a picture", async ({ page }) => {
  await seedTests(page);
  await openAdmin(page, "States");
  await pictureSizes(page);
  const pictures = page.locator("[data-map-image] img");
  await checkSeeThrough(page, [pictures.first(), pictures.last()]);
});

test("the counties and points results are pictures too", async ({ page }) => {
  await seedTests(page);
  await openAdmin(page, "Counties");
  const names = page.getByTestId("named");
  const pictures = page.locator("[data-map-image] img");
  expect((await pictureSizes(page))[0]).toBe(LARGE);
  await checkSeeThrough(page, [pictures.first(), pictures.last()]);
  await page.mouse.move(...(await placeOn(pictures.first(), ...COLORADO)));
  await expect(names).toHaveText([/^\s*\S.*, Colorado\s+· /]);
  await checkName(page, pictures.first());

  await page
    .getByRole("group", { name: "Input" })
    .getByRole("button", { name: "Points" })
    .click();
  await expect(page.getByTestId("agreement")).toBeVisible({
    timeout: 120_000,
  });
  expect(await pictureSizes(page)).toEqual([LARGE, LARGE, LARGE]);
  await checkSeeThrough(page, [pictures.first(), pictures.last()]);
  await page.mouse.move(...(await placeOn(pictures.first(), ...COLORADO)));
  await expect(names).toHaveText([/^\s*Colorado\s*$/, /^\s*Colorado\s*$/]);
});

test("grouped splits are numbered in order, as their titles say", async ({
  page,
}) => {
  await seedTests(page);
  await openAdmin(page, "States");
  await page
    .getByRole("group", { name: "Regions" })
    .getByRole("button", { name: "2", exact: true })
    .click();
  await page.getByRole("button", { name: "Grouped" }).click();
  await expect(page.locator("[aria-busy=true]")).toHaveCount(0);
  const cards = page.getByTestId("ways").getByRole("button");
  await expect(cards.first()).toBeVisible();
  const numbers = (await cards.allInnerTexts()).map((text) =>
    Number.parseInt(text, 10),
  );
  expect(numbers).toEqual(numbers.map((_, index) => index + 1));
  for (const number of numbers.slice(1)) {
    await cards.nth(number - 1).click();
    await expect(
      page.getByRole("heading", {
        name: `Option ${number} for 2 regions`,
        exact: true,
      }),
    ).toBeVisible();
  }
});

test("the splash lifts for the progress bar when the work is slow", async ({
  page,
}) => {
  await paintTest(page, 2, "States");
  await seedStates(page);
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

test("no color shows past the points map's rounded corners", async ({
  page,
}) => {
  await paintTest(page, 2, "Points");
  const map = page.getByTestId("point-map");
  const box = await map.boundingBox();
  if (!box) throw new Error("no map");
  // Color everything, then look at each corner.
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.45);
  await expect(map).toHaveAttribute("data-points", "1");
  await page.mouse.move(5, 5);
  const shot = (
    await page.screenshot({
      clip: {
        x: box.x - 4,
        y: box.y - 4,
        width: box.width + 8,
        height: box.height + 8,
      },
    })
  ).toString("base64");
  const strongest = await page.evaluate(async (png) => {
    const image = new Image();
    image.src = `data:image/png;base64,${png}`;
    await image.decode();
    const context = document.createElement("canvas").getContext("2d");
    if (!context) throw new Error("no 2d canvas");
    context.canvas.width = image.width;
    context.canvas.height = image.height;
    context.drawImage(image, 0, 0);
    const size = 24;
    let most = 0;
    for (const left of [0, image.width - size])
      for (const top of [0, image.height - size]) {
        const { data } = context.getImageData(left, top, size, size);
        for (let at = 0; at < data.length; at += 4) {
          const pixel = [data[at], data[at + 1], data[at + 2]];
          most = Math.max(most, Math.max(...pixel) - Math.min(...pixel));
        }
      }
    return most;
  }, shot);
  // The page and the map behind the land are all but gray.
  expect(strongest).toBeLessThan(12);
});

test("a picture is drawn with its heading, and can be saved right after", async ({
  page,
}) => {
  // As Chrome does while the page is busy: anything left to it never comes.
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.toBlob = () => {};
  });
  await seedTests(page);
  await openAdmin(page, "States");
  await pictureSizes(page);
  const cards = page.getByTestId("ways").getByRole("button");
  for (const [turn, wait] of [300, 2500, 300, 8000].entries()) {
    await page.waitForTimeout(wait);
    const card = cards.nth(turn % 2 === 0 ? 1 : 0);
    const [drawn, saved, layers] = await card.evaluate(async (button) => {
      const heading = document.querySelector(
        "h2:has(+ [data-testid=answer-count])",
      );
      const frame = heading
        ?.closest(".scroll-mt-4")
        ?.querySelector("[data-map-image]");
      if (!heading || !frame) throw new Error("no results");
      const title = heading.textContent;
      const source = frame.querySelector("img")?.src;
      const start = performance.now();
      // How many maps show in each frame; one would show through another.
      const layers = new Set<number>();
      (button as HTMLElement).click();
      const until = async (done: () => boolean) => {
        while (!done() && performance.now() - start < 5000) {
          await new Promise(requestAnimationFrame);
          const maps = [...frame.querySelectorAll("canvas, img")];
          layers.add(
            maps.filter((map) =>
              map.checkVisibility({ visibilityProperty: true }),
            ).length,
          );
        }
        return performance.now() - start;
      };
      await until(() => heading.textContent !== title);
      // Drawn in the frame the heading changed in.
      const together =
        frame.querySelector("canvas") !== null ||
        frame.querySelector("img")?.src !== source;
      const after = await until(
        () =>
          frame.querySelector("img")?.src !== source &&
          !frame.querySelector("canvas"),
      );
      return [together, after, [...layers]] as const;
    });
    expect(drawn).toBe(true);
    expect(layers).toEqual([1]);
    // About 30 ms on an idle machine.
    expect(saved).toBeLessThan(1000);
  }
});

test("a browser without off-page canvases still makes the pictures", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, "OffscreenCanvas");
  });
  await seedTests(page);
  await openAdmin(page, "States");
  expect((await pictureSizes(page))[0]).toBe(LARGE);
});

test("the splits' cards are the color of their pictures", async ({ page }) => {
  await seedTests(page);
  await openAdmin(page, "States");
  await pictureSizes(page);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    const [chosen, other] = await page
      .getByTestId("ways")
      .getByRole("button")
      .evaluateAll((cards) =>
        cards.map((card) => {
          let behind: Element | null = card;
          const { boxShadow } = getComputedStyle(card);
          let color = "rgba(0, 0, 0, 0)";
          while (behind && color === "rgba(0, 0, 0, 0)") {
            color = getComputedStyle(behind).backgroundColor;
            behind = behind.parentElement;
          }
          return { color, boxShadow };
        }),
      );
    const surface = colorScheme === "light" ? "255, 255, 255" : "23, 32, 38";
    expect(chosen.color).toBe(`rgb(${surface})`);
    expect(other.color).toBe(`rgb(${surface})`);
    expect(chosen.boxShadow).not.toBe(other.boxShadow);
  }
});

test("near-identical splits are titled as the split they are versions of", async ({
  page,
}) => {
  await paintTest(page, 2, "States");
  // Two answers a state apart, so either is as close to both.
  await page.evaluate(() => {
    const answers = [25, 24].map((first, index) => ({
      id: String(index + 1),
      colorCount: 2,
      assignment: "0".repeat(first) + "1".repeat(50 - first),
      day: Date.UTC(2026, 10, 1),
    }));
    localStorage.setItem("regionally:local:answers", JSON.stringify(answers));
  });
  await page.reload();
  await openAdmin(page, "States");
  await page.getByRole("button", { name: "Grouped" }).click();
  await expect(page.locator("[aria-busy=true]")).toHaveCount(0);
  const heading = page.getByTestId("answer-count").locator("xpath=../h2");
  await expect(heading).toHaveText("Best split into 2 regions");
  const ties = page.getByTestId("ties");
  await ties.getByRole("button", { name: /^Next of/ }).click();
  await expect(heading).toHaveText("Best split into 2 regions, version 2");
  await expect(ties).toContainText("Nearly identical to the best split.");
});
