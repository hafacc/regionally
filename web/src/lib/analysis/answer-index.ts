import type { ProblemAnswer } from "./scorer";

/**
 * Answers indexed by piece, shared by both methods' scorers: every answer's
 * label for every piece it covers, piece by piece.
 */
export interface AnswerIndex {
  /** Number of pieces. */
  readonly pieceCount: number;
  /** Number of answers. */
  readonly answerCount: number;
  /** How many copies of each answer the sample holds. */
  readonly multiplicity: Float64Array;
  /** One more than the largest label. */
  readonly labelStride: number;
  /** Where each piece's entries start; one past the end at the end. */
  readonly entryStart: Int32Array;
  /** Answer of each entry. */
  readonly entryAnswer: Int32Array;
  /** That answer's label for the entry's piece. */
  readonly entryLabel: Int8Array;
}

/** Index answers (each with how many copies of it there are) by piece. */
export function indexAnswers(
  answers: readonly ProblemAnswer[],
  pieceCount: number,
): AnswerIndex {
  const entryStart = new Int32Array(pieceCount + 1);
  let maxLabel = 0;
  for (const { labels } of answers) {
    for (let piece = 0; piece < pieceCount; piece++) {
      if (labels[piece] >= 0) {
        entryStart[piece + 1]++;
        if (labels[piece] > maxLabel) maxLabel = labels[piece];
      }
    }
  }
  for (let piece = 0; piece < pieceCount; piece++) {
    entryStart[piece + 1] += entryStart[piece];
  }
  const entryCount = entryStart[pieceCount];
  const entryAnswer = new Int32Array(entryCount);
  const entryLabel = new Int8Array(entryCount);
  const cursor = entryStart.slice(0, pieceCount);
  answers.forEach(({ labels }, answerIndex) => {
    for (let piece = 0; piece < pieceCount; piece++) {
      const label = labels[piece];
      if (label >= 0) {
        const entry = cursor[piece]++;
        entryAnswer[entry] = answerIndex;
        entryLabel[entry] = label;
      }
    }
  });
  return {
    pieceCount,
    answerCount: answers.length,
    multiplicity: Float64Array.from(answers, (answer) => answer.multiplicity),
    labelStride: maxLabel + 1,
    entryStart,
    entryAnswer,
    entryLabel,
  };
}

/**
 * Answers counted once each, with how many copies of each there were, or
 * with `counts`, what they count as together.
 */
export function deduplicated(
  sample: readonly Int8Array[],
  counts?: readonly number[],
): ProblemAnswer[] {
  const byKey = new Map<string, ProblemAnswer>();
  for (const [index, labels] of sample.entries()) {
    const count = counts?.[index] ?? 1;
    const key = labels.join("");
    const existing = byKey.get(key);
    if (existing) {
      existing.multiplicity += count;
    } else {
      byKey.set(key, { labels, multiplicity: count });
    }
  }
  return [...byKey.values()];
}
