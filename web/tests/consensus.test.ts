import { describe, expect, it } from "bun:test";
import type { Topology } from "topojson-specification";
import countyTopology from "us-atlas/counties-albers-10m.json";
import { deduplicated, indexAnswers } from "../src/lib/analysis/answer-index";
import { SummaryScorer } from "../src/lib/analysis/cheap";
import { analysisMap, Engine } from "../src/lib/analysis/engine";
import {
  columnWeights,
  FactorScorer,
  factorProduct,
} from "../src/lib/analysis/factor";
import { spectralPositions } from "../src/lib/analysis/positions";
import { seededRandom } from "../src/lib/analysis/random";
import { countyPlaces } from "../src/lib/analysis/rasterize";
import type { ExactScorer } from "../src/lib/analysis/scorer";
import { groupingDistance } from "../src/lib/analysis/search";
import {
  emptySummary,
  foldAnswers,
  LOSS_KIND_IDS,
  meanMatrix,
  shares,
} from "../src/lib/analysis/summary";
import {
  COUNTIES_MAP,
  encodeAssignment,
  pieceWeights,
  STATES_MAP,
} from "../src/lib/maps";
import { type Camp, campCut, twoCamps } from "./two-camps";

const statesWeights = pieceWeights(STATES_MAP.pieceIds, "area");
const statesShares = shares(statesWeights);
const statesAnswers = twoCamps(STATES_MAP, 14, 9, seededRandom(5));

/** Random moves of a scorer, checking it against `expected` after each. */
function checkMoves(
  scorer: SummaryScorer | FactorScorer | ExactScorer,
  expected: (labels: Int8Array) => number,
  seed: number,
  steps = 150,
): void {
  const random = seededRandom(seed);
  for (let step = 0; step < steps; step++) {
    const piece = Math.floor(random() * scorer.pieceCount);
    const target = Math.floor(random() * scorer.groupCount);
    if (!scorer.canMove(piece) || target === scorer.labels[piece]) continue;
    const before = scorer.score();
    const delta = scorer.moveDelta(piece, target);
    scorer.move(piece, target, delta);
    expect(scorer.score() - before).toBeCloseTo(delta, 9);
    expect(scorer.score()).toBeCloseTo(expected(scorer.labels), 9);
  }
}

describe("factor scorer", () => {
  for (const lossKind of LOSS_KIND_IDS) {
    it(`matches the summary scorer on the states (${lossKind})`, () => {
      const summary = emptySummary(STATES_MAP.pieceIds.length);
      foldAnswers([summary], [statesShares], statesAnswers, [lossKind]);
      const dense = new SummaryScorer(meanMatrix(summary), statesShares, 4);
      const index = indexAnswers(
        deduplicated(statesAnswers),
        STATES_MAP.pieceIds.length,
      );
      const factor = new FactorScorer(
        index,
        columnWeights(index, statesShares, lossKind),
        statesShares,
        4,
      );
      expect(factor.trace).toBeCloseTo(dense.trace, 12);
      const random = seededRandom(9);
      const start = Int8Array.from(STATES_MAP.pieceIds, (_, piece) =>
        piece < 4 ? piece : Math.floor(random() * 4),
      );
      dense.load(start);
      factor.load(start);
      const denseScore = (labels: Int8Array) => {
        dense.load(labels);
        return dense.score();
      };
      checkMoves(factor, denseScore, 10);
      for (let piece = 0; piece < factor.pieceCount; piece++) {
        expect(factor.bestMove(piece, 1)).toBe(dense.bestMove(piece, 1));
        expect(factor.lastBestDelta).toBeCloseTo(dense.lastBestDelta, 12);
      }
    });
  }

  it("places pieces as the dense summary does", () => {
    const summary = emptySummary(STATES_MAP.pieceIds.length);
    foldAnswers([summary], [statesShares], statesAnswers);
    const index = indexAnswers(
      deduplicated(statesAnswers),
      STATES_MAP.pieceIds.length,
    );
    const dense = spectralPositions(meanMatrix(summary), statesShares, 6);
    const factor = spectralPositions(
      factorProduct(index, columnWeights(index, statesShares, "information")),
      statesShares,
      6,
    );
    // Same subspace, so the same distances between pieces.
    for (let first = 0; first < 10; first++) {
      for (let second = 10; second < 20; second++) {
        const distance = (coordinates: Float64Array) => {
          let sum = 0;
          for (let axis = 0; axis < 6; axis++) {
            sum +=
              (coordinates[first * 6 + axis] -
                coordinates[second * 6 + axis]) **
              2;
          }
          return sum;
        };
        expect(distance(factor.coordinates)).toBeCloseTo(
          distance(dense.coordinates),
          6,
        );
      }
    }
  });
});

/** Land counties weigh, as the counties' results do by default. */
const landWeights = pieceWeights(COUNTIES_MAP.pieceIds, "area");
const totalLand = landWeights.reduce((sum, weight) => sum + weight, 0);
const cuts: Record<Camp, Int8Array> = {
  west: campCut(COUNTIES_MAP, "west"),
  east: campCut(COUNTIES_MAP, "east"),
};
/** Share of the land a way puts apart from a camp's cut. */
const landOff = (labels: Int8Array, camp: Camp) =>
  groupingDistance(labels, cuts[camp], 2, landWeights) / totalLand;

describe.each([["counties", 30, 20]] as const)(
  "two camps on the %s map, %d west to %d east",
  (id, west, east) => {
    const random = seededRandom(west * 13 + east);
    const answers = twoCamps(COUNTIES_MAP, west, east, random).map(
      (labels, index) => ({
        id: String(index + 1),
        assignment: encodeAssignment(labels),
      }),
    );
    const engine = new Engine();
    const results = (async () => {
      const map = await analysisMap(id, async () =>
        countyPlaces(countyTopology as unknown as Topology),
      );
      const request = {
        mapId: id,
        answers,
        weightKind: "area",
        groupCount: 2,
        groupTies: true,
      } as const;
      return {
        cheap: engine.compute(map, { ...request, method: "cheap" }),
        exact: engine.compute(map, { ...request, method: "exact" }),
        nearby: engine.compute(map, {
          ...request,
          method: "exact",
          nearbyMoves: true,
        }),
      };
    })();

    for (const method of ["cheap", "exact", "nearby"] as const) {
      it(`${method}: puts the bigger camp's cut first`, async () => {
        const result = (await results)[method];
        expect(result).not.toBeNull();
        expect(
          landOff(result?.ways[0].labels as Int8Array, "west"),
        ).toBeLessThan(0.02);
      });

      it(`${method}: groups the ways near each cut together`, async () => {
        const result = (await results)[method];
        const leaders = (result?.ties ?? []).map(
          ({ leader }) => result?.ways[leader].labels as Int8Array,
        );
        const near = (camp: Camp) =>
          leaders.filter((labels) => landOff(labels, camp) < 0.005).length;
        expect(near("west")).toBe(1);
        expect(near("east")).toBeLessThanOrEqual(1);
      });
    }

    // With any move tried, no start the search makes polishes into it.
    it("nearby: lists the other camp's cut, behind", async () => {
      const ways = (await results).nearby?.ways ?? [];
      const other = ways.findIndex((way) => landOff(way.labels, "east") < 0.01);
      expect(other).toBeGreaterThan(0);
    });
  },
);
