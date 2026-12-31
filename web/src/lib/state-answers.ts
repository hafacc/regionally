import { answerHash } from "./analysis/sample";
import type { StoredAnswer } from "./backend";
import type { ResultsAnswer } from "./consensus";
import type { VariantId } from "./variants";

/**
 * An id for a test: another for every painting and for everything it can
 * count as, since the analysis knows answers by id.
 */
export function testAnswerId(
  variantId: VariantId,
  { assignment, countsAs = 1 }: TestAnswer,
): string {
  return `test-${answerHash(assignment, variantId).toString(36)}-${countsAs}`;
}

/** A painting an admin tries out, which is never sent anywhere. */
export interface TestAnswer {
  /** How many colors it was painted with. */
  colorCount: number;
  /** The painting, as `StoredAnswer` holds one. */
  assignment: string;
  /** How many answers it counts as, one of `TEST_COUNTS`; 1 when absent. */
  countsAs?: number;
}

/** What a paint view needs to paint a test in place of a vote. */
export interface TestPainting {
  /** The painting to start from when there is no unfinished one. */
  start: TestAnswer | null;
  /** Called with the finished test. */
  onsubmit: (test: TestAnswer) => void;
  /** Called to go back to the results without it. */
  onback: () => void;
}

/**
 * Every answer, with the test, if there is one, as one answer more, counted
 * as many times as it says.
 */
export function combinedAnswers(
  answers: readonly StoredAnswer[],
  test: TestAnswer | null,
): ResultsAnswer[] {
  const converted = answers.map((answer) => ({
    ...answer,
    // An early answer may leave a dealt color unused.
    colorCount: new Set(answer.assignment).size,
  }));
  return test
    ? [
        ...converted,
        {
          id: testAnswerId("states", test),
          day: 0,
          ...test,
          countsAs: test.countsAs ?? 1,
        },
      ]
    : converted;
}
