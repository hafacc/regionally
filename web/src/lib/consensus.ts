import type { ComputeRequest, WorkerAnswer } from "./analysis/engine";
import type { StoredAnswer } from "./backend";
import type { TestAnswer } from "./state-answers";

/** How the results are worked out. */
export type ResultsOptions = Required<
  Pick<ComputeRequest, "method" | "weightKind" | "lossKind">
>;

/**
 * Every option at its default: the exact method, each state counting the same,
 * and pairs in small regions counting more.
 */
export function defaultOptions(): ResultsOptions {
  return { method: "exact", weightKind: "count", lossKind: "information" };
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
