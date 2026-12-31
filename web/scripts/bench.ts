/**
 * Time the analysis against the number of answers. Times are CPU time of
 * this process, so a busy machine doesn't inflate them.
 *
 * On the states: folding answers into the pair summary, positions, and both
 * methods' search over every weighting and every k, all at once (the page
 * works out one at a time). On the counties: the time to the
 * first result the page shows, as the worker works it out (decoding every
 * answer, the positions, then the exact method for 4 regions by land area,
 * the fast method's search first), once with any move tried and once with
 * moves kept nearby, each on a fresh engine.
 *
 * On the points: the time to the first result the page shows, the
 * consensus for 4 regions from every answer, on a fresh engine, with each
 * loss; then the time the rest of the tries take, and how far above the
 * least any map could reach (`mixBound`) the median loss's best then is.
 *
 * Answers are synthetic: each paints 2 to 7 regions as the Voronoi cells of
 * random states' or counties' centers, or as 2 to 7 colors of 6 to 25 points
 * at random places on the land, so they disagree the way real answers might.
 * Run from `web/` with `bun bench [counties|points] [counts...]`, e.g.
 * `bun bench 64 256 1024` or `bun bench points 100 1000`.
 */

import type { Topology } from "topojson-specification";
import countyTopology from "us-atlas/counties-albers-10m.json";
import { analysisMap, Engine } from "../src/lib/analysis/engine";
import {
  MIX_SAMPLE_SIZE,
  POINTS_LOSS_KIND_IDS,
  prepareMix,
} from "../src/lib/analysis/point-consensus";
import { PointsEngine, pointsLand } from "../src/lib/analysis/points-engine";
import { seededRandom } from "../src/lib/analysis/random";
import { countyPlaces } from "../src/lib/analysis/rasterize";
import { Weighting } from "../src/lib/analysis/run";
import { answerHash, EXACT_SAMPLE_SIZE } from "../src/lib/analysis/sample";
import {
  emptySummary,
  foldAnswers,
  type PairSummary,
  shares,
} from "../src/lib/analysis/summary";
import { ALL_TRIES } from "../src/lib/consensus";
import { loadLandAtlas } from "../src/lib/land-atlas";
import {
  MAX_COLORS,
  MIN_COLORS,
  pieceWeights,
  STATES_MAP,
  WEIGHT_KIND_IDS,
  type WeightKind,
} from "../src/lib/maps";
import { decodePoints } from "../src/lib/points";
import { mixBound } from "./mix-bound";
import { syntheticAnswers, voronoiAnswer } from "./synthetic";

const map = STATES_MAP;

/** CPU milliseconds used by this process so far. */
const cpu = () => process.cpuUsage().user / 1000;
const seconds = (millis: number) => (millis / 1000).toFixed(1);

const [first, ...rest] = process.argv.slice(2);
if (first === "points") {
  const land = pointsLand(await loadLandAtlas());
  for (const count of rest.length > 0 ? rest.map(Number) : [100, 1000]) {
    const answers = syntheticAnswers("points", count);
    for (const lossKind of POINTS_LOSS_KIND_IDS) {
      const started = cpu();
      let last = started;
      let lastStage = "decode";
      const stages: string[] = [];
      const engine = new PointsEngine();
      engine.compute(
        land,
        { answers, groupCount: 4, lossKind },
        ({ doing }) => {
          const [stage] = doing.split(":");
          if (stage === lastStage) return;
          const now = cpu();
          stages.push(`${lastStage} ${seconds(now - last)}s`);
          last = now;
          lastStage = stage;
        },
      );
      stages.push(`${lastStage} ${seconds(cpu() - last)}s`);
      console.log(
        [
          `points ${lossKind} answers ${count}`,
          ...stages,
          `first result ${seconds(cpu() - started)}s`,
        ].join(" | "),
      );
      const trying = cpu();
      const best = engine.compute(land, {
        answers,
        groupCount: 4,
        lossKind,
        tries: ALL_TRIES[lossKind],
      });
      const more = seconds(cpu() - trying);
      let above = "";
      if (lossKind === "absolute" && best) {
        // The answers the search read.
        const read = answers
          .toSorted(
            (one, other) =>
              answerHash(one.id, "points") - answerHash(other.id, "points"),
          )
          .slice(0, MIX_SAMPLE_SIZE)
          .map(({ assignment }) => decodePoints(assignment) ?? []);
        const bound = mixBound(prepareMix(land, read), 4);
        above = ` | at most ${((best.loss / bound - 1) * 100).toFixed(1)}% above the best possible`;
      }
      console.log(
        `points ${lossKind} answers ${count} | every try ${more}s more${above}`,
      );
    }
  }
  process.exit(0);
}
if (first === "counties") {
  const places = countyPlaces(countyTopology as unknown as Topology);
  const analyzed = await analysisMap(first, async () => places);
  for (const count of rest.length > 0 ? rest.map(Number) : [100, 1000]) {
    const answers = syntheticAnswers("counties", count);
    for (const nearbyMoves of [false, true]) {
      const stages: string[] = [];
      const started = cpu();
      let last = started;
      let lastStage = "decode";
      new Engine().compute(
        analyzed,
        {
          mapId: first,
          answers,
          weightKind: "area",
          groupCount: 4,
          method: "exact",
          nearbyMoves,
        },
        ({ doing }) => {
          if (doing === lastStage) return;
          const now = cpu();
          stages.push(`${lastStage} ${seconds(now - last)}s`);
          last = now;
          lastStage = doing;
        },
      );
      stages.push(`${lastStage} ${seconds(cpu() - last)}s`);
      console.log(
        [
          `${first} answers ${count}, moves ${nearbyMoves ? "nearby" : "anywhere"}`,
          ...stages,
          `first result ${seconds(cpu() - started)}s`,
        ].join(" | "),
      );
    }
  }
  process.exit(0);
}

const counts = process.argv.slice(2).map(Number);
const weights = Object.fromEntries(
  WEIGHT_KIND_IDS.map((kind) => [kind, pieceWeights(map.pieceIds, kind)]),
) as Record<WeightKind, Float64Array>;
const pieceShares = WEIGHT_KIND_IDS.map((kind) => shares(weights[kind]));
const groupCounts = Array.from(
  { length: MAX_COLORS - MIN_COLORS + 1 },
  (_, index) => MIN_COLORS + index,
);

for (const count of counts.length > 0 ? counts : [64, 256, 1024]) {
  const random = seededRandom(count);
  const answers = Array.from({ length: count }, () => voronoiAnswer(random));
  const summaries = Object.fromEntries(
    WEIGHT_KIND_IDS.map((kind) => [kind, emptySummary(map.pieceIds.length)]),
  ) as Record<WeightKind, PairSummary>;
  const started = cpu();
  foldAnswers(
    WEIGHT_KIND_IDS.map((kind) => summaries[kind]),
    pieceShares,
    answers,
  );
  const fold = cpu() - started;
  const sample = answers.slice(0, EXACT_SAMPLE_SIZE);
  const spent = { positions: 0, cheap: 0, exact: 0 };
  /** Do one part of the work, adding the time it takes to `part`. */
  const timed = <Result>(part: keyof typeof spent, work: () => Result) => {
    const before = cpu();
    const result = work();
    spent[part] += cpu() - before;
    return result;
  };
  for (const weightKind of WEIGHT_KIND_IDS) {
    const weighting = timed(
      "positions",
      () =>
        new Weighting({
          mapId: map.id,
          weightKind,
          weights: weights[weightKind],
          fast: { kind: "summary", summary: summaries[weightKind] },
          sample,
        }),
    );
    for (const groupCount of groupCounts) {
      const { ways } = timed("cheap", () => weighting.cheap(groupCount));
      timed("exact", () => weighting.exact(groupCount, ways));
    }
  }
  const total = spent.positions + spent.cheap + spent.exact;
  console.log(
    [
      `answers ${count}`,
      `fold ${seconds(fold)}s (${(fold / count).toFixed(1)} ms each)`,
      `positions ${seconds(spent.positions)}s`,
      `fast ${seconds(spent.cheap)}s`,
      `exact ${seconds(spent.exact)}s`,
      `run ${seconds(total)}s`,
    ].join(" | "),
  );
}
