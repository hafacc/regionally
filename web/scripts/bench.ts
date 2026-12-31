/**
 * Time the analysis on the states map against the number of answers:
 * folding answers into the pair summary, positions, and both methods'
 * search over every weighting and every k, all at once (the page works out
 * one at a time). Times are CPU time of this process, so
 * a busy machine doesn't inflate them.
 *
 * Answers are synthetic: each paints 2 to 7 regions as the Voronoi cells of
 * random states' centers, so they disagree the way real answers might. Run with
 * `bun bench [counts...]` from `web/`, e.g. `bun bench 64 256 1024`.
 */

import type { Topology } from "topojson-specification";
import atlasTopology from "us-atlas/states-albers-10m.json";
import {
  type Random,
  randomInt,
  seededRandom,
} from "../src/lib/analysis/random";
import { Weighting } from "../src/lib/analysis/run";
import { EXACT_SAMPLE_SIZE } from "../src/lib/analysis/sample";
import {
  emptySummary,
  foldAnswers,
  type PairSummary,
  shares,
} from "../src/lib/analysis/summary";
import { buildAtlas, shapesFor } from "../src/lib/atlas";
import {
  MAX_COLORS,
  MIN_COLORS,
  pieceWeights,
  STATES_MAP,
  WEIGHT_KIND_IDS,
  type WeightKind,
} from "../src/lib/maps";

const map = STATES_MAP;
const centers = shapesFor(
  map,
  buildAtlas(atlasTopology as unknown as Topology),
).map((shape) => shape.centroid);

function voronoiAnswer(random: Random): Int8Array {
  const colors = MIN_COLORS + randomInt(random, MAX_COLORS - MIN_COLORS + 1);
  const seeds = Array.from(
    { length: colors },
    () => centers[randomInt(random, centers.length)],
  );
  return Int8Array.from(centers, ([x, y]) => {
    let best = 0;
    let bestDistance = Number.POSITIVE_INFINITY;
    seeds.forEach(([seedX, seedY], color) => {
      const distance = (x - seedX) ** 2 + (y - seedY) ** 2;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = color;
      }
    });
    return best;
  });
}

/** CPU milliseconds used by this process so far. */
const cpu = () => process.cpuUsage().user / 1000;

const seconds = (millis: number) => (millis / 1000).toFixed(1);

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
          summary: summaries[weightKind],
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
