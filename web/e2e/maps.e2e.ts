import { expect, type Locator, type Page, test } from "@playwright/test";
import {
  GOOGLE_ID_KEY,
  googleIdDealt,
  openAdmin,
  seedStates,
} from "./accounts.ts";
import { COLORADO, GULF, placeOn } from "./shared-map.ts";

const SCREENSHOTS = "node_modules/.cache/regionally-e2e";

/** Places at the map's edges, where a name could run off it, in map units. */
const EDGES = [
  ["Maine", 900, 90],
  ["Washington", 110, 40],
  ["California", 60, 260],
  ["Florida", 795, 520],
] as const;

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
  await openAdmin(page);
  const sizes = await pictureSizes(page);
  // The best split, then the ways to pick from.
  expect(sizes[0]).toBe(LARGE);
  expect(sizes.length).toBeGreaterThan(2);
  expect(new Set(sizes.slice(1))).toEqual(new Set([SMALL]));
  const pictures = page.locator("[data-map-image] img");
  const names = page.getByTestId("named");
  await page.mouse.move(...(await placeOn(pictures.first(), ...COLORADO)));
  await expect(names).toHaveText([/Colorado/]);
  await page.screenshot({ path: `${SCREENSHOTS}/maps-named.png` });
  await page.mouse.move(...(await placeOn(pictures.first(), ...GULF)));
  await expect(names).toHaveCount(0);
  for (const [state, x, y] of EDGES) {
    await page.mouse.move(...(await placeOn(pictures.first(), x, y)));
    await expect(names).toHaveText([new RegExp(state)]);
    await checkName(page, pictures.first());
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

test("grouped splits are numbered in order, as their titles say", async ({
  page,
}) => {
  await seedTests(page);
  await openAdmin(page);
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

test("a picture is drawn with its heading, and can be saved right after", async ({
  page,
}) => {
  // As Chrome does while the page is busy: anything left to it never comes.
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.toBlob = () => {};
  });
  await seedTests(page);
  await openAdmin(page);
  await pictureSizes(page);
  const cards = page.getByTestId("ways").getByRole("button");
  for (const [turn, wait] of [300, 2500, 300, 8000].entries()) {
    await page.waitForTimeout(wait);
    const card = cards.nth(turn % 2 === 0 ? 1 : 0);
    const [drawn, saved] = await card.evaluate(async (button) => {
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
      (button as HTMLElement).click();
      const until = async (done: () => boolean) => {
        while (!done() && performance.now() - start < 5000)
          await new Promise(requestAnimationFrame);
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
      return [together, after] as const;
    });
    expect(drawn).toBe(true);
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
  await openAdmin(page);
  expect((await pictureSizes(page))[0]).toBe(LARGE);
});

test("the splits' cards are the color of their pictures", async ({ page }) => {
  await seedTests(page);
  await openAdmin(page);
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
  await seedTests(page);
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
  await openAdmin(page);
  await page.getByRole("button", { name: "Grouped" }).click();
  await expect(page.locator("[aria-busy=true]")).toHaveCount(0);
  const heading = page.getByTestId("answer-count").locator("xpath=../h2");
  await expect(heading).toHaveText("Best split into 2 regions");
  const ties = page.getByTestId("ties");
  await ties.getByRole("button", { name: /^Next of/ }).click();
  await expect(heading).toHaveText("Best split into 2 regions, version 2");
  await expect(ties).toContainText("Nearly identical to the best split.");
});
