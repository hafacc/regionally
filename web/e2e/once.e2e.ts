import { expect, type Page, test } from "@playwright/test";
import { type Input, openAdmin, paintTest, seedStates } from "./accounts.ts";
import { encodePoints, PLACES } from "./points-map.ts";

/** What the recorder has seen since it was last emptied. */
interface Seen {
  /** Each result below: its map's pixels, hashed, with its heading and its count of answers. */
  results: string[];
  /** Each consensus beside the test: its map's pixels, hashed, with its agreement. */
  beside: string[];
  /** How full each progress bar was, in percent, one list per bar and click. */
  bars: number[][];
}

/** Note every map, and the words that go with it, that a page puts up. */
function record(): void {
  const seen: Seen = { results: [], beside: [], bars: [] };
  Object.assign(window, { seen });
  const bars = new Map<Element, number[]>();
  const hashes = new WeakMap<HTMLCanvasElement, number>();
  // A map is a canvas when it goes up, and an image of it only later.
  const hashOf = (canvas: HTMLCanvasElement): number => {
    let hash = hashes.get(canvas);
    if (hash === undefined) {
      hash = 0;
      for (const character of canvas.toDataURL())
        hash = (hash * 31 + character.charCodeAt(0)) | 0;
      hashes.set(canvas, hash);
    }
    return hash;
  };
  const latest = { results: 0, beside: 0 };
  const last = { results: "", beside: "" };
  const note = (kind: "results" | "beside", map: Element, words: string) => {
    const canvas = map.querySelector("canvas");
    if (canvas) latest[kind] = hashOf(canvas);
    const shown = `${latest[kind]} ${words}`;
    if (latest[kind] !== 0 && last[kind] !== shown) {
      last[kind] = shown;
      seen[kind].push(shown);
    }
  };
  const look = () => {
    const count = document.querySelector("[data-testid=answer-count]");
    const card = count?.parentElement?.parentElement;
    const map = card?.querySelector("[data-map-image]");
    if (count?.parentElement && map)
      note("results", map, count.parentElement.innerText);
    const compare = document.querySelector("[data-testid=compare-card]");
    const other = compare?.querySelectorAll("[data-map-image]")[1];
    const agreement = compare?.querySelector("[data-testid=agreement]");
    if (other && agreement) note("beside", other, agreement.textContent ?? "");
    for (const bar of document.querySelectorAll("[role=progressbar]")) {
      let filled = bars.get(bar);
      if (!filled) {
        filled = [];
        bars.set(bar, filled);
        seen.bars.push(filled);
      }
      const now = Number(bar.getAttribute("aria-valuenow") ?? 0);
      if (filled.at(-1) !== now) filled.push(now);
    }
  };
  // Another choice starts over a bar that is up.
  document.addEventListener("click", () => bars.clear(), true);
  new MutationObserver(look).observe(document, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  });
}

/** What has been put up since the last call, once everything is worked out. */
async function shownSince(page: Page): Promise<Seen> {
  await expect(page.getByTestId("answer-count")).toBeVisible({
    timeout: 240_000,
  });
  await expect(page.locator("[aria-busy=true]")).toHaveCount(0, {
    timeout: 240_000,
  });
  await expect(page.locator("[data-map-image] canvas")).toHaveCount(0);
  const seen = await page.evaluate(() => {
    const { seen: noted } = window as unknown as { seen: Seen };
    const copy = structuredClone(noted);
    noted.results = [];
    noted.beside = [];
    noted.bars.length = 0;
    return copy;
  });
  for (const filled of seen.bars)
    expect(filled).toEqual(filled.toSorted((one, other) => one - other));
  return seen;
}

const [west, east] = [300, 800].map((x) => ({ x, y: 250 }));
const [alaska, hawaii] = [PLACES.alaska, PLACES.hawaii].map(([x, y]) => ({
  x,
  y,
}));

/** Each input, and tests of it with 2 and with 3 colors. */
const INPUTS: readonly {
  input: Input;
  two: string;
  three: string;
}[] = [
  {
    input: "States",
    two: "01".repeat(25),
    three: `${"012".repeat(16)}01`,
  },
  {
    input: "Counties",
    two: "01".repeat(1571),
    three: `${"012".repeat(1047)}0`,
  },
  {
    input: "Points",
    two: encodePoints([
      { ...west, color: 0 },
      { ...east, color: 1 },
      { ...alaska, color: 0 },
      { ...hawaii, color: 0 },
    ]),
    three: encodePoints([
      { ...west, color: 0 },
      { ...east, color: 1 },
      { ...alaska, color: 2 },
      { ...hawaii, color: 0 },
    ]),
  },
];

for (const { input, two, three } of INPUTS) {
  test(`each ${input.toLowerCase()} result goes up once, when it is final`, async ({
    page,
  }) => {
    await page.addInitScript(record);
    await paintTest(page, 3, input);
    await seedStates(page);
    const key = `regionally:test:local-user:${input.toLowerCase()}`;
    const draftKey = key.replace("test", "test-draft");
    const keep = (at: string, value: string) =>
      page.evaluate(
        ([place, kept]) => localStorage.setItem(place, kept),
        [at, value],
      );
    await keep(key, `3-${three}`);

    // The first load, on the test's own number of regions; the states come up
    // before the others.
    await page.reload();
    await openAdmin(page, "States");
    let first = await shownSince(page);
    if (input !== "States") {
      await page.getByRole("button", { name: input }).click();
      first = await shownSince(page);
    }
    expect(first.results).toHaveLength(1);
    expect(first.beside).toHaveLength(1);

    // Another number of regions leaves the comparison alone.
    const regions = page.getByRole("group", { name: "Regions" });
    await regions.getByRole("button", { name: "2" }).click();
    const fewer = await shownSince(page);
    expect(fewer.results).toHaveLength(1);
    expect(fewer.results[0]).toContain("2 regions");
    expect(fewer.beside).toEqual([]);

    // Counting the test again changes both, each on its own number.
    await page
      .getByRole("group", { name: "Test counts as" })
      .getByRole("button", { name: "50", exact: true })
      .click();
    const counted = await shownSince(page);
    expect(counted.results).toHaveLength(1);
    expect(counted.results[0]).toContain("counted 50 times");
    expect(counted.beside.length).toBeLessThanOrEqual(1);

    if (input === "Points") {
      // Changing your mind leaves both as they were.
      await page.getByRole("button", { name: "Mean" }).click();
      await page.waitForTimeout(1000);
      await page.getByRole("button", { name: "Median" }).click();
      const unchanged = await shownSince(page);
      expect([unchanged.results, unchanged.beside]).toEqual([[], []]);

      // Mean, then more tries of it.
      await page.getByRole("button", { name: "Mean" }).click();
      const mean = await shownSince(page);
      expect(mean.results).toHaveLength(1);
      expect(mean.beside).toHaveLength(1);
      await page
        .getByRole("group", { name: "Tries" })
        .getByRole("button", { name: "3" })
        .click();
      await expect(page.getByTestId("progress").first()).toContainText(
        /Try [23] of 3\. /,
      );
      const tried = await shownSince(page);
      expect(tried.results.length).toBeLessThanOrEqual(1);
      expect(tried.beside.length).toBeLessThanOrEqual(1);
      await page.getByRole("button", { name: "Median" }).click();
      await shownSince(page);
    }

    // A new test, with another number of colors.
    await keep(draftKey, `2-${two}`);
    await page.getByRole("button", { name: "Repaint the test" }).click();
    await page.getByRole("button", { name: "Submit test" }).click();
    const repainted = await shownSince(page);
    expect(repainted.results).toHaveLength(1);
    expect(repainted.beside).toHaveLength(1);
  });
}
