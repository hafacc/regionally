import { expect, type Page, test } from "@playwright/test";
import { GOOGLE_ID_KEY, googleIdDealt } from "./accounts.ts";
import { COLORADO, GULF, placeOn } from "./shared-map.ts";
import { gesture, type Point } from "./touch.ts";

const SCREENSHOTS = "node_modules/.cache/regionally-e2e";

/** The local backend's one account's draft, as `drafts.ts` keys it. */
const DRAFT_KEY = "regionally:draft:local-user:states";

/** Sign in with the local backend's pretend Google, dealt `colors` colors. */
async function signIn(page: Page, colors = 4): Promise<void> {
  await page.goto("/");
  await page.evaluate(
    ([idKey, googleId]) => localStorage.setItem(idKey, googleId),
    [GOOGLE_ID_KEY, googleIdDealt(colors)],
  );
  await page.getByRole("button", { name: "Sign in with Google" }).click();
  await expect(page.locator("svg[role=application]")).toBeVisible();
}

/** Whether anything runs off the side of the screen. */
function overflows(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
}

/** The page's scroll and pinch zoom, which touches on the map must not move. */
function pageView(page: Page) {
  return page.evaluate(() => ({
    scrollY: Math.round(window.scrollY),
    scale: window.visualViewport?.scale ?? 1,
  }));
}

async function viewBox(page: Page): Promise<number[]> {
  const value = await page
    .locator("svg[role=application]")
    .getAttribute("viewBox");
  return (value ?? "").split(" ").map(Number);
}

async function painted(page: Page): Promise<number> {
  const text = await page.getByTestId("painted").textContent();
  return Number(text?.match(/^(\d+)/)?.[1]);
}

test("paint, pinch and move the map by touch on a phone", async ({ page }) => {
  await signIn(page);
  // The tool row is made of whole groups of buttons, with no dividers to
  // end a line on.
  const toolParts = await page
    .getByRole("toolbar", { name: "Tools" })
    .evaluate((toolbar) =>
      [...toolbar.children].map((child) =>
        child.querySelector("button") ? "group" : child.tagName,
      ),
    );
  expect(toolParts.every((part) => part === "group")).toBe(true);
  expect(await overflows(page)).toBe(false);
  const map = page.locator("svg[role=application]");
  // Where the map is on screen, after any scrolling a button tap caused.
  let box = { x: 0, y: 0, width: 0, height: 0 };
  let before = { scrollY: 0, scale: 1 };
  const settle = async () => {
    await map.scrollIntoViewIfNeeded();
    const found = await map.boundingBox();
    if (!found) throw new Error("no map");
    box = found;
    before = await pageView(page);
  };
  const at = (x: number, y: number): Point => [
    box.x + box.width * x,
    box.y + box.height * y,
  ];

  // Painting by dragging a finger across the map.
  await page
    .getByRole("toolbar", { name: "Colors" })
    .getByRole("button", { name: /^Light blue/ })
    .click();
  await settle();
  await gesture(page, [[at(0.15, 0.45), at(0.85, 0.45)]]);
  const afterDrag = await painted(page);
  expect(afterDrag).toBeGreaterThan(5);
  // A finger dragged down from a state paints too, on past the map's edge,
  // rather than scroll the page.
  await gesture(page, [[at(0.5, 0.4), at(0.5, 0.8)]]);
  expect(await painted(page)).toBeGreaterThan(afterDrag);
  expect(await pageView(page)).toEqual(before);

  // Two fingers spreading zoom the map in, not the page, and paint nothing.
  const paintedBefore = await painted(page);
  const namedBefore = await page.getByTestId("named").textContent();
  const [, , homeWidth] = await viewBox(page);
  await gesture(page, [
    [at(0.45, 0.5), at(0.3, 0.5)],
    [at(0.55, 0.5), at(0.7, 0.5)],
  ]);
  const [, , zoomedWidth] = await viewBox(page);
  expect(zoomedWidth).toBeLessThan(homeWidth / 2);
  expect(await painted(page)).toBe(paintedBefore);
  // Nor do they name the state under them: the last one painted stays named.
  expect(await page.getByTestId("named").textContent()).toBe(namedBefore);
  expect(await pageView(page)).toEqual(before);
  // And pinching back in zooms out again.
  await gesture(page, [
    [at(0.3, 0.5), at(0.45, 0.5)],
    [at(0.7, 0.5), at(0.55, 0.5)],
  ]);
  expect((await viewBox(page))[2]).toBeGreaterThan(zoomedWidth * 2);

  // With Move, one finger drags the map around, also without scrolling.
  await page.getByRole("button", { name: "Zoom in" }).click();
  await page.getByRole("button", { name: "Move" }).click();
  await settle();
  const [startX, startY] = await viewBox(page);
  await gesture(page, [[at(0.6, 0.6), at(0.3, 0.3)]]);
  const [movedX, movedY] = await viewBox(page);
  expect(movedX).toBeGreaterThan(startX);
  expect(movedY).toBeGreaterThan(startY);
  expect(await painted(page)).toBe(paintedBefore);
  expect(await pageView(page)).toEqual(before);

  await page.getByRole("button", { name: "Fit" }).click();
});

test("one finger from off the states pans the map", async ({ page }) => {
  await signIn(page);
  const map = page.locator("svg[role=application]");
  const box = await map.boundingBox();
  if (!box) throw new Error("no map");
  const at = (x: number, y: number): Point => [
    box.x + box.width * x,
    box.y + box.height * y,
  ];
  // Above the map at the fit view, clear of every state.
  const ocean = at(0.5, 0.03);
  expect(
    await page.evaluate(
      ([x, y]) => document.elementFromPoint(x, y)?.hasAttribute("data-index"),
      ocean,
    ),
  ).toBe(false);

  // Dragged down across the states, the whole map stays put, and a closer
  // view of it moves, instead of painting.
  const home = await viewBox(page);
  await gesture(page, [[ocean, at(0.5, 0.6)]]);
  expect(await viewBox(page)).toEqual(home);
  await page.getByRole("button", { name: "Zoom in" }).click();
  const [zoomedX, zoomedY, zoomedWidth] = await viewBox(page);
  await gesture(page, [[ocean, at(0.5, 0.6)]]);
  const [movedX, movedY, movedWidth] = await viewBox(page);
  expect(movedY).toBeLessThan(zoomedY);
  expect(movedX).toBeCloseTo(zoomedX);
  expect(movedWidth).toBeCloseTo(zoomedWidth);
  expect(await painted(page)).toBe(0);
  await expect(page.getByTestId("named")).toHaveCount(0);

  // A second finger landing mid-pan turns it into a pinch.
  const client = await page.context().newCDPSession(page);
  const [oceanX, oceanY] = ocean;
  const [secondX, secondFromY] = at(0.5, 0.2);
  const [, secondToY] = at(0.5, 0.95);
  await client.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ id: 0, x: oceanX, y: oceanY }],
  });
  await client.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ id: 0, x: oceanX, y: oceanY + 20 }],
  });
  for (let step = 0; step <= 10; step++) {
    await client.send("Input.dispatchTouchEvent", {
      type: step === 0 ? "touchStart" : "touchMove",
      touchPoints: [
        { id: 0, x: oceanX, y: oceanY + 20 },
        {
          id: 1,
          x: secondX,
          y: secondFromY + ((secondToY - secondFromY) * step) / 10,
        },
      ],
    });
  }
  await client.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await client.detach();
  expect((await viewBox(page))[2]).toBeLessThan(movedWidth / 2);
  expect(await painted(page)).toBe(0);
  await expect(page.getByTestId("named")).toHaveCount(0);

  // A finger that lands on a state still paints.
  await page.getByRole("button", { name: "Fit" }).click();
  await gesture(page, [[at(0.5, 0.5), at(0.5, 0.5)]], 1);
  expect(await painted(page)).toBe(1);
  await expect(page.getByTestId("named")).toHaveCount(1);
});

test("a phone on its side puts the tools beside the map", async ({ page }) => {
  await page.setViewportSize({ width: 667, height: 375 });
  await signIn(page, 7);
  const map = page.locator("svg[role=application]");
  const parts = [
    map,
    page.getByRole("button", { name: "Submit" }),
    page.getByRole("button", { name: "How to paint" }),
    ...["Paint", "Move", "Undo", "Clear", "Zoom in", "Zoom out", "Fit"].map(
      (name) => page.getByRole("button", { name, exact: true }),
    ),
  ];
  for (const part of parts) await expect(part).toBeInViewport({ ratio: 1 });
  const colors = page
    .getByRole("toolbar", { name: "Colors" })
    .getByRole("button");
  await expect(colors).toHaveCount(7);
  for (const color of await colors.all()) {
    await expect(color).toBeInViewport({ ratio: 1 });
  }
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(
    375,
  );
  expect(await overflows(page)).toBe(false);
  // The map gets most of the height, the rails beside it.
  const box = await map.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThan(300);
  const submit = await page
    .getByRole("button", { name: "Submit" })
    .boundingBox();
  expect(submit?.x ?? 0).toBeGreaterThan((box?.x ?? 0) + (box?.width ?? 0));
  await page.screenshot({ path: `${SCREENSHOTS}/painting-phone-side.png` });
});

test("the whole flow fits a 375x667 phone", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "Sign in with Google" }),
  ).toBeInViewport();
  expect(await overflows(page)).toBe(false);
  await page.screenshot({ path: `${SCREENSHOTS}/landing-phone.png` });

  // Two camps of other people's answers: west against east, a few apart.
  await page.evaluate(() => {
    const answers = Array.from({ length: 12 }, (_, index) => ({
      id: String(index + 1),
      colorCount: 3,
      assignment: Array.from({ length: 50 }, (_, piece) =>
        String(
          (piece * 7 + index) % 11 === 0
            ? 2
            : piece < (index % 2 === 0 ? 20 : 30)
              ? 0
              : 1,
        ),
      ).join(""),
      day: Date.UTC(2026, 10, 1 + index),
    }));
    localStorage.setItem("regionally:local:answers", JSON.stringify(answers));
  });
  await signIn(page, 5);

  // Everything for painting is on screen at once, without scrolling: the
  // instructions fold away behind a link.
  const instructions = page.getByText("drag from off the states");
  await expect(instructions).toBeHidden();
  const parts = {
    submit: page.getByRole("button", { name: "Submit" }),
    colors: page.getByRole("toolbar", { name: "Colors" }),
    map: page.locator("svg[role=application]"),
    tools: page.getByRole("toolbar", { name: "Tools" }),
    painted: page.getByTestId("painted"),
  };
  const layout: Record<string, [number, number]> = {};
  for (const [part, locator] of Object.entries(parts)) {
    await expect(locator).toBeInViewport({ ratio: 1 });
    const box = await locator.boundingBox();
    if (box) layout[part] = [Math.round(box.y), Math.round(box.y + box.height)];
  }
  console.log("layout 375x667", JSON.stringify(layout));
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  expect(await overflows(page)).toBe(false);
  await page.getByText("How to paint").click();
  await expect(instructions).toBeVisible();
  await page.getByText("How to paint").click();

  // Paint a few states, then blink the rest.
  await page
    .getByRole("toolbar", { name: "Colors" })
    .getByRole("button", { name: /^Light blue/ })
    .click();
  const map = await parts.map.boundingBox();
  if (!map) throw new Error("no map");
  await gesture(page, [
    [
      [map.x + map.width * 0.15, map.y + map.height * 0.45],
      [map.x + map.width * 0.85, map.y + map.height * 0.45],
    ],
  ]);
  await page.screenshot({ path: `${SCREENSHOTS}/painting-phone.png` });
  await page.getByRole("button", { name: "Submit" }).tap();
  await expect(page.locator("path.flash-unpainted").first()).toBeAttached();
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${SCREENSHOTS}/painting-flash-phone.png` });

  // A finished draft; the dialog fits, with buttons big enough to tap.
  await page.evaluate((draftKey) => {
    localStorage.setItem(
      draftKey,
      "0".repeat(20) + "1".repeat(20) + "4".repeat(10),
    );
  }, DRAFT_KEY);
  await page.reload();
  await expect(page.getByTestId("painted")).toHaveText("50/50");

  // Every state painted but two colors unused: Submit asks for those.
  await page.getByRole("button", { name: "Submit" }).tap();
  await expect(page.getByTestId("missing")).toHaveText(
    "Use 2 more colors to submit.",
  );
  await page.evaluate((draftKey) => {
    localStorage.setItem(
      draftKey,
      "0".repeat(10) +
        "1".repeat(10) +
        "2".repeat(10) +
        "3".repeat(10) +
        "4".repeat(10),
    );
  }, DRAFT_KEY);
  await page.reload();
  const dialog = page.getByRole("dialog", { name: "Submit for good?" });
  await page.getByRole("button", { name: "Submit" }).tap();
  await expect(dialog).toBeVisible();
  await expect(dialog).toBeInViewport({ ratio: 1 });
  for (const name of ["Keep painting", "Submit for good"]) {
    const button = await dialog.getByRole("button", { name }).boundingBox();
    expect(button?.height ?? 0).toBeGreaterThanOrEqual(40);
  }
  await page.screenshot({ path: `${SCREENSHOTS}/submit-dialog-phone.png` });
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "Submit" }).tap();
  await dialog.getByRole("button", { name: "Submit for good" }).tap();

  await expect(page.getByTestId("answer-count")).toHaveText("From 13 answers");
  // No answer used more than 5 colors, so 6 or more regions aren't offered.
  const regions = page.getByRole("group", { name: "Regions" });
  await expect(
    regions.getByRole("button", { name: "5", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    regions.getByRole("button", { name: "6", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByTestId("ways").getByRole("button").first(),
  ).toBeVisible();
  // Their map and the consensus, one above the other.
  const [yours, consensus] = await Promise.all(
    [0, 1].map((index) =>
      page
        .getByTestId("compare-card")
        .getByRole("img")
        .nth(index)
        .boundingBox(),
    ),
  );
  expect(consensus?.y ?? 0).toBeGreaterThan(
    (yours?.y ?? 0) + (yours?.height ?? 0),
  );
  expect(await overflows(page)).toBe(false);
  await page.screenshot({ path: `${SCREENSHOTS}/results-phone.png` });
});

test("a draft using more colors than were dealt is dropped", async ({
  page,
}) => {
  await page.goto("/");
  await page.evaluate(
    ([idKey, googleId, draftKey]) => {
      localStorage.setItem(idKey, googleId);
      localStorage.setItem(draftKey, "6".repeat(50));
    },
    [GOOGLE_ID_KEY, googleIdDealt(2), DRAFT_KEY],
  );
  await page.getByRole("button", { name: "Sign in with Google" }).click();
  await expect(page.getByTestId("painted")).toHaveText("0/50");
  const colors = await page
    .getByRole("toolbar", { name: "Colors" })
    .getByRole("button")
    .count();
  expect(colors).toBe(2);
});

test("a tap names a state on both shared maps, a hold or a scroll doesn't", async ({
  page,
}) => {
  await page.goto("/");
  await page.evaluate(() => {
    const mine = `3-${"0".repeat(20)}${"1".repeat(20)}${"2".repeat(10)}`;
    localStorage.setItem("regionally:local:voters", '["local-user"]');
    localStorage.setItem("regionally:local:account", "local-user");
    localStorage.setItem("regionally:answer:local-user:states", mine);
  });
  await page.goto("/share/#BMAqn4D_cGabWI");
  const pictures = page.getByRole("img");
  const names = page.getByTestId("named");
  await expect(pictures).toHaveCount(2);
  const height = await page.evaluate(() => document.body.scrollHeight);

  for (const tapped of [pictures.first(), pictures.last()]) {
    await page.touchscreen.tap(...(await placeOn(tapped, ...COLORADO)));
    await expect(names).toHaveText([/Colorado/, /Colorado/]);
    await expect(page.locator("[data-highlight]")).toHaveCount(4);
    await page.touchscreen.tap(...(await placeOn(tapped, ...GULF)));
    await expect(names).toHaveCount(0);
  }
  await page.touchscreen.tap(...(await placeOn(pictures.first(), ...COLORADO)));
  await expect(names).toHaveCount(2);
  expect(await page.evaluate(() => document.body.scrollHeight)).toBe(height);
  await page.screenshot({ path: `${SCREENSHOTS}/share-phone.png` });

  // Off the maps, too.
  await page.getByRole("heading", { level: 1 }).tap();
  await expect(names).toHaveCount(0);

  // Holding opens the image's own menu, which nothing here prevents.
  expect(
    await pictures
      .first()
      .evaluate((image) =>
        image.dispatchEvent(
          new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
        ),
      ),
  ).toBe(true);
  const [holdX, holdY] = await placeOn(pictures.first(), ...COLORADO);
  const client = await page.context().newCDPSession(page);
  await client.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: holdX, y: holdY }],
  });
  await page.waitForTimeout(700);
  await client.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await page.waitForTimeout(200);
  await expect(names).toHaveCount(0);

  // A finger dragged over a map scrolls the page.
  await page.evaluate(() => scrollTo(0, 0));
  await page.setViewportSize({ width: 412, height: 600 });
  const from = await placeOn(pictures.first(), ...COLORADO);
  await gesture(page, [[from, [from[0], from[1] - 200]]]);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(10);
  await expect(names).toHaveCount(0);
});

test("a shared map fits a phone either way up, and its states highlight", async ({
  page,
}) => {
  await page.goto("/share/#BMAqn4D_cGabWI");
  for (const part of [
    page.getByRole("img"),
    page.getByRole("link", { name: "Paint your own" }),
    page.getByText("Divide the map yourself"),
  ])
    await expect(part).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 839, height: 412 });
  await page.goto("/share/#BMAqn4D_cGabWI");
  const picture = page.getByRole("img");
  await expect(picture).toHaveCount(1);
  await page.touchscreen.tap(...(await placeOn(picture, ...COLORADO)));
  await expect(page.getByTestId("named")).toContainText("Colorado");
  expect(await overflows(page)).toBe(false);
  await page.screenshot({ path: `${SCREENSHOTS}/share-phone-side.png` });
});
