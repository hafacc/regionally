import { describe, expect, it } from "bun:test";
import { seededRandom } from "../src/lib/analysis/random";
import {
  ExactScorer,
  integerWeights,
  type Problem,
  prepareProblem,
} from "../src/lib/analysis/scorer";
import {
  meanVariationOfInformation,
  variationOfInformation,
} from "../src/lib/analysis/vi";

const ones = (length: number) => new Float64Array(length).fill(1);

describe("variationOfInformation", () => {
  it("is zero for the same grouping under any renaming", () => {
    const left = [0, 0, 1, 1, 2, 2];
    const renamed = [5, 5, 3, 3, 0, 0];
    expect(variationOfInformation(left, renamed, ones(6))).toBeCloseTo(0, 12);
  });

  it("is two bits for two independent even halvings", () => {
    const eastWest = [0, 0, 1, 1];
    const northSouth = [0, 1, 0, 1];
    expect(variationOfInformation(eastWest, northSouth, ones(4))).toBeCloseTo(
      2,
      12,
    );
  });

  it("is the conditional entropy for a refinement", () => {
    // Splitting each of two halves in two adds exactly one bit.
    expect(
      variationOfInformation([0, 0, 1, 1], [0, 1, 2, 3], ones(4)),
    ).toBeCloseTo(1, 12);
  });

  it("is symmetric", () => {
    const random = seededRandom(3);
    const left = Array.from({ length: 50 }, () => Math.floor(random() * 3));
    const right = Array.from({ length: 50 }, () => Math.floor(random() * 5));
    const weights = Float64Array.from({ length: 50 }, () => random() + 0.1);
    expect(variationOfInformation(left, right, weights)).toBeCloseTo(
      variationOfInformation(right, left, weights),
      12,
    );
  });

  it("uses weights as group sizes", () => {
    // Counties 0 and 1 disagree; with all the weight on 2 and 3 nothing does.
    const left = [0, 1, 0, 0];
    const right = [0, 0, 0, 0];
    expect(variationOfInformation(left, right, [1, 1, 1, 1])).toBeGreaterThan(
      0.5,
    );
    expect(
      variationOfInformation(left, right, [1e-9, 1e-9, 1, 1]),
    ).toBeLessThan(1e-6);
  });

  it("skips counties outside either labeling", () => {
    expect(
      variationOfInformation([0, 1, 0, 1], [0, 1, -1, -1], ones(4)),
    ).toBeCloseTo(0, 12);
  });

  it("satisfies the triangle inequality", () => {
    const random = seededRandom(9);
    for (let trial = 0; trial < 50; trial++) {
      const make = () =>
        Array.from({ length: 30 }, () => Math.floor(random() * 4));
      const [first, second, third] = [make(), make(), make()];
      const weights = ones(30);
      expect(variationOfInformation(first, third, weights)).toBeLessThanOrEqual(
        variationOfInformation(first, second, weights) +
          variationOfInformation(second, third, weights) +
          1e-9,
      );
    }
  });
});

describe("integerWeights", () => {
  it("keeps equal weights at one unit each", () => {
    expect(Array.from(integerWeights([3, 3, 3]))).toEqual([1, 1, 1]);
  });

  it("rounds other weights to whole units, at least one each", () => {
    const rounded = integerWeights([1e-9, 1, 2, 1]);
    expect(rounded[0]).toBe(1);
    expect(rounded[2] / rounded[1]).toBeCloseTo(2, 4);
  });
});

describe("ExactScorer", () => {
  function randomProblem(seed: number): Problem {
    const random = seededRandom(seed);
    const pieceCount = 80;
    const weights = Float64Array.from(
      { length: pieceCount },
      () => 0.2 + random() * 5,
    );
    const answers = Array.from({ length: 12 }, (_, index) => {
      const labelCount = 2 + (index % 6);
      const labels = Int8Array.from({ length: pieceCount }, () =>
        Math.floor(random() * labelCount),
      );
      return { labels, multiplicity: 1 + (index % 3) };
    });
    return { weights, answers };
  }

  it("scores the mean VI over answers, weighted by multiplicity", () => {
    const problem = randomProblem(1);
    const scorer = new ExactScorer(prepareProblem(problem), 3);
    const random = seededRandom(2);
    const labels = Int8Array.from({ length: 80 }, () =>
      Math.floor(random() * 3),
    );
    scorer.load(labels);
    // Exact against the whole-unit weights it scores with...
    expect(scorer.score()).toBeCloseTo(
      meanVariationOfInformation(
        labels,
        problem.answers,
        integerWeights(problem.weights),
      ),
      9,
    );
    // ...and within rounding of the weights as given.
    expect(scorer.score()).toBeCloseTo(
      meanVariationOfInformation(labels, problem.answers, problem.weights),
      3,
    );
  });

  it("updates the score incrementally exactly as a recount would", () => {
    const problem = randomProblem(4);
    const scorer = new ExactScorer(prepareProblem(problem), 4);
    const random = seededRandom(5);
    scorer.load(Int8Array.from({ length: 80 }, (_, index) => index % 4));
    for (let step = 0; step < 500; step++) {
      const piece = Math.floor(random() * 80);
      const target = Math.floor(random() * 4);
      const before = scorer.score();
      const delta = scorer.moveDelta(piece, target);
      scorer.move(piece, target, delta);
      const incremental = scorer.score();
      expect(incremental - before).toBeCloseTo(delta, 9);
      scorer.recompute();
      expect(scorer.score()).toBeCloseTo(incremental, 9);
      expect(
        meanVariationOfInformation(
          scorer.labels,
          problem.answers,
          integerWeights(problem.weights),
        ),
      ).toBeCloseTo(incremental, 9);
    }
  });

  it("picks the same best move as pricing each target alone", () => {
    const problem = randomProblem(7);
    const scorer = new ExactScorer(prepareProblem(problem), 5);
    scorer.load(Int8Array.from({ length: 80 }, (_, index) => index % 5));
    for (let piece = 0; piece < 80; piece++) {
      const deltas = [0, 1, 2, 3, 4]
        .filter((target) => target !== scorer.labels[piece])
        .map((target) => ({ target, delta: scorer.moveDelta(piece, target) }));
      const lowest = deltas.reduce((left, right) =>
        right.delta < left.delta ? right : left,
      );
      const target = scorer.bestMove(piece, Number.POSITIVE_INFINITY);
      expect(target).toBe(lowest.target);
      expect(scorer.lastBestDelta).toBeCloseTo(lowest.delta, 9);
    }
  });
});
