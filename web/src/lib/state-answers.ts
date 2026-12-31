import { answerHash } from "./analysis/sample";
import type { StoredAnswer } from "./backend";
import type { ResultsAnswer } from "./consensus";
import { COUNTIES_MAP, STATE_IDS, statePieceOf } from "./maps";
import type { VariantId } from "./variants";

const STATE_OF_COUNTY = COUNTIES_MAP.pieceIds.map((fips) =>
  STATE_IDS.indexOf(statePieceOf(fips)),
);

/**
 * A states answer as an answer to another map: on the counties, each takes
 * its state's color.
 */
export function stateAnswerAs(
  variantId: VariantId,
  assignment: string,
): string {
  if (variantId === "states") {
    return assignment;
  } else {
    return STATE_OF_COUNTY.map((state) => assignment[state]).join("");
  }
}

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
 * Every states answer as an answer to another map, with the test, if there
 * is one, as one answer more, counted as many times as it says.
 */
export function combinedAnswers(
  variantId: VariantId,
  answers: readonly StoredAnswer[],
  test: TestAnswer | null,
): ResultsAnswer[] {
  const converted = answers.map((answer) => ({
    ...answer,
    // An early answer may leave a dealt color unused.
    colorCount: new Set(answer.assignment).size,
    assignment: stateAnswerAs(variantId, answer.assignment),
  }));
  return test
    ? [
        ...converted,
        {
          id: testAnswerId(variantId, test),
          day: 0,
          ...test,
          countsAs: test.countsAs ?? 1,
        },
      ]
    : converted;
}
