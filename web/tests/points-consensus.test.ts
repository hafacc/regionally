import { describe, expect, it } from "bun:test";
import type { Topology } from "topojson-specification";
import nation from "us-atlas/nation-albers-10m.json";
import { mixBound } from "../scripts/mix-bound";
import type { WorkerAnswer } from "../src/lib/analysis/engine";
import {
  CONSENSUS_SPACING,
  type ConsensusProblem,
  type ConsensusResult,
  closestAnswer,
  findConsensus,
  foldColors,
  landSpots,
  MIN_COLOR_LAND,
  MixObjective,
  type MixProblem,
  matchToMine,
  meanLoss,
  meanMixLoss,
  mixLoss,
  POINTS_LOSS_KIND_IDS,
  pairLoss,
  plainLand,
  prepareConsensus,
  prepareMix,
  spotShares,
} from "../src/lib/analysis/point-consensus";
import { PointsEngine, pointsLand } from "../src/lib/analysis/points-engine";
import { seededRandom } from "../src/lib/analysis/random";
import { shownLand, shownPoints } from "../src/lib/analysis/shown-points";
import { pairDisagreement } from "../src/lib/analysis/vi";
import { ALL_TRIES } from "../src/lib/consensus";
import { buildLandAtlas } from "../src/lib/land-atlas";
import { buildLandGrid, cellCenter } from "../src/lib/land-grid";
import { MAX_COLORS } from "../src/lib/maps";
import { encodePoints, type MapPoint } from "../src/lib/points";
import { CAMP_LINES, type Camp } from "./two-camps";

/** Random shares over `colorCount` colors at `count` spots, `MAX_COLORS` per spot. */
function randomShares(
  count: number,
  colorCount: number,
  random: () => number,
): Float64Array {
  const shares = new Float64Array(count * MAX_COLORS);
  for (let spot = 0; spot < count; spot++) {
    let total = 0;
    for (let color = 0; color < colorCount; color++) {
      const share = random() ** 3;
      shares[spot * MAX_COLORS + color] = share;
      total += share;
    }
    for (let color = 0; color < colorCount; color++)
      shares[spot * MAX_COLORS + color] /= total;
  }
  return shares;
}

/** Shares with the colors renamed: color c becomes `renamed[c]`. */
function rename(
  shares: Float64Array,
  renamed: readonly number[],
): Float64Array {
  const result = new Float64Array(shares.length);
  for (let spot = 0; spot < shares.length / MAX_COLORS; spot++) {
    renamed.forEach((to, from) => {
      result[spot * MAX_COLORS + to] = shares[spot * MAX_COLORS + from];
    });
  }
  return result;
}

/** One-hot shares from a color per spot. */
function solid(labels: ArrayLike<number>): Float64Array {
  const shares = new Float64Array(labels.length * MAX_COLORS);
  for (let spot = 0; spot < labels.length; spot++)
    shares[spot * MAX_COLORS + labels[spot]] = 1;
  return shares;
}

describe("pairLoss", () => {
  const random = seededRandom(31);
  const count = 24;
  const raw = Float64Array.from({ length: count }, () => 0.2 + random());
  const total = raw.reduce((sum, weight) => sum + weight, 0);
  const weights = raw.map((weight) => weight / total);
  const left = randomShares(count, 3, random);
  const right = randomShares(count, 4, random);

  it("is 0 between a map and itself", () => {
    expect(pairLoss(weights, left, left)).toBeCloseTo(0, 14);
    expect(pairLoss(weights, right, right)).toBeCloseTo(0, 14);
  });

  it("is the same whatever either side's colors are called", () => {
    const loss = pairLoss(weights, left, right);
    expect(pairLoss(weights, rename(left, [2, 0, 1]), right)).toBeCloseTo(
      loss,
      14,
    );
    expect(pairLoss(weights, left, rename(right, [3, 6, 0, 1]))).toBeCloseTo(
      loss,
      14,
    );
  });

  it("is the sum over pairs of places of the squared gap in the chance they share a color", () => {
    const together = (shares: Float64Array, first: number, second: number) => {
      let sum = 0;
      for (let color = 0; color < MAX_COLORS; color++) {
        sum +=
          shares[first * MAX_COLORS + color] *
          shares[second * MAX_COLORS + color];
      }
      return sum;
    };
    let pairs = 0;
    for (let first = 0; first < count; first++) {
      for (let second = 0; second < count; second++) {
        pairs +=
          weights[first] *
          weights[second] *
          (together(left, first, second) - together(right, first, second)) ** 2;
      }
    }
    expect(pairLoss(weights, left, right)).toBeCloseTo(pairs, 14);
  });

  it("is the pair-counting loss on solid colors over fixed regions", () => {
    // Regions of a few places each, every place in them wholly one color.
    const regionOf = Int32Array.from({ length: count }, (_, spot) =>
      Math.floor(spot / 3),
    );
    const regionCount = count / 3;
    const regionWeights = new Float64Array(regionCount);
    weights.forEach((weight, spot) => {
      regionWeights[regionOf[spot]] += weight;
    });
    for (let trial = 0; trial < 5; trial++) {
      const leftLabels = Int8Array.from({ length: regionCount }, () =>
        Math.floor(random() * 3),
      );
      const rightLabels = Int8Array.from({ length: regionCount }, () =>
        Math.floor(random() * 5),
      );
      const spread = (labels: Int8Array) =>
        solid(Array.from(regionOf, (region) => labels[region]));
      expect(
        pairLoss(weights, spread(leftLabels), spread(rightLabels)),
      ).toBeCloseTo(
        pairDisagreement(leftLabels, rightLabels, regionWeights),
        14,
      );
    }
  });
});

describe("mixLoss", () => {
  const random = seededRandom(34);
  const count = 24;
  const raw = Float64Array.from({ length: count }, () => 0.2 + random());
  const total = raw.reduce((sum, weight) => sum + weight, 0);
  const weights = raw.map((weight) => weight / total);
  const left = randomShares(count, 3, random);
  const right = randomShares(count, 4, random);

  it("is 0 between a map and itself, blended or solid", () => {
    expect(mixLoss(weights, left, left)).toBe(0);
    expect(mixLoss(weights, right, right)).toBe(0);
    const labels = Int8Array.from({ length: count }, () =>
      Math.floor(random() * 4),
    );
    expect(mixLoss(weights, solid(labels), solid(labels))).toBe(0);
  });

  it("is the same whatever either side's colors are called", () => {
    const loss = mixLoss(weights, left, right);
    expect(loss).toBeGreaterThan(0);
    expect(mixLoss(weights, rename(left, [2, 0, 1]), right)).toBeCloseTo(
      loss,
      14,
    );
    expect(mixLoss(weights, left, rename(right, [3, 6, 0, 1]))).toBeCloseTo(
      loss,
      14,
    );
  });

  it("is the pair-counting loss on solid colors over fixed regions", () => {
    const regionOf = Int32Array.from({ length: count }, (_, spot) =>
      Math.floor(spot / 3),
    );
    const regionCount = count / 3;
    const regionWeights = new Float64Array(regionCount);
    weights.forEach((weight, spot) => {
      regionWeights[regionOf[spot]] += weight;
    });
    for (let trial = 0; trial < 5; trial++) {
      const leftLabels = Int8Array.from({ length: regionCount }, () =>
        Math.floor(random() * 3),
      );
      const rightLabels = Int8Array.from({ length: regionCount }, () =>
        Math.floor(random() * 5),
      );
      const spread = (labels: Int8Array) =>
        solid(Array.from(regionOf, (region) => labels[region]));
      expect(
        mixLoss(weights, spread(leftLabels), spread(rightLabels)),
      ).toBeCloseTo(
        pairDisagreement(leftLabels, rightLabels, regionWeights),
        14,
      );
    }
  });
});

const land = buildLandAtlas(nation as unknown as Topology);
const spots = landSpots(buildLandGrid(land.outlines, CONSENSUS_SPACING));

/** One point in Alaska and one in Hawaii, both of `color`. */
const insets = (color: number): MapPoint[] => [
  { x: 100, y: 520, color },
  { x: 310, y: 580, color },
];

describe("prepareConsensus", () => {
  it("gives each map its mean pairLoss against the answers", () => {
    const random = seededRandom(32);
    const answers = Array.from({ length: 4 }, (_, index) => [
      ...Array.from({ length: 6 }, (_, point) => ({
        x: 150 + random() * 700,
        y: 60 + random() * 380,
        color: point % (2 + index),
      })),
      ...insets(index % 2),
    ]);
    const problem = prepareConsensus(spots, answers);
    const candidate = spotShares(spots, [
      { x: 300, y: 200, color: 0 },
      { x: 700, y: 300, color: 1 },
      ...insets(0),
    ]);
    const expected =
      answers.reduce(
        (sum, answer) =>
          sum + pairLoss(spots.weights, candidate, spotShares(spots, answer)),
        0,
      ) / answers.length;
    expect(meanLoss(problem, candidate)).toBeCloseTo(expected, 12);
  });
});

/** `count` answers of a few random points each, Alaska and Hawaii included. */
function randomAnswers(count: number, random: () => number): MapPoint[][] {
  return Array.from({ length: count }, (_, index) => [
    ...Array.from({ length: 6 }, (_, point) => ({
      x: 150 + random() * 700,
      y: 60 + random() * 380,
      color: point % (2 + index),
    })),
    ...insets(index % 2),
  ]);
}

/** Shares `MAX_COLORS` per spot kept to the sampled spots, and their weights. */
function onSample(sampled: Int32Array, shares: Float64Array): Float64Array {
  const kept = new Float64Array(sampled.length * MAX_COLORS);
  sampled.forEach((spot, index) => {
    kept.set(
      shares.subarray(spot * MAX_COLORS, (spot + 1) * MAX_COLORS),
      index * MAX_COLORS,
    );
  });
  return kept;
}

describe("prepareMix", () => {
  it("gives each map its mean mixLoss against the answers on the sampled spots", () => {
    const answers = randomAnswers(4, seededRandom(35));
    const problem = prepareMix(spots, answers);
    const candidate = spotShares(spots, [
      { x: 300, y: 200, color: 0 },
      { x: 700, y: 300, color: 1 },
      ...insets(0),
    ]);
    const expected =
      answers.reduce(
        (sum, answer) =>
          sum +
          mixLoss(
            problem.weights,
            onSample(problem.sampled, candidate),
            onSample(problem.sampled, spotShares(spots, answer)),
          ),
        0,
      ) / answers.length;
    expect(meanMixLoss(problem, candidate)).toBeCloseTo(expected, 6);
  });

  it("is 0 for a map against itself, blended as it is", () => {
    const [answer] = randomAnswers(1, seededRandom(36));
    const problem = prepareMix(spots, [answer]);
    expect(meanMixLoss(problem, spotShares(spots, answer))).toBeCloseTo(0, 6);
  });
});

describe("an answer counted several times", () => {
  const [answer, ...others] = randomAnswers(4, seededRandom(38));
  const copies = Array.from({ length: 7 }, () => answer);
  const candidate = spotShares(spots, others[0]);

  it("weighs as much as that many copies in either loss", () => {
    const counted = prepareMix(spots, [answer, ...others], undefined, 7);
    const copied = prepareMix(spots, [...copies, ...others]);
    expect(meanMixLoss(counted, candidate)).toBeCloseTo(
      meanMixLoss(copied, candidate),
      6,
    );
    const once = prepareConsensus(spots, [answer, ...others], undefined, 7);
    const repeated = prepareConsensus(spots, [...copies, ...others]);
    expect(meanLoss(once, candidate)).toBeCloseTo(
      meanLoss(repeated, candidate),
      12,
    );
  });
});

describe("MixObjective", () => {
  it("scores and takes changes as a full recount does", () => {
    const random = seededRandom(37);
    const groupCount = 3;
    const problem = prepareMix(spots, randomAnswers(5, random));
    const objective = new MixObjective(problem, groupCount);
    // The shares the objective has taken, `MAX_COLORS` per spot.
    const taken = new Float64Array(spots.cells.length * MAX_COLORS);
    expect(objective.loss).toBeCloseTo(meanMixLoss(problem, taken), 12);
    for (let step = 0; step < 6; step++) {
      const points = Array.from({ length: 3 + step }, (_, point) => ({
        x: 150 + random() * 700,
        y: 60 + random() * 380,
        color: point % groupCount,
      }));
      const next = spotShares(spots, [...points, ...insets(step % groupCount)]);
      // Only some spots change, so the rest keep what was taken before.
      const changed = Int32Array.from(
        { length: spots.cells.length },
        (_, spot) => spot,
      ).filter(() => random() < 0.3);
      const after = new Float64Array(changed.length * groupCount);
      const expected = taken.slice();
      changed.forEach((spot, index) => {
        for (let color = 0; color < groupCount; color++) {
          after[index * groupCount + color] = next[spot * MAX_COLORS + color];
          expected[spot * MAX_COLORS + color] = next[spot * MAX_COLORS + color];
        }
      });
      const full = meanMixLoss(problem, expected);
      expect(objective.evaluate({ changed, after })).toBeCloseTo(full, 12);
      objective.take({ changed, after });
      taken.set(expected);
      expect(objective.loss).toBeCloseTo(full, 12);
    }
  });
});

/** The strongest share at each spot of the lower 48 between two x's, averaged. */
function meanStrongest(shares: Float64Array, from: number, to: number): number {
  let sum = 0;
  let count = 0;
  spots.cells.forEach((cell, spot) => {
    const [x] = cellCenter(spots.grid, cell);
    if (spots.parts[spot] !== 0 || x < from || x >= to) return;
    sum += Math.max(
      ...shares.subarray(spot * MAX_COLORS, (spot + 1) * MAX_COLORS),
    );
    count++;
  });
  return sum / count;
}

/** The strongest color and its share at the spot holding a map location. */
function strongestAt(
  shares: Float64Array,
  x: number,
  y: number,
): [number, number] {
  const { grid } = spots;
  const column = Math.floor((x - grid.left) / grid.spacing);
  const row = Math.floor((y - grid.top) / grid.spacing);
  const spot = spots.spotOf[row * grid.columns + column];
  const own = Array.from(
    shares.subarray(spot * MAX_COLORS, (spot + 1) * MAX_COLORS),
  );
  const strongest = Math.max(...own);
  return [own.indexOf(strongest), strongest];
}

/** Milliseconds a whole search may take on a slow machine. */
const SEARCH_TIMEOUT = 120_000;

/** Points either side of a camp's line, orange west and light blue east. */
function campPoints(camp: Camp, random: () => number): MapPoint[] {
  const line = CAMP_LINES[camp];
  const points: MapPoint[] = [];
  for (let row = 0; row < 5; row++) {
    const y = 120 + row * 70 + (random() - 0.5) * 10;
    points.push({ x: line - 40 + (random() - 0.5) * 10, y, color: 0 });
    points.push({ x: line + 40 + (random() - 0.5) * 10, y, color: 1 });
  }
  return [...points, ...insets(0)];
}

const campRandom = seededRandom(33);
/** Thirty answers split at the west line and twenty at the east one. */
const camps = [
  ...Array.from({ length: 30 }, () => campPoints("west", campRandom)),
  ...Array.from({ length: 20 }, () => campPoints("east", campRandom)),
];

const drawnLand = shownLand(land);

describe("shownPoints", () => {
  it("leaves points out of a map with a color short of its land", () => {
    // Orange everywhere in the lower 48 but for a small spot of light blue.
    const points: MapPoint[] = [
      ...[150, 250, 350].flatMap((y) =>
        [200, 300, 400, 500].map((x) => ({ x, y, color: 0 })),
      ),
      { x: 600, y: 250, color: 0 },
      { x: 612, y: 250, color: 1 },
      { x: 624, y: 250, color: 0 },
      { x: 612, y: 238, color: 0 },
      { x: 612, y: 262, color: 0 },
      ...insets(0),
    ];
    const blue = plainLand(spots, spotShares(spots, points))[1];
    expect(blue).toBeLessThan(MIN_COLOR_LAND);
    const shown = shownPoints(points, drawnLand);
    expect(shown.length).toBeLessThan(points.length);
    expect(shown.some(({ color }) => color === 1)).toBe(true);
  });
});

/** `findConsensus`' map, where one is sure to be found. */
function foundConsensus(
  ...search: Parameters<typeof findConsensus>
): ConsensusResult {
  const found = findConsensus(...search);
  if (!found) throw new Error("no map found");
  return found;
}

describe("closestAnswer", () => {
  const answers = randomAnswers(6, seededRandom(39));
  const lossOf = (problem: MixProblem, points: readonly MapPoint[]) =>
    meanMixLoss(problem, spotShares(spots, points));

  it("is the answer with the least loss for each number of colors, in any order", () => {
    const problem = prepareMix(spots, answers);
    for (const groupCount of [4, 2, 7, 3, 6]) {
      const folded = answers.map((answer) => foldColors(answer, groupCount));
      const losses = folded.map((answer) => lossOf(problem, answer));
      expect(closestAnswer(problem, answers, groupCount)).toEqual(
        folded[losses.indexOf(Math.min(...losses))],
      );
    }
  });

  it("is a test that counts as enough of them", () => {
    const problem = prepareMix(spots, answers, undefined, 50);
    expect(closestAnswer(problem, answers, 7)).toEqual(answers[0]);
    const plain = closestAnswer(prepareMix(spots, answers), answers, 7);
    expect(plain).not.toEqual(answers[0]);
  });
});

describe("mixBound", () => {
  it(
    "is no more than the loss of any map found, or of random ones",
    () => {
      const random = seededRandom(40);
      const answers = randomAnswers(9, random);
      const problem = prepareMix(spots, answers);
      for (const groupCount of [2, 3, 5]) {
        const bound = mixBound(problem, groupCount);
        expect(bound).toBeGreaterThan(0);
        const found = foundConsensus(problem, groupCount);
        expect(found.loss).toBeGreaterThan(bound);
        expect(found.loss).toBeLessThan(1.5 * bound);
        for (const map of [...answers, ...randomAnswers(6, random)].map(
          (points) => foldColors(points, groupCount),
        )) {
          expect(meanMixLoss(problem, spotShares(spots, map))).toBeGreaterThan(
            bound,
          );
        }
      }
    },
    SEARCH_TIMEOUT,
  );

  it("is reached where every answer is the same solid split", () => {
    const answer = campPoints("west", seededRandom(41));
    const problem = prepareMix(spots, [answer, answer, answer]);
    expect(mixBound(problem, 2)).toBeCloseTo(0, 6);
  });
});

describe("findConsensus", () => {
  it(
    "comes close to answers that all agree",
    () => {
      const answer: MapPoint[] = [
        { x: 250, y: 150, color: 0 },
        { x: 300, y: 330, color: 0 },
        { x: 520, y: 200, color: 1 },
        { x: 560, y: 360, color: 1 },
        { x: 800, y: 150, color: 2 },
        { x: 760, y: 380, color: 2 },
        ...insets(1),
      ];
      const problem = prepareConsensus(spots, [answer, answer, answer]);
      // Grown from a point in each part too, as the engine does for this loss.
      const { points, loss } = foundConsensus(problem, 3, undefined, {
        starts: [[]],
      });
      expect(loss).toBeLessThan(0.01 * problem.constant);
      const matched = matchToMine(
        spots.weights,
        spotShares(spots, points),
        spotShares(spots, answer),
        3,
      );
      expect(matched.agreement).toBeGreaterThan(0.95);
    },
    SEARCH_TIMEOUT,
  );

  for (const lossKind of POINTS_LOSS_KIND_IDS) {
    const absolute = lossKind === "absolute";
    let problem: MixProblem | ConsensusProblem | undefined;
    for (let groupCount = 2; groupCount <= MAX_COLORS; groupCount++) {
      it(
        `shows all ${groupCount} colors picked on real land with the ${lossKind} loss`,
        () => {
          // Two colors in every answer, so any more have to be asked for.
          // Each loss from the quicker of its starts.
          problem ??= absolute
            ? prepareMix(spots, camps)
            : prepareConsensus(spots, camps);
          const found = foundConsensus(problem, groupCount, undefined, {
            dense: absolute,
            starts: absolute ? [] : [[]],
          });
          const shown = shownPoints(found.points, drawnLand);
          expect(shown.length).toBeLessThanOrEqual(found.points.length);
          const colors = plainLand(spots, spotShares(spots, shown));
          expect(colors.filter((share) => share > 0)).toHaveLength(groupCount);
          for (const share of colors.subarray(0, groupCount))
            expect(share).toBeGreaterThan(MIN_COLOR_LAND - 1e-9);
        },
        SEARCH_TIMEOUT,
      );
    }
  }

  it(
    "keeps every color when it starts from a map with fewer",
    () => {
      const problem = prepareMix(spots, camps);
      const two = foundConsensus(problem, 2);
      const five = foundConsensus(problem, 5, undefined, {
        dense: false,
        starts: [two.points],
      });
      const shares = spotShares(spots, five.points);
      expect(five.loss).toBeCloseTo(meanMixLoss(problem, shares), 9);
      for (const share of plainLand(spots, shares).subarray(0, 5))
        expect(share).toBeGreaterThan(MIN_COLOR_LAND - 1e-9);
    },
    SEARCH_TIMEOUT,
  );

  it(
    "follows a test that counts as enough answers, as it does that many copies",
    () => {
      const ready = pointsLand(land);
      const everyone = camps.map((points, index) => ({
        id: String(index + 1),
        assignment: encodePoints(points),
      }));
      const { assignment } = everyone[camps.length - 1];
      // The land between the camps' lines is on one side for the larger west
      // camp, and on the other once the east's test outweighs it.
      const middleIsWest = (added: readonly WorkerAnswer[]) => {
        const found = new PointsEngine().compute(ready, {
          answers: [...everyone, ...added],
          groupCount: 2,
          tries: ALL_TRIES.absolute,
        });
        const points = found?.points ?? [];
        const shares = spotShares(spots, points);
        return (
          strongestAt(shares, 545, 300)[0] === strongestAt(shares, 250, 300)[0]
        );
      };
      const once = middleIsWest([{ id: "test", assignment, countsAs: 1 }]);
      expect(middleIsWest([{ id: "test", assignment, countsAs: 50 }])).toBe(
        !once,
      );
      expect(
        middleIsWest(
          Array.from({ length: 50 }, (_, copy) => ({
            id: `copy-${copy}`,
            assignment,
          })),
        ),
      ).toBe(!once);
    },
    SEARCH_TIMEOUT,
  );

  it(
    "with the absolute loss, starts twice, keeping the better map, with the share of its steps done",
    () => {
      const answers = camps.map((points, index) => ({
        id: String(index + 1),
        assignment: encodePoints(points),
      }));
      const ready = pointsLand(land);
      const engine = new PointsEngine();
      const steps: number[] = [];
      const doing = new Set<string>();
      const compute = (tries: number) =>
        engine.compute(
          ready,
          { answers, groupCount: 3, lossKind: "absolute", tries },
          (progress) => {
            doing.add(progress.doing.split(":")[0]);
            steps.push(progress.done ?? -1);
          },
        );
      const first = compute(1);
      // It keeps the points that don't show, which only drawing leaves out.
      const points = first?.points ?? [];
      expect(shownPoints(points, drawnLand).length).toBeLessThan(points.length);
      const both = compute(ALL_TRIES.absolute);
      expect([first?.tries, both?.tries]).toEqual([1, 2]);
      expect(both?.loss).toBeLessThanOrEqual(first?.loss ?? 0);
      // There is no third.
      expect(compute(9)).toEqual(both);
      expect([...doing]).toEqual([
        "Adding up the answers",
        "Start 1 of 2. Removing points",
        "Start 1 of 2. Moving points",
        "Start 2 of 2. Comparing the answers",
        "Start 2 of 2. Removing points",
        "Start 2 of 2. Moving points",
      ]);
      expect(steps).toEqual(steps.toSorted((one, other) => one - other));
      expect(steps[0]).toBe(0);
      expect(steps[steps.length - 1]).toBeLessThanOrEqual(1);
    },
    SEARCH_TIMEOUT,
  );

  it("finds nothing when there is no land to give every color", () => {
    const [only] = spots.cells;
    const bare = {
      ...spots,
      cells: Int32Array.of(only),
      parts: spots.parts.slice(0, 1),
      weights: Float64Array.of(1),
      spotOf: spots.spotOf.map((spot) => (spot === 0 ? 0 : -1)),
    };
    expect(findConsensus(prepareConsensus(bare, [camps[0]]), 3)).toBeNull();
  });

  it(
    "with the squared loss, blends where two camps disagree and is solid where they agree",
    () => {
      const { points } = foundConsensus(prepareConsensus(spots, camps), 2);
      const shares = spotShares(spots, points);
      expect(meanStrongest(shares, 0, 380)).toBeGreaterThan(0.99);
      expect(meanStrongest(shares, 720, 1000)).toBeGreaterThan(0.99);
      expect(
        meanStrongest(shares, CAMP_LINES.west, CAMP_LINES.east),
      ).toBeLessThan(0.9);
    },
    SEARCH_TIMEOUT,
  );

  it(
    "with the absolute loss, takes one camp's split where they disagree rather than blending",
    () => {
      const problem = prepareMix(spots, camps);
      const { points, loss } = foundConsensus(problem, 2);
      const shares = spotShares(spots, points);
      expect(loss).toBeCloseTo(meanMixLoss(problem, shares), 9);
      expect(meanStrongest(shares, 0, 380)).toBeGreaterThan(0.99);
      expect(meanStrongest(shares, 720, 1000)).toBeGreaterThan(0.99);
      // The larger west camp's split: past its own blend, the land between
      // the lines is wholly the east's color.
      expect(
        meanStrongest(shares, CAMP_LINES.west + 60, CAMP_LINES.east),
      ).toBeGreaterThan(0.95);
      const [middleColor, middleShare] = strongestAt(shares, 545, 300);
      expect(middleShare).toBeGreaterThan(0.95);
      expect(middleColor).toBe(strongestAt(shares, 800, 300)[0]);
    },
    SEARCH_TIMEOUT,
  );
});
