import type { ComputeRequest, WorkerAnswer } from "./analysis/engine";
import type { StoredAnswer } from "./backend";

/** How the results are worked out. */
export type ResultsOptions = Required<
  Pick<ComputeRequest, "method" | "weightKind">
>;

/** Every option at its default: the exact method, each state counting the same. */
export function defaultOptions(): ResultsOptions {
  return { method: "exact", weightKind: "count" };
}

/**
 * The request the results make with every option at its default,
 * near-identical ways apart.
 */
export function defaultRequest(
  groupCount: number,
  answers: readonly WorkerAnswer[],
): Omit<ComputeRequest, "requestId"> {
  return {
    mapId: "states",
    answers,
    groupCount,
    groupTies: false,
    ...defaultOptions(),
  };
}

/** What the analysis needs of the answers. */
export function forAnalysis(answers: readonly StoredAnswer[]): WorkerAnswer[] {
  return answers.map(({ id, assignment }) => ({
    id,
    assignment,
  }));
}
