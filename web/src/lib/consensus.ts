import type { ComputeRequest, WorkerAnswer } from "./analysis/engine";
import type { PointsLossKind } from "./analysis/point-consensus";
import type { StoredAnswer } from "./backend";
import type { WeightKind } from "./maps";
import type { TestAnswer } from "./state-answers";
import type { VariantId } from "./variants";

/** The points' default loss. */
export const DEFAULT_POINTS_LOSS: PointsLossKind = "absolute";

/**
 * How many times the points' search can start over with each loss; the map
 * kept is the best of the tries made. Each
 * starts first from points all over the land. The absolute loss's then
 * starts from the answer closest to them all, with colors past k folded in.
 * The squared loss's starts twice from each of the hashed sample's first four
 * answers: as it is, folded too, and from a point where each of its own is,
 * colored afresh.
 */
export const ALL_TRIES: Readonly<Record<PointsLossKind, number>> = {
  absolute: 2,
  squared: 9,
};

/**
 * What a map's results group sizes by unless an admin changes it: the
 * states each count the same; counties count by land area, since equal
 * counties would let Texas's 254 outweigh Alaska.
 */
export function defaultWeightKind(variantId: VariantId): WeightKind {
  return variantId === "states" ? "count" : "area";
}

/** How the states' or counties' results are worked out. */
export type ResultsOptions = Required<
  Pick<ComputeRequest, "method" | "weightKind" | "lossKind" | "nearbyMoves">
>;

/**
 * Every option at its default: the exact method on the default weighting and
 * loss, and on the counties each move kept to nearby regions.
 */
export function defaultOptions(
  variantId: "states" | "counties",
): ResultsOptions {
  return {
    method: "exact",
    weightKind: defaultWeightKind(variantId),
    lossKind: "information",
    nearbyMoves: variantId !== "states",
  };
}

/**
 * The request the states' or counties' results make with every option at
 * its default, near-identical ways apart.
 */
export function defaultRequest(
  variantId: "states" | "counties",
  groupCount: number,
  answers: readonly WorkerAnswer[],
): Omit<ComputeRequest, "requestId"> {
  return {
    mapId: variantId,
    answers,
    groupCount,
    groupTies: false,
    ...defaultOptions(variantId),
  };
}

/** An answer as the results read it: an admin's test may count as several. */
export interface ResultsAnswer extends StoredAnswer {
  /** How many answers a test counts as; absent on real answers. */
  countsAs?: number;
}

/** What the analysis needs of the answers. */
export function forAnalysis(answers: readonly ResultsAnswer[]): WorkerAnswer[] {
  return answers.map(({ id, assignment, countsAs }) => ({
    id,
    assignment,
    countsAs,
  }));
}

/**
 * How many answers results come from, an admin's test told apart and how
 * often it counted, if more than once: "30 answers and your test, counted
 * 10 times".
 */
export function countAnswers(
  answerCount: number,
  test: TestAnswer | null,
): string {
  const others = test ? answerCount - 1 : answerCount;
  const counted = `${others.toLocaleString("en-US")} ${others === 1 ? "answer" : "answers"}`;
  if (!test) {
    return counted;
  } else {
    const times = test.countsAs ?? 1;
    return `${counted} and your test${times > 1 ? `, counted ${times} times` : ""}`;
  }
}
