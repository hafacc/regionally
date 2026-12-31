import { describe, expect, it } from "bun:test";
import { computeConsensus } from "../../functions/src/compute";
import { syntheticAnswers } from "../scripts/synthetic";
import { analysisMap, Engine } from "../src/lib/analysis/engine";
import { PointsEngine, pointsLand } from "../src/lib/analysis/points-engine";
import { loadCountyPlaces } from "../src/lib/analysis/rasterize";
import { storedPieceCount } from "../src/lib/backend";
import {
  ALL_TRIES,
  DEFAULT_POINTS_LOSS,
  defaultRequest,
  readStoredConsensus,
  type StoredConsensus,
  waysResult,
} from "../src/lib/consensus";
import { loadLandAtlas } from "../src/lib/land-atlas";
import { encodePoints } from "../src/lib/points";
import {
  COUNTIES_VARIANT,
  POINTS_VARIANT,
  STATES_VARIANT,
} from "../src/lib/variants";

/** A computed result as the daily run stores it, then read back as a browser reads it. */
function storedAndRead(
  computed: NonNullable<Awaited<ReturnType<typeof computeConsensus>>>,
  groupCount: number,
  pieceCount: number | undefined,
): StoredConsensus | null {
  const stamped = {
    ...computed,
    computedAt: Date.UTC(2026, 11, 1),
    version: "test",
  };
  return readStoredConsensus(
    JSON.parse(JSON.stringify(stamped)),
    groupCount,
    pieceCount,
  );
}

describe("the daily run", () => {
  for (const [variant, count, groupCount] of [
    [STATES_VARIANT, 60, 4],
    [COUNTIES_VARIANT, 20, 3],
  ] as const) {
    it(`stores the ${variant.id}' ranked ways the browser works out with the default options`, async () => {
      const answers = syntheticAnswers(variant.id, count);
      const computed = await computeConsensus(variant.id, groupCount, answers);
      expect(computed?.kind).toBe("ways");
      const stored =
        computed &&
        storedAndRead(computed, groupCount, storedPieceCount(variant));
      expect(stored?.kind).toBe("ways");

      // What the results page asks its worker for.
      const browser = new Engine().compute(
        await analysisMap(variant.id, loadCountyPlaces),
        defaultRequest(
          variant.id as "states" | "counties",
          groupCount,
          answers,
        ),
      );
      expect(browser?.ways.length).toBeGreaterThan(1);
      const shown = stored?.kind === "ways" ? waysResult(stored) : null;
      expect(shown?.ways).toEqual(browser?.ways ?? []);
      expect(shown?.answerCount).toBe(count);
      expect(shown?.sampleSize).toBe(browser?.sampleSize ?? 0);
    }, 120_000);
  }

  it("stores the points map the browser works out with the default similarity, the search from the answers included", async () => {
    // Two colors split along a line a little apart in each, so the search,
    // started from each answer too, settles quickly.
    const answers = [500, 540].map((line, index) => ({
      id: String(index + 1),
      assignment: encodePoints(
        [150, 260, 370].flatMap((y) => [
          { x: line - 40, y, color: 0 },
          { x: line + 40, y, color: 1 },
        ]),
      ),
    }));
    const groupCount = 2;
    const computed = await computeConsensus(
      POINTS_VARIANT.id,
      groupCount,
      answers,
    );
    const stored = computed && storedAndRead(computed, groupCount, undefined);
    expect(stored?.kind).toBe("points");

    // One try at a time, as the page asks for them, each on a new engine that
    // carries on from the last, as after a search is stopped.
    const land = pointsLand(await loadLandAtlas());
    let latest: ReturnType<PointsEngine["compute"]> = null;
    for (let tries = 1; tries <= ALL_TRIES[DEFAULT_POINTS_LOSS]; tries++) {
      const next = new PointsEngine().compute(land, {
        answers,
        groupCount,
        lossKind: DEFAULT_POINTS_LOSS,
        tries,
        found: latest ?? undefined,
      });
      expect(next?.tries).toBe(tries);
      expect(next?.loss).toBeLessThanOrEqual(
        latest?.loss ?? Number.POSITIVE_INFINITY,
      );
      latest = next;
    }
    const shown = stored?.kind === "points" ? stored : null;
    expect(shown?.points).toEqual(latest?.points ?? []);
    expect(shown?.loss).toBe(latest?.loss ?? -1);
    expect(shown?.answerCount).toBe(answers.length);
  }, 300_000);

  it("reads back only what has the stored shape", () => {
    const run = {
      answerCount: 3,
      sampleSize: 3,
      computedAt: 1,
      version: "v",
      millis: 2,
    };
    const ways = {
      kind: "ways",
      ways: [{ labels: "0101", loss: 0.25 }],
      ...run,
    };
    expect(readStoredConsensus(ways, 2, 4)).toEqual(ways as StoredConsensus);
    // Too few pieces, a group past k, or no answers.
    expect(readStoredConsensus(ways, 2, 5)).toBeNull();
    expect(
      readStoredConsensus(
        { ...ways, ways: [{ labels: "0102", loss: 0.25 }] },
        2,
        4,
      ),
    ).toBeNull();
    expect(readStoredConsensus({ ...ways, answerCount: 0 }, 2, 4)).toBeNull();
    // A Firestore `Timestamp` reads as its milliseconds.
    expect(
      readStoredConsensus({ ...ways, computedAt: { toMillis: () => 5 } }, 2, 4)
        ?.computedAt,
    ).toBe(5);
    const points = {
      kind: "points",
      points: [{ x: 300.5, y: 200, color: 1 }],
      loss: 0.1,
      ...run,
    };
    expect(readStoredConsensus(points, 2)).toEqual(points as StoredConsensus);
    expect(readStoredConsensus(points, 1)).toBeNull();
    expect(readStoredConsensus({ ...points, points: [] }, 2)).toBeNull();
  });
});
