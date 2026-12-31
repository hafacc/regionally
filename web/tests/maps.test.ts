import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import type { Topology } from "topojson-specification";
import atlas from "us-atlas/counties-albers-10m.json";
import statesAtlas from "us-atlas/states-albers-10m.json";
import { buildAtlas, shapesFor } from "../src/lib/atlas";
import { colorCountFor, decodeRecord, encodeRecord } from "../src/lib/backend";
import {
  ALL_COUNTY_IDS,
  COUNTIES_MAP,
  decodeAssignment,
  encodeAssignment,
  MAX_COLORS,
  MIN_COLORS,
  pieceWeights,
  STATE_IDS,
  STATES_MAP,
} from "../src/lib/maps";
import { VARIANTS } from "../src/lib/variants";

describe("maps", () => {
  it("covers exactly the counties us-atlas draws", () => {
    const topology = atlas as unknown as Topology;
    const counties = topology.objects.counties;
    if (counties.type !== "GeometryCollection") throw new Error("no counties");
    const atlasIds = counties.geometries
      .map((county) => String(county.id))
      .sort();
    expect([...ALL_COUNTY_IDS]).toEqual(atlasIds);
  });

  it("has the 50 states, without DC, as the states map's pieces", () => {
    expect(STATE_IDS).toHaveLength(50);
    expect(STATE_IDS).not.toContain("11");
  });

  it("has a shape for every state, DC drawn within Maryland", () => {
    const projected = buildAtlas(statesAtlas as unknown as Topology);
    expect(shapesFor(STATES_MAP, projected)).toHaveLength(50);
    expect(projected.shapes.has("11")).toBe(false);
  });

  it("counts DC's land area and population in Maryland's", () => {
    const marylandCounties = ALL_COUNTY_IDS.filter((fips) =>
      fips.startsWith("24"),
    );
    for (const kind of ["area", "population"] as const) {
      const counties = pieceWeights(marylandCounties, kind).reduce(
        (sum, weight) => sum + weight,
        0,
      );
      expect(pieceWeights(["24"], kind)[0]).toBe(
        counties + pieceWeights(["11001"], kind)[0],
      );
    }
  });

  it("matches the number of states the security rules check", () => {
    const rules = readFileSync(
      new URL("../../firebase/firestore.rules", import.meta.url),
      "utf8",
    );
    const [, size] = rules.match(/\]\{(\d+)\}'\)/) ?? [];
    expect(Number(size)).toBe(STATES_MAP.pieceIds.length);
  });

  it("has a positive land area and population for every piece", () => {
    for (const map of [STATES_MAP, COUNTIES_MAP]) {
      for (const kind of ["area", "population"] as const) {
        expect(
          pieceWeights(map.pieceIds, kind).every((weight) => weight > 0),
        ).toBe(true);
      }
    }
  });

  it("sums a state's counties for its land area and population", () => {
    const delaware = pieceWeights(["10"], "population")[0];
    const counties = pieceWeights(["10001", "10003", "10005"], "population");
    expect(delaware).toBe(counties[0] + counties[1] + counties[2]);
  });

  it("deals 2 to 7 colors, the same each time for a Google id", async () => {
    const seen = new Set<number>();
    for (let index = 0; index < 400; index++) {
      const googleId = `person${index}`;
      const dealt = await colorCountFor(googleId);
      expect(await colorCountFor(googleId)).toBe(dealt);
      seen.add(dealt);
    }
    expect([...seen].sort()).toEqual(
      Array.from(
        { length: MAX_COLORS - MIN_COLORS + 1 },
        (_, index) => MIN_COLORS + index,
      ),
    );
  });

  it("never deals an account another number of colors", async () => {
    // Worked out before the counties and points existed.
    const dealt = await Promise.all(
      ["person0", "person1", "person2", "person3"].map(colorCountFor),
    );
    expect(dealt).toEqual([2, 3, 3, 7]);
  });

  it("lists the same admin only maps as the security rules", () => {
    const rules = readFileSync(
      new URL("../../firebase/firestore.rules", import.meta.url),
      "utf8",
    );
    const [, listed] =
      /function adminOnly\(v\) \{\s*return v in \[(.*)\];/.exec(rules) ?? [];
    expect(listed).toBe(
      VARIANTS.filter((variant) => variant.adminOnly)
        .map((variant) => `'${variant.id}'`)
        .join(", "),
    );
  });

  it("stores an answer as one digit per piece and reads it back", () => {
    const colors = [0, 6, 3, 1];
    expect(encodeAssignment(colors)).toBe("0631");
    expect(Array.from(decodeAssignment("0631"))).toEqual(colors);
    expect(() => encodeAssignment([0, -1])).toThrow();
    expect(() => encodeAssignment([0, 7])).toThrow();
  });

  it("packs an answer into a record and reads it back", () => {
    const answer = {
      id: "12",
      colorCount: 3,
      assignment: `${"012".repeat(16)}00`,
      day: Date.UTC(2026, 11, 1),
    };
    const record = encodeRecord(answer);
    expect(record).toBe(`12:3:${answer.assignment}:20261201`);
    expect(decodeRecord(record)).toEqual(answer);
    expect(decodeRecord("12:8:0:20261201")).toBeNull();
    expect(decodeRecord(`${record}:extra`)).toBeNull();
  });
});
