import { describe, expect, it } from "bun:test";
import { SummaryScorer } from "../src/lib/analysis/cheap";
import { analysisMap, Engine } from "../src/lib/analysis/engine";
import { seededRandom } from "../src/lib/analysis/random";
import { loadCountyPlaces } from "../src/lib/analysis/rasterize";
import {
  MAX_LISTED_WAYS,
  type MethodResult,
  Weighting,
} from "../src/lib/analysis/run";
import {
  answerHash,
  countInSample,
  EXACT_SAMPLE_SIZE,
  type SampleEntry,
  updateSample,
} from "../src/lib/analysis/sample";
import {
  ExactScorer,
  integerWeights,
  type Problem,
  prepareProblem,
} from "../src/lib/analysis/scorer";
import { groupingDistance } from "../src/lib/analysis/search";
import {
  emptySummary,
  foldAnswers,
  LOSS_KIND_IDS,
  type LossKind,
  meanMatrix,
  type PairSummary,
  shares,
} from "../src/lib/analysis/summary";
import { groupTies, MAX_TIE_DISTANCE } from "../src/lib/analysis/ties";
import { pairDisagreement } from "../src/lib/analysis/vi";
import {
  COUNTIES_MAP,
  encodeAssignment,
  type MapInfo,
  pieceWeights,
  STATES_MAP,
  WEIGHT_KIND_IDS,
  type WeightKind,
} from "../src/lib/maps";
import {
  CAMP_LINES,
  type Camp,
  campCut,
  centroids,
  REFINE_LINES,
  twoCamps,
} from "./two-camps";

function randomAnswers(
  pieceCount: number,
  count: number,
  seed: number,
): Int8Array[] {
  const random = seededRandom(seed);
  return Array.from({ length: count }, (_, index) => {
    const colors = 2 + (index % 6);
    return Int8Array.from({ length: pieceCount }, () =>
      Math.floor(random() * colors),
    );
  });
}

function summariesFor(
  map: MapInfo,
  answers: readonly Int8Array[],
): Record<WeightKind, PairSummary> {
  const summaries = Object.fromEntries(
    WEIGHT_KIND_IDS.map((kind) => [kind, emptySummary(map.pieceIds.length)]),
  ) as Record<WeightKind, PairSummary>;
  foldAnswers(
    WEIGHT_KIND_IDS.map((kind) => summaries[kind]),
    WEIGHT_KIND_IDS.map((kind) => shares(pieceWeights(map.pieceIds, kind))),
    answers,
  );
  return summaries;
}

describe("pair summary", () => {
  it("is the same updated batch by batch as rebuilt from scratch", () => {
    const answers = randomAnswers(STATES_MAP.pieceIds.length, 40, 1);
    const rebuilt = summariesFor(STATES_MAP, answers);
    const updated = summariesFor(STATES_MAP, answers.slice(0, 7));
    const pieceShares = WEIGHT_KIND_IDS.map((kind) =>
      shares(pieceWeights(STATES_MAP.pieceIds, kind)),
    );
    for (const [start, end] of [
      [7, 8],
      [8, 25],
      [25, 40],
    ]) {
      foldAnswers(
        WEIGHT_KIND_IDS.map((kind) => updated[kind]),
        pieceShares,
        answers.slice(start, end),
      );
    }
    for (const kind of WEIGHT_KIND_IDS) {
      expect(updated[kind].answerCount).toBe(40);
      expect(Array.from(updated[kind].totals)).toEqual(
        Array.from(rebuilt[kind].totals),
      );
    }
  });

  it("adds log2(W / W_g) to each pair an answer puts together", () => {
    // Four pieces, groups {0, 1, 2} and {3}: 3/4 and 1/4 of the weight.
    const summary = emptySummary(4);
    foldAnswers([summary], [shares([1, 1, 1, 1])], [Int8Array.of(0, 0, 0, 1)]);
    const matrix = meanMatrix(summary);
    expect(matrix[0 * 4 + 1]).toBeCloseTo(Math.log2(4 / 3), 12);
    expect(matrix[1 * 4 + 0]).toBeCloseTo(Math.log2(4 / 3), 12);
    expect(matrix[0 * 4 + 3]).toBe(0);
    expect(matrix[3 * 4 + 3]).toBeCloseTo(2, 12);
  });
});

describe("cheap scorer", () => {
  const pieceCount = 30;
  const answers = randomAnswers(pieceCount, 12, 2);
  const random = seededRandom(3);
  const weights = Float64Array.from(
    { length: pieceCount },
    () => 0.2 + random(),
  );
  const pieceShares = shares(weights);
  const summary = emptySummary(pieceCount);
  foldAnswers([summary], [pieceShares], answers);
  const matrix = meanMatrix(summary);

  /** The loss straight from its definition. */
  function bruteLoss(labels: ArrayLike<number>): number {
    let trace = 0;
    for (let piece = 0; piece < pieceCount; piece++) {
      trace += pieceShares[piece] * matrix[piece * pieceCount + piece];
    }
    const groups = new Map<number, number[]>();
    for (let piece = 0; piece < pieceCount; piece++) {
      groups.set(labels[piece], [...(groups.get(labels[piece]) ?? []), piece]);
    }
    let together = 0;
    for (const members of groups.values()) {
      let mass = 0;
      let within = 0;
      for (const first of members) {
        mass += pieceShares[first];
        for (const second of members) {
          within +=
            pieceShares[first] *
            pieceShares[second] *
            matrix[first * pieceCount + second];
        }
      }
      together += within / mass;
    }
    return trace - together;
  }

  it("scores exactly its definition, and updates incrementally", () => {
    const scorer = new SummaryScorer(matrix, pieceShares, 4);
    scorer.load(
      Int8Array.from({ length: pieceCount }, (_, index) => index % 4),
    );
    expect(scorer.score()).toBeCloseTo(bruteLoss(scorer.labels), 12);
    for (let step = 0; step < 300; step++) {
      const piece = Math.floor(random() * pieceCount);
      const target = Math.floor(random() * 4);
      if (!scorer.canMove(piece) || target === scorer.labels[piece]) continue;
      const before = scorer.score();
      const delta = scorer.moveDelta(piece, target);
      scorer.move(piece, target, delta);
      expect(scorer.score() - before).toBeCloseTo(delta, 10);
      expect(scorer.score()).toBeCloseTo(bruteLoss(scorer.labels), 10);
    }
  });

  it("is zero for an answer scored against itself alone", () => {
    const own = emptySummary(pieceCount);
    const answer = Int8Array.from(
      { length: pieceCount },
      (_, index) => index % 3,
    );
    foldAnswers([own], [pieceShares], [answer]);
    const scorer = new SummaryScorer(meanMatrix(own), pieceShares, 3);
    scorer.load(answer);
    expect(scorer.score()).toBeCloseTo(0, 12);
  });

  it("never rewards merging two groups", () => {
    for (let trial = 0; trial < 50; trial++) {
      const labels = Int8Array.from({ length: pieceCount }, () =>
        Math.floor(random() * 4),
      );
      const merged = labels.map((label) => (label === 3 ? 2 : label));
      expect(bruteLoss(merged)).toBeGreaterThanOrEqual(
        bruteLoss(labels) - 1e-12,
      );
    }
  });
});

describe("hashed sample", () => {
  const entries: SampleEntry[] = Array.from({ length: 3000 }, (_, index) => ({
    id: String(index + 1),
    hash: answerHash(String(index + 1), "states"),
  }));

  it("keeps the lowest hashes, whatever order answers arrive in", () => {
    const allAtOnce = updateSample([], entries, 1024);
    let batched: SampleEntry[] = [];
    for (let start = 0; start < entries.length; start += 137) {
      batched = updateSample(batched, entries.slice(start, start + 137), 1024);
    }
    expect(batched).toEqual(allAtOnce);
    const sorted = [...entries].sort((left, right) => left.hash - right.hash);
    expect(allAtOnce.map((entry) => entry.id)).toEqual(
      sorted.slice(0, 1024).map((entry) => entry.id),
    );
  });

  it("changes only by the new answers that make the cut", () => {
    let sample = updateSample([], entries.slice(0, 2000), 1024);
    for (let start = 2000; start < 3000; start += 50) {
      const added = entries.slice(start, start + 50);
      const next = updateSample(sample, added, 1024);
      const before = new Set(sample.map((entry) => entry.id));
      const newcomers = next.filter((entry) => !before.has(entry.id));
      const cutoff = sample[sample.length - 1].hash;
      expect(newcomers.every((entry) => entry.hash < cutoff)).toBe(true);
      // Each newcomer pushes out exactly one of the highest kept before.
      const dropped = sample.filter(
        (entry) => !next.some((other) => other.id === entry.id),
      );
      expect(dropped).toEqual(sample.slice(sample.length - dropped.length));
      expect(dropped.length).toBe(newcomers.length);
      // Everyone kept from before keeps their place among themselves.
      const kept = next.filter((entry) => before.has(entry.id));
      expect(kept).toEqual(sample.slice(0, kept.length));
      sample = next;
    }
  });
});

/** Which band of the synthetic camps' lines a piece falls in, west to east. */
function bands(map: MapInfo): number[] {
  const lines = [
    REFINE_LINES.farWest,
    CAMP_LINES.west,
    CAMP_LINES.east,
    REFINE_LINES.farEast,
  ];
  return centroids(map).map(([x]) => lines.filter((line) => x >= line).length);
}

/**
 * Whether a grouping keeps every band whole: all but `near` pieces, or 10%,
 * of a band in one group. It doesn't draw a line partway between the camps',
 * though a few pieces may sit apart (one state alone is a way of its own on
 * the states map).
 */
function keepsBandsWhole(
  map: MapInfo,
  labels: Int8Array,
  near: number,
): boolean {
  const band = bands(map);
  for (let which = 0; which < 5; which++) {
    const counts = new Map<number, number>();
    let size = 0;
    band.forEach((value, piece) => {
      if (value !== which) return;
      size++;
      counts.set(labels[piece], (counts.get(labels[piece]) ?? 0) + 1);
    });
    const apart = size - Math.max(0, ...counts.values());
    if (apart > Math.max(near, 0.1 * size)) return false;
  }
  return true;
}

describe.each([
  [STATES_MAP, 30, 20],
  [STATES_MAP, 25, 25],
] as const)(
  "two camps on the %p map, %d west to %d east",
  (map, west, east) => {
    const answers = twoCamps(
      map,
      west,
      east,
      seededRandom(west * 7 + map.pieceIds.length),
    );
    const weighting = new Weighting({
      mapId: map.id,
      weightKind: "count",
      weights: pieceWeights(map.pieceIds, "count"),
      fast: { kind: "summary", summary: summariesFor(map, answers).count },
      sample: answers,
    });
    const cheap = weighting.cheap(2);
    const exact = weighting.exact(2, cheap.ways);
    const cuts: Record<Camp, Int8Array> = {
      west: campCut(map, "west"),
      east: campCut(map, "east"),
    };
    // Noise moves a few pieces off the clean cut.
    const near = 2;
    // Every line some answers draw: the camps' cuts and the lines their third
    // and fourth colors split off. With the camps close in size, a line both
    // camps draw (the far east) can come out best.
    const lineCuts = [
      REFINE_LINES.farWest,
      CAMP_LINES.west,
      CAMP_LINES.east,
      REFINE_LINES.farEast,
    ].map((line) =>
      Int8Array.from(centroids(map), ([x]) => (x < line ? 0 : 1)),
    );
    const lossNear = (result: MethodResult, cut: Int8Array) =>
      Math.min(
        ...result.ways
          .filter((way) => groupingDistance(way.labels, cut, 2) <= near)
          .map((way) => way.loss),
      );
    const report = (name: string, result: MethodResult) =>
      console.log(
        `${map.id} ${west}/${east} ${name}`,
        result.ways.slice(0, 6).map((way) => ({
          loss: Number(way.loss.toFixed(4)),
          toWest: groupingDistance(way.labels, cuts.west, 2),
          toEast: groupingDistance(way.labels, cuts.east, 2),
        })),
      );
    report("exact", exact);
    report("cheap", cheap);

    for (const [name, result] of [
      ["exact", exact],
      ["cheap", cheap],
    ] as const) {
      it(`${name}: lists both camps' cuts`, () => {
        for (const camp of ["west", "east"] as const) {
          expect(lossNear(result, cuts[camp])).toBeLessThan(Infinity);
        }
      });

      it(`${name}: lists at most ${MAX_LISTED_WAYS} different ways, best first`, () => {
        expect(result.ways.length).toBeLessThanOrEqual(MAX_LISTED_WAYS);
        result.ways.forEach((way, index) => {
          if (index > 0) {
            expect(way.loss).toBeGreaterThanOrEqual(
              result.ways[index - 1].loss,
            );
          }
          for (const better of result.ways.slice(0, index)) {
            expect(
              groupingDistance(better.labels, way.labels, 2),
            ).toBeGreaterThan(0);
          }
        });
      });

      it(`${name}: finds a line the answers draw as best`, () => {
        expect(
          Math.min(
            ...lineCuts.map((cut) =>
              groupingDistance(result.ways[0].labels, cut, 2),
            ),
          ),
        ).toBeLessThanOrEqual(near);
      });

      if (west > east) {
        it(`${name}: puts the bigger camp's cut ahead of the other's`, () => {
          expect(lossNear(result, cuts.west)).toBeLessThan(
            lossNear(result, cuts.east),
          );
        });
      }

      it(`${name}: never blends the two cuts`, () => {
        for (const way of result.ways) {
          expect(keepsBandsWhole(map, way.labels, near)).toBe(true);
        }
      });
    }

    it("cheap and exact agree on which camp's cut is better", () => {
      const westFirst = (result: MethodResult) =>
        lossNear(result, cuts.west) < lossNear(result, cuts.east);
      expect(westFirst(cheap)).toBe(westFirst(exact));
    });
  },
);

describe("groupTies", () => {
  const weights = new Float64Array(6).fill(1);
  const first = Int8Array.from([0, 0, 0, 1, 1, 1]);
  const second = Int8Array.from([0, 0, 1, 1, 1, 1]);
  // Answers split evenly on the third piece, and agree on the rest.
  const answers = Array.from({ length: 20 }, (_, index) =>
    index % 2 === 0 ? first : second,
  );
  const worse = Int8Array.from([0, 1, 1, 1, 1, 1]);
  // Its groups named the other way round, which mustn't matter.
  const renamed = Int8Array.from(second, (label) => 1 - label);
  const ways = [
    { labels: first, loss: 0.5 },
    { labels: renamed, loss: 0.5 },
    { labels: worse, loss: 1 },
  ];

  it("ties ways the answers can't tell apart, and only those", () => {
    const groups = groupTies(ways, answers, weights, 2);
    expect(groups.map(({ leader, ties }) => [leader, ties])).toEqual([
      [0, [1]],
      [2, []],
    ]);
    expect(groups[0].options).toEqual([[0], [0], [0, 1], [1], [1], [1]]);
    expect(groups[1].options.every((options) => options.length === 1)).toBe(
      true,
    );
  });

  it("keeps ways apart that differ in more than a few states", () => {
    const halves = Int8Array.from({ length: 10 }, (_, index) =>
      index < 5 ? 0 : 1,
    );
    const alternate = Int8Array.from({ length: 10 }, (_, index) => index % 2);
    expect(groupingDistance(alternate, halves, 2)).toBeGreaterThan(
      MAX_TIE_DISTANCE,
    );
    // The answers can't tell them apart, but they are far apart.
    const groups = groupTies(
      [
        { labels: halves, loss: 1 },
        { labels: alternate, loss: 1 },
      ],
      Array.from({ length: 10 }, (_, index) =>
        index % 2 === 0 ? halves : alternate,
      ),
      new Float64Array(10).fill(1),
      2,
    );
    expect(groups.map(({ ties }) => ties.length)).toEqual([0, 0]);
  });
});

describe("counting every pair the same", () => {
  it("adds 1 to each pair an answer puts together", () => {
    const summary = emptySummary(4);
    foldAnswers(
      [summary],
      [shares([1, 1, 1, 1])],
      [Int8Array.of(0, 0, 0, 1), Int8Array.of(0, 1, 1, 1)],
      ["pairs"],
    );
    const matrix = meanMatrix(summary);
    expect(matrix[0 * 4 + 1]).toBe(0.5);
    expect(matrix[1 * 4 + 2]).toBe(1);
    expect(matrix[0 * 4 + 3]).toBe(0);
    expect(matrix[3 * 4 + 3]).toBe(1);
  });

  it("measures the chance a pair drawn by weight is split one way only", () => {
    const random = seededRandom(11);
    const weights = Float64Array.from({ length: 12 }, () => 0.5 + random());
    const left = Int8Array.from({ length: 12 }, () => Math.floor(random() * 3));
    const right = Int8Array.from({ length: 12 }, () =>
      Math.floor(random() * 4),
    );
    let total = 0;
    let disagreeing = 0;
    for (let first = 0; first < 12; first++) {
      for (let second = 0; second < 12; second++) {
        const pairWeight = weights[first] * weights[second];
        total += pairWeight;
        if (
          (left[first] === left[second]) !==
          (right[first] === right[second])
        ) {
          disagreeing += pairWeight;
        }
      }
    }
    expect(pairDisagreement(left, right, weights)).toBeCloseTo(
      disagreeing / total,
      12,
    );
    const renamed = left.map((label) => 5 - label);
    expect(pairDisagreement(left, renamed, weights)).toBeCloseTo(0, 12);
  });

  it("gives an exact loss of zero for an answer's own grouping", () => {
    const answer = Int8Array.of(0, 0, 1, 1, 2, 2, 1);
    const scorer = new ExactScorer(
      prepareProblem(
        {
          weights: Float64Array.of(1, 2, 3, 4, 5, 6, 7),
          answers: [{ labels: answer, multiplicity: 2 }],
        },
        "pairs",
      ),
      3,
    );
    scorer.load(Int8Array.of(2, 2, 0, 0, 1, 1, 0));
    expect(scorer.score()).toBeCloseTo(0, 12);
    scorer.load(Int8Array.of(2, 2, 0, 0, 1, 1, 1));
    expect(scorer.score()).toBeGreaterThan(0.01);
  });

  it("scores the mean pair disagreement and updates it incrementally", () => {
    const random = seededRandom(12);
    const pieceCount = 40;
    const problem: Problem = {
      weights: Float64Array.from(
        { length: pieceCount },
        () => 0.2 + random() * 5,
      ),
      answers: Array.from({ length: 9 }, (_, index) => ({
        labels: Int8Array.from({ length: pieceCount }, () =>
          Math.floor(random() * (2 + (index % 5))),
        ),
        multiplicity: 1 + (index % 3),
      })),
    };
    const units = integerWeights(problem.weights);
    const meanDisagreement = (labels: ArrayLike<number>) => {
      let sum = 0;
      let count = 0;
      for (const answer of problem.answers) {
        sum +=
          answer.multiplicity * pairDisagreement(labels, answer.labels, units);
        count += answer.multiplicity;
      }
      return sum / count;
    };
    const scorer = new ExactScorer(prepareProblem(problem, "pairs"), 3);
    scorer.load(
      Int8Array.from({ length: pieceCount }, (_, index) => index % 3),
    );
    expect(scorer.score()).toBeCloseTo(meanDisagreement(scorer.labels), 12);
    for (let step = 0; step < 200; step++) {
      const piece = Math.floor(random() * pieceCount);
      const target = Math.floor(random() * 3);
      if (!scorer.canMove(piece)) continue;
      const before = scorer.score();
      const delta = scorer.moveDelta(piece, target);
      scorer.move(piece, target, delta);
      expect(scorer.score() - before).toBeCloseTo(delta, 12);
      expect(scorer.score()).toBeCloseTo(meanDisagreement(scorer.labels), 12);
    }
  });

  // Six states, three answers: counting pairs in small groups more picks
  // state 5 alone; counting every pair the same picks {1, 2, 3}.
  const answers = ["200021", "021110", "121210"].map((digits) =>
    Int8Array.from(digits, Number),
  );
  const pieceShares = shares(new Array(6).fill(1));
  const splits = Array.from({ length: 31 }, (_, mask) =>
    Int8Array.from({ length: 6 }, (_, piece) =>
      piece < 5 && ((mask + 1) >> piece) & 1 ? 1 : 0,
    ),
  );
  const bestBy = (score: (labels: Int8Array) => number) =>
    splits
      .map((labels) => ({ labels: labels.join(""), loss: score(labels) }))
      .sort((left, right) => left.loss - right.loss)[0].labels;
  const expected: Record<LossKind, string> = {
    information: "111110",
    pairs: "011100",
  };

  for (const lossKind of LOSS_KIND_IDS) {
    it(`ranks the two-way splits by its own loss (${lossKind})`, () => {
      const summary = emptySummary(6);
      foldAnswers([summary], [pieceShares], answers, [lossKind]);
      const cheap = new SummaryScorer(meanMatrix(summary), pieceShares, 2);
      const exact = new ExactScorer(
        prepareProblem(
          {
            weights: new Float64Array(6).fill(1),
            answers: answers.map((labels) => ({ labels, multiplicity: 1 })),
          },
          lossKind,
        ),
        2,
      );
      expect(
        bestBy((labels) => {
          cheap.load(labels);
          return cheap.score();
        }),
      ).toBe(expected[lossKind]);
      expect(
        bestBy((labels) => {
          exact.load(labels);
          return exact.score();
        }),
      ).toBe(expected[lossKind]);
    });
  }

  it("runs the whole analysis, with ways scored by their own loss", () => {
    const sample = randomAnswers(STATES_MAP.pieceIds.length, 30, 13);
    const weights = pieceWeights(STATES_MAP.pieceIds, "count");
    const summary = emptySummary(STATES_MAP.pieceIds.length);
    foldAnswers([summary], [shares(weights)], sample, ["pairs"]);
    const weighting = new Weighting({
      mapId: STATES_MAP.id,
      weightKind: "count",
      weights,
      fast: { kind: "summary", summary },
      sample,
      lossKind: "pairs",
      settings: { restarts: 4, jumps: 4 },
    });
    const [best] = weighting.exact(3, weighting.cheap(3).ways).ways;
    const mean =
      sample.reduce(
        (sum, answer) => sum + pairDisagreement(best.labels, answer, weights),
        0,
      ) / sample.length;
    expect(best.loss).toBeCloseTo(mean, 9);
    expect(best.loss).toBeLessThan(1);
  });
});

describe("a test counted several times", () => {
  /** Two camps' answers, and a test cut along a line of its own. */
  function withTest(map: MapInfo, copies: number | null, countsAs: number) {
    const answers = twoCamps(map, 7, 4, seededRandom(21)).map(
      (labels, index) => ({
        id: String(index + 1),
        assignment: encodeAssignment(labels),
      }),
    );
    const assignment = encodeAssignment(
      Int8Array.from(centroids(map), ([, y]) => (y > 330 ? 1 : 0)),
    );
    return copies === null
      ? [...answers, { id: "test", assignment, countsAs }]
      : [
          ...answers,
          ...Array.from({ length: copies }, (_, copy) => ({
            id: `copy-${copy}`,
            assignment,
          })),
        ];
  }

  for (const map of [STATES_MAP, COUNTIES_MAP]) {
    for (const method of ["exact", "cheap"] as const) {
      for (const lossKind of LOSS_KIND_IDS) {
        it(`gives the splits that many copies give (${map.id}, ${method}, ${lossKind})`, async () => {
          const ready = await analysisMap(
            map.id === "states" ? "states" : "counties",
            loadCountyPlaces,
          );
          const options = {
            mapId: ready.id,
            weightKind: "area",
            groupCount: 3,
            method,
            lossKind,
            groupTies: true,
          } as const;
          const counted = new Engine().compute(ready, {
            ...options,
            answers: withTest(map, null, 6),
          });
          const copied = new Engine().compute(ready, {
            ...options,
            answers: withTest(map, 6, 1),
          });
          expect(counted?.answerCount).toBe(12);
          expect(copied?.answerCount).toBe(17);
          expect(counted?.ways.length).toBeGreaterThan(0);
          expect(counted?.ways.map(({ labels }) => labels)).toEqual(
            copied?.ways.map(({ labels }) => labels) ?? [],
          );
          counted?.ways.forEach(({ loss }, way) => {
            expect(loss).toBeCloseTo(copied?.ways[way].loss ?? -1, 9);
          });
          expect(counted?.ties?.map(({ leader }) => leader)).toEqual(
            copied?.ties?.map(({ leader }) => leader) ?? [],
          );
        }, 120_000);
      }
    }
  }

  it("keeps its share of the whole when only some answers are read", async () => {
    expect(countInSample(100, 1023, 1023)).toBe(100);
    expect(countInSample(100, 1023, 4092)).toBe(25);
    expect(countInSample(10, 0, 0)).toBe(10);
    // Every answer agrees but the test, which outweighs them all.
    const labels = Int8Array.from(centroids(STATES_MAP), ([x]) =>
      x < 500 ? 0 : 1,
    );
    const test = Int8Array.from(centroids(STATES_MAP), ([, y]) =>
      y < 330 ? 0 : 1,
    );
    const answers = Array.from({ length: 1500 }, (_, index) => ({
      id: String(index + 1),
      assignment: encodeAssignment(labels),
    }));
    const map = await analysisMap("states", loadCountyPlaces);
    for (const [countsAs, expected] of [
      [1000, labels],
      [2000, test],
    ] as const) {
      const result = new Engine().compute(map, {
        mapId: "states",
        weightKind: "count",
        groupCount: 2,
        method: "exact",
        answers: [
          ...answers,
          { id: "test", assignment: encodeAssignment(test), countsAs },
        ],
      });
      expect(result?.sampleSize).toBe(EXACT_SAMPLE_SIZE);
      expect(groupingDistance(result?.ways[0].labels ?? [], expected, 2)).toBe(
        0,
      );
    }
  });

  it("shows the state a county test splits once it counts enough", async () => {
    // Every answer moves whole states; the test cuts Texas and more in two.
    const states = centroids(STATES_MAP);
    const stateOf = COUNTIES_MAP.pieceIds.map((fips) =>
      STATES_MAP.pieceIds.indexOf(
        fips.startsWith("11") ? "24" : fips.slice(0, 2),
      ),
    );
    const answers = Array.from({ length: 12 }, (_, index) => ({
      id: String(index + 1),
      assignment: encodeAssignment(
        Int8Array.from(stateOf, (state) =>
          states[state][0] < 460 + 10 * index ? 0 : 1,
        ),
      ),
    }));
    const assignment = encodeAssignment(
      Int8Array.from(centroids(COUNTIES_MAP), ([, y]) => (y < 400 ? 0 : 1)),
    );
    const map = await analysisMap("counties", loadCountyPlaces);
    const texasColors = (countsAs: number) => {
      const result = new Engine().compute(map, {
        mapId: "counties",
        weightKind: "area",
        groupCount: 2,
        method: "exact",
        nearbyMoves: true,
        answers: [...answers, { id: "test", assignment, countsAs }],
      });
      return new Set(
        COUNTIES_MAP.pieceIds.flatMap((fips, county) =>
          fips.startsWith("48") ? [result?.ways[0].labels[county]] : [],
        ),
      ).size;
    };
    expect(texasColors(1)).toBe(1);
    expect(texasColors(50)).toBe(2);
  }, 120_000);
});
