import {
  analysisMap,
  Engine,
  type WorkerAnswer,
} from "../../web/src/lib/analysis/engine.ts";
import type { Spots } from "../../web/src/lib/analysis/point-consensus.ts";
import {
  PointsEngine,
  pointsLand,
} from "../../web/src/lib/analysis/points-engine.ts";
import { loadCountyPlaces } from "../../web/src/lib/analysis/rasterize.ts";
import {
  ALL_TRIES,
  DEFAULT_POINTS_LOSS,
  defaultRequest,
  type StoredConsensus,
} from "../../web/src/lib/consensus.ts";
import { loadLandAtlas } from "../../web/src/lib/land-atlas.ts";
import type { VariantId } from "../../web/src/lib/variants.ts";

/** One map's consensus for one number of regions, before it is stamped with when and by which code. */
export type ComputedConsensus =
  | Omit<Extract<StoredConsensus, { kind: "ways" }>, "computedAt" | "version">
  | Omit<
      Extract<StoredConsensus, { kind: "points" }>,
      "computedAt" | "version"
    >;

let land: Promise<Spots> | null = null;

/** The points' land, as the analysis worker builds it. */
function loadPointsLand(): Promise<Spots> {
  land ??= loadLandAtlas().then(pointsLand);
  return land;
}

/**
 * Work out a map's consensus for `groupCount` regions with the default
 * options, as a browser does on a first visit to the results: for the states
 * and the counties, the exact method's ranked ways on a fresh engine; for the
 * points, the best of the loss's `ALL_TRIES`, on one too. Null when no answer parses.
 */
export async function computeConsensus(
  variantId: VariantId,
  groupCount: number,
  answers: readonly WorkerAnswer[],
): Promise<ComputedConsensus | null> {
  const started = performance.now();
  if (variantId === "points") {
    const engine = new PointsEngine();
    const computed = engine.compute(await loadPointsLand(), {
      answers,
      groupCount,
      lossKind: DEFAULT_POINTS_LOSS,
      tries: ALL_TRIES[DEFAULT_POINTS_LOSS],
    });
    return (
      computed && {
        kind: "points",
        points: computed.points,
        loss: computed.loss,
        answerCount: computed.answerCount,
        sampleSize: computed.sampleSize,
        millis: performance.now() - started,
      }
    );
  } else {
    const map = await analysisMap(variantId, loadCountyPlaces);
    const result = new Engine().compute(
      map,
      defaultRequest(variantId, groupCount, answers),
    );
    return (
      result && {
        kind: "ways",
        ways: result.ways.map(({ labels, loss }) => ({
          labels: labels.join(""),
          loss,
        })),
        answerCount: result.answerCount,
        sampleSize: result.sampleSize,
        millis: performance.now() - started,
      }
    );
  }
}
