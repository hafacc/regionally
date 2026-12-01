import { WEIGHT_KIND_IDS, type WeightKind } from "../maps";
import { SummaryScorer } from "./cheap";
import { type Positions, spectralPositions } from "./positions";
import { seededRandom } from "./random";
import { hash53 } from "./sample";
import {
  ExactScorer,
  type PreparedProblem,
  type ProblemAnswer,
  prepareProblem,
} from "./scorer";
import {
  alignTo,
  defaultSearchSettings,
  groupingDistance,
  type SearchSettings,
  searchWays,
  type Way,
} from "./search";
import { meanMatrix, type PairSummary, shares } from "./summary";

/** The two methods. */
export type Method = "exact" | "cheap";

/** One method's results for one k. */
export interface MethodResult {
  /**
   * The clearly different ways found, lowest loss first, at most
   * `MAX_LISTED_WAYS`, groups renamed to match the first.
   */
  ways: Way[];
}

/** Both methods' results for one weighting and one k. */
export interface GroupResult {
  /** Number of groups, k. */
  groupCount: number;
  /** Mean VI against the answers in the hashed sample. */
  exact: MethodResult;
  /** The pair summary's loss. */
  cheap: MethodResult;
}

/** How long each part of a run took, in milliseconds. */
export interface RunTimings {
  /** Positions from the summary, for every weighting. */
  positions: number;
  /** The cheap method's search, every weighting and k. */
  cheap: number;
  /** The exact method's search, every weighting and k. */
  exact: number;
}

/** What a map's run needs. */
export interface RunInput {
  /** Map id, which seeds the run's random numbers. */
  mapId: string;
  /** Weight per piece, per weighting. */
  weights: Readonly<Record<WeightKind, Float64Array>>;
  /** The pair summary of every answer, per weighting. */
  summaries: Readonly<Record<WeightKind, PairSummary>>;
  /** The exact method's answers: the hashed sample, lowest hash first. */
  sample: readonly Int8Array[];
  /** Which k to compute. */
  groupCounts: readonly number[];
  /** Search effort; defaults to `defaultSearchSettings`. */
  settings?: Partial<SearchSettings>;
  /** Weightings to compute; all by default. */
  weightKinds?: readonly WeightKind[];
  /** Called after each weighting and k. */
  onProgress?: (weight: WeightKind, groupCount: number) => void;
  /** Milliseconds for the timings; wall clock by default. */
  clock?: () => number;
}

/** A map's finished results, per weighting. */
export interface RunOutput {
  /** Per weighting, one result per k in `groupCounts` order. */
  results: Partial<Record<WeightKind, GroupResult[]>>;
  /** Where the time went. */
  timings: RunTimings;
}

/** Most ways a result lists. */
export const MAX_LISTED_WAYS = 10;
/** Spectral dimensions the positions keep. */
const POSITION_DIMENSIONS = 10;

/**
 * The exact method's search effort: it starts from the cheap method's ways,
 * which already cover the positions, so it needs a third of the restarts and
 * jumps of its own. Each of its polishes costs O(answers) per move.
 */
function exactSettings(settings: SearchSettings): SearchSettings {
  return {
    ...settings,
    restarts: Math.ceil(settings.restarts / 3),
    jumps: Math.ceil(settings.jumps / 3),
  };
}

/** A seed for one part of a run, the same every time for the same part. */
export function partSeed(...parts: (string | number)[]): number {
  return hash53(parts.join("/")) % 4294967296;
}

/** Answers counted once each with their multiplicity. */
function deduplicated(sample: readonly Int8Array[]): ProblemAnswer[] {
  const byKey = new Map<string, ProblemAnswer>();
  for (const labels of sample) {
    const key = labels.join("");
    const existing = byKey.get(key);
    if (existing) {
      existing.multiplicity++;
    } else {
      byKey.set(key, { labels, multiplicity: 1 });
    }
  }
  return [...byKey.values()];
}

/**
 * Pieces two listed ways differ in at least: 3% of the map, at least 2. Ways
 * closer than that read as the same line drawn a little differently.
 */
export function distinctPieces(pieceCount: number): number {
  return Math.max(2, Math.ceil(pieceCount * 0.03));
}

/**
 * The ways to list: lowest loss first, each one at least `distinctPieces`
 * from every better one listed, at most `MAX_LISTED_WAYS`, groups renamed to
 * match the best.
 */
function finish(ways: readonly Way[], groupCount: number): MethodResult {
  const apart = distinctPieces(ways[0]?.labels.length ?? 0);
  const listed: Way[] = [];
  for (const way of ways) {
    if (listed.length >= MAX_LISTED_WAYS) break;
    const near = listed.some(
      (kept) => groupingDistance(kept.labels, way.labels, groupCount) < apart,
    );
    if (!near) {
      listed.push(
        listed.length === 0
          ? way
          : {
              labels: alignTo(way.labels, listed[0].labels, groupCount),
              loss: way.loss,
            },
      );
    }
  }
  return { ways: listed };
}

/** Positions for one weighting, from its summary. */
export function positionsFor(
  summary: PairSummary,
  weights: Float64Array,
): { matrix: Float64Array; pieceShares: Float64Array; positions: Positions } {
  const matrix = meanMatrix(summary);
  const pieceShares = shares(weights);
  const positions = spectralPositions(matrix, pieceShares, POSITION_DIMENSIONS);
  return { matrix, pieceShares, positions };
}

/**
 * One weighting of one map, ready to search: its summary's mean matrix and
 * positions, and the hashed sample. The exact method's indexed answers are
 * worked out the first time they are needed.
 */
export class Weighting {
  /** The summary's mean matrix. */
  readonly matrix: Float64Array;
  /** Each piece's share of the map's weight. */
  readonly pieceShares: Float64Array;
  /** Spectral positions from the summary. */
  readonly positions: Positions;
  /** Search effort. */
  readonly settings: SearchSettings;
  private prepared: PreparedProblem | null = null;

  /** Build the matrix and positions from a weighting's summary. */
  constructor(
    /** Map id, which seeds the random numbers. */
    readonly mapId: string,
    /** Which weighting. */
    readonly weightKind: WeightKind,
    /** Weight per piece. */
    readonly weights: Float64Array,
    /** The pair summary of every answer. */
    readonly summary: PairSummary,
    /** The exact method's answers: the hashed sample, lowest hash first. */
    readonly sample: readonly Int8Array[],
    settings?: Partial<SearchSettings>,
  ) {
    const built = positionsFor(summary, weights);
    this.matrix = built.matrix;
    this.pieceShares = built.pieceShares;
    this.positions = built.positions;
    this.settings = { ...defaultSearchSettings(weights.length), ...settings };
  }

  /** The sample indexed for the exact scorer. */
  problem(): PreparedProblem {
    this.prepared ??= prepareProblem({
      weights: this.weights,
      answers: deduplicated(this.sample),
    });
    return this.prepared;
  }

  /** The cheap method's ways into `groupCount` groups. */
  cheap(groupCount: number): MethodResult {
    const scorer = new SummaryScorer(this.matrix, this.pieceShares, groupCount);
    const ways = searchWays(
      scorer,
      this.positions,
      this.pieceShares,
      seededRandom(partSeed(this.mapId, this.weightKind, groupCount, "cheap")),
      this.settings,
    );
    return finish(ways, groupCount);
  }

  /**
   * The exact method's ways into `groupCount` groups; its search
   * also starts from `seeds`, the cheap method's best ways.
   */
  exact(groupCount: number, seeds: readonly Way[]): MethodResult {
    const scorer = new ExactScorer(this.problem(), groupCount);
    const ways = searchWays(
      scorer,
      this.positions,
      this.pieceShares,
      seededRandom(partSeed(this.mapId, this.weightKind, groupCount, "exact")),
      exactSettings(this.settings),
      seeds.slice(0, 8).map((way) => way.labels),
    );
    return finish(ways, groupCount);
  }
}

/**
 * Run both methods on one map: for each weighting, positions from its
 * summary, then for each k the cheap search, the exact search (also started
 * from the cheap method's ways), each listing its clearly different ways.
 * Deterministic for the same input.
 */
export function analyzeMap(input: RunInput): RunOutput {
  const timings: RunTimings = { positions: 0, cheap: 0, exact: 0 };
  const clock = input.clock ?? (() => performance.now());
  const results: Partial<Record<WeightKind, GroupResult[]>> = {};
  for (const weightKind of input.weightKinds ?? WEIGHT_KIND_IDS) {
    const summary = input.summaries[weightKind];
    if (summary.answerCount === 0 || input.sample.length === 0) continue;
    let started = clock();
    const weighting = new Weighting(
      input.mapId,
      weightKind,
      input.weights[weightKind],
      summary,
      input.sample,
      input.settings,
    );
    timings.positions += clock() - started;
    const perGroup: GroupResult[] = [];
    for (const groupCount of input.groupCounts) {
      started = clock();
      const cheap = weighting.cheap(groupCount);
      timings.cheap += clock() - started;
      started = clock();
      const exact = weighting.exact(groupCount, cheap.ways);
      timings.exact += clock() - started;
      perGroup.push({ groupCount, exact, cheap });
      input.onProgress?.(weightKind, groupCount);
    }
    results[weightKind] = perGroup;
  }
  return { results, timings };
}
