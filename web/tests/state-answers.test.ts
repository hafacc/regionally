import { beforeAll, describe, expect, it } from "bun:test";
import type { MultiPolygon, Polygon } from "geojson";
import { feature } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import nationAtlas from "us-atlas/nation-albers-10m.json";
import statesAtlas from "us-atlas/states-albers-10m.json";
import type { Account, StoredAnswer } from "../src/lib/backend";
import { containsPoint } from "../src/lib/brush";
import { outlineOf } from "../src/lib/county-atlas";
import {
  deleteTest,
  readDraft,
  readPointsTestDraft,
  readTest,
  readTestDraft,
  voteDraftKey,
  writeDraft,
  writePointsTestDraft,
  writeTest,
  writeTestDraft,
} from "../src/lib/drafts";
import { firestoreBackend } from "../src/lib/firestore-backend";
import { buildLandAtlas, onLand } from "../src/lib/land-atlas";
import { localBackend } from "../src/lib/local-backend";
import { COUNTIES_MAP, STATE_IDS, STATES_MAP } from "../src/lib/maps";
import { decodePoints, emptyParts } from "../src/lib/points";
import {
  buildStatePlaces,
  combinedAnswers,
  stateAnswerAs,
  testAnswerId,
} from "../src/lib/state-answers";
import {
  COUNTIES_VARIANT,
  POINTS_VARIANT,
  STATES_VARIANT,
  VARIANTS,
} from "../src/lib/variants";

const topology = statesAtlas as unknown as Topology;
const places = buildStatePlaces(topology);
/** Each state in a color of its place in the list, 7 colors in all. */
const ASSIGNMENT = STATE_IDS.map((_, index) => index % 7).join("");

function colorOf(fips: string): string {
  return ASSIGNMENT[STATE_IDS.indexOf(fips)];
}

beforeAll(() => {
  const kept = new Map<string, string>();
  globalThis.localStorage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
    clear: () => kept.clear(),
    key: (index: number) => [...kept.keys()][index] ?? null,
    get length() {
      return kept.size;
    },
  };
});

describe("states answers on the other maps", () => {
  it("gives every state a place on its own land", () => {
    const land = buildLandAtlas(nationAtlas as unknown as Topology);
    const shapes = new Map(
      feature(
        topology,
        topology.objects.states as GeometryCollection,
      ).features.map(({ id, geometry }) => [String(id), geometry]),
    );
    STATE_IDS.forEach((fips, state) => {
      const [x, y] = places[state];
      const shape = shapes.get(fips) as Polygon | MultiPolygon;
      expect(containsPoint(outlineOf(shape), x, y), fips).toBe(true);
      expect(onLand(land, x, y), fips).toBe(true);
    });
  });

  it("colors each county as its state, DC's as Maryland", () => {
    const counties = stateAnswerAs("counties", ASSIGNMENT, places);
    expect(counties).toHaveLength(COUNTIES_MAP.pieceIds.length);
    COUNTIES_MAP.pieceIds.forEach((fips, county) => {
      const state = fips.startsWith("11") ? "24" : fips.slice(0, 2);
      expect(counties[county]).toBe(colorOf(state));
    });
  });

  it("puts down one point per state in its color", () => {
    const points = decodePoints(stateAnswerAs("points", ASSIGNMENT, places));
    expect(points?.map(({ color }) => color).join("")).toBe(ASSIGNMENT);
    expect(emptyParts(points ?? [])).toEqual([]);
  });

  it("adds the test as one answer more, another for every weight", () => {
    const answers: StoredAnswer[] = Array.from({ length: 2000 }, (_, n) => ({
      id: String(n + 1),
      colorCount: 7,
      assignment: ASSIGNMENT,
      day: 0,
    }));
    for (const { id } of VARIANTS) {
      const test = {
        colorCount: 7,
        assignment: stateAnswerAs(id, ASSIGNMENT, places),
      };
      expect(combinedAnswers(id, answers, null, places)).toHaveLength(2000);
      const combined = combinedAnswers(id, answers, test, places);
      expect(combined).toHaveLength(2001);
      const added = combined.at(-1);
      expect(added).toMatchObject(test);
      expect(added?.countsAs).toBe(1);
      const tenTimes = combinedAnswers(
        id,
        answers,
        { ...test, countsAs: 10 },
        places,
      ).at(-1);
      expect(tenTimes?.countsAs).toBe(10);
      expect(tenTimes?.id).not.toBe(added?.id);
    }
    // Repainted, it is another answer to the analysis.
    const painted = { colorCount: 7, assignment: ASSIGNMENT };
    expect(testAnswerId("states", painted)).not.toBe(
      testAnswerId("states", {
        ...painted,
        assignment: `1${ASSIGNMENT.slice(1)}`,
      }),
    );
  });
});

describe("tests kept on this device", () => {
  it("are kept per account and map until removed", () => {
    for (const { id } of VARIANTS) {
      const test = {
        colorCount: 7,
        assignment: stateAnswerAs(id, ASSIGNMENT, places),
      };
      expect(readTest("someone", id)).toBeNull();
      writeTest("someone", id, test);
      expect(readTest("someone", id)).toEqual(test);
      expect(readTest("someone-else", id)).toBeNull();
      writeTest("someone", id, { ...test, countsAs: 20 });
      expect(readTest("someone", id)).toEqual({ ...test, countsAs: 20 });
      deleteTest("someone", id);
      expect(readTest("someone", id)).toBeNull();
      // More colors than it says, or another map's.
      writeTest("someone", id, { ...test, colorCount: 3 });
      expect(readTest("someone", id)).toBeNull();
      writeTest("someone", id, { colorCount: 7, assignment: "0123" });
      expect(readTest("someone", id)).toBeNull();
    }
  });

  it("leave the unsubmitted vote alone, and unfinished keep their number of colors", () => {
    const colors = Array.from(ASSIGNMENT, Number);
    writeDraft(voteDraftKey("someone"), colors);
    writeTestDraft("someone", STATES_MAP, 7, colors);
    deleteTest("someone", "states");
    expect(readDraft(voteDraftKey("someone"), STATES_MAP, 7)).toEqual(colors);
    expect(readTestDraft("someone", STATES_MAP)).toBeNull();
    expect(readDraft(voteDraftKey("someone"), STATES_MAP, 6)).toBeNull();

    const counties = COUNTIES_MAP.pieceIds.map((_, index) => index % 4);
    expect(readTestDraft("someone", COUNTIES_MAP)).toBeNull();
    writeTestDraft("someone", COUNTIES_MAP, 5, counties);
    expect(readTestDraft("someone", COUNTIES_MAP)).toEqual({
      colorCount: 5,
      colors: counties,
    });
    writeTestDraft("someone", COUNTIES_MAP, 3, counties);
    expect(readTestDraft("someone", COUNTIES_MAP)).toBeNull();

    expect(readPointsTestDraft("someone")).toBeNull();
    writePointsTestDraft("someone", 6, []);
    expect(readPointsTestDraft("someone")).toEqual({
      colorCount: 6,
      points: [],
    });
    writePointsTestDraft("someone", 4, [{ x: 480, y: 280, color: 3 }]);
    expect(readPointsTestDraft("someone")?.points).toHaveLength(1);
    writePointsTestDraft("someone", 3, [{ x: 480, y: 280, color: 3 }]);
    expect(readPointsTestDraft("someone")).toBeNull();
  });
});

describe("answers", () => {
  const account: Account = { uid: "someone", googleId: "someone", name: "" };

  it("are refused on the counties and the points, whichever the backend", async () => {
    for (const backend of [localBackend(), firestoreBackend()]) {
      for (const variant of [COUNTIES_VARIANT, POINTS_VARIANT]) {
        await expect(
          backend.submit(
            account,
            variant,
            7,
            stateAnswerAs(variant.id, ASSIGNMENT, places),
          ),
        ).rejects.toThrow("takes no answers yet");
        expect(await localBackend().answers(variant)).toEqual([]);
      }
    }
  });

  it("are taken on the states", async () => {
    const backend = localBackend();
    await backend.submit(account, STATES_VARIANT, 7, ASSIGNMENT);
    expect(await backend.answers(STATES_VARIANT)).toHaveLength(1);
  });
});
