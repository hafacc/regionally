import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { MAX_COLORS } from "../src/lib/maps";

type Rgba = [number, number, number, number];

const [light, dark] = readFileSync(
  new URL("../src/app.css", import.meta.url),
  "utf8",
).split("@media (prefers-color-scheme: dark)");

/** A color's value in one theme's part of `app.css`. */
function color(theme: string, name: string): Rgba {
  const value = new RegExp(`--color-${name}: ([^;]+);`).exec(theme)?.[1] ?? "";
  if (value.startsWith("#")) {
    const [red, green, blue] = [1, 3, 5].map((start) =>
      Number.parseInt(value.slice(start, start + 2), 16),
    );
    return [red, green, blue, 1];
  } else {
    const [red, green, blue, alpha] = value.match(/[\d.]+/g)?.map(Number) ?? [];
    return [red, green, blue, alpha];
  }
}

/** Relative luminance, as WCAG defines it. */
function luminance(channels: readonly number[]): number {
  const [red, green, blue] = channels.map((channel) => {
    const share = channel / 255;
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** The contrast ratio of a see-through line drawn on a color with that color. */
function contrast(line: Rgba, under: Rgba): number {
  const mixed = [0, 1, 2].map(
    (channel) => line[channel] * line[3] + under[channel] * (1 - line[3]),
  );
  const [brighter, darker] = [luminance(mixed), luminance(under)].sort(
    (left, right) => right - left,
  );
  return (brighter + 0.05) / (darker + 0.05);
}

/** The colors a component draws its lines in, by the names in `app.css`. */
function lineColors(file: string): string[] {
  const source = readFileSync(
    new URL(`../src/lib/${file}`, import.meta.url),
    "utf8",
  );
  return [...source.matchAll(/"--color-((?:state|county|piece)-\w+)"/g)].map(
    ([, name]) => name,
  );
}

describe("the lines on the counties, painted, unpainted and in the results", () => {
  for (const [theme, css] of [
    ["light", light],
    ["dark", dark],
  ] as const) {
    it(`state lines stand out more than county lines in ${theme} mode`, () => {
      const land = Array.from(
        { length: MAX_COLORS },
        (_, group) => `group-${group}`,
      );
      for (const name of [...land, "unpainted-counties"]) {
        const under = color(css, name);
        const state = contrast(color(css, "state-ink"), under);
        const county = contrast(color(css, "county-ink"), under);
        expect(state, name).toBeGreaterThan(2.5);
        expect(state, name).toBeGreaterThan(1.9 * county);
        expect(county, name).toBeGreaterThan(1.2);
      }
    });
  }

  it("the painter and the results draw them in those colors", () => {
    for (const file of ["components/county-painter.svelte", "map-picture.ts"]) {
      const inks = lineColors(file).filter((name) => name.endsWith("-ink"));
      expect(inks, file).toEqual(["county-ink", "state-ink"]);
    }
  });
});
