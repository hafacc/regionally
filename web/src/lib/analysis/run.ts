import type { WeightKind } from "../maps";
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
  type SearchSettings,
  searchWays,
  type Way,
} from "./search";
import { type LossKind, meanMatrix, type PairSummary, shares } from "./summary";

/** The two methods. */
export type Method = "exact" | "cheap";

/** One method's results for one k. */
export interface MethodResult {
  /**
   * The ways found, lowest loss first, at most `MAX_LISTED_WAYS`, groups
   * renamed to match the first.
   */
  ways: Way[];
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

/** Most of the cheap method's ways the exact search also starts from. */
const EXACT_SEEDS = 8;

/** A seed for one part of a run, the same every time for the same part. */
export function partSeed(...parts: (string | number)[]): number {
  return hash53(parts.join("/")) % 4294967296;
}

/**
 * Answers counted once each, with how many copies of each there were, or
 * with `counts`, what they count as together.
 */
function deduplicated(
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

/**
 * The ways to list: the first `MAX_LISTED_WAYS`, lowest loss first, groups
 * renamed to match the best.
 */
function finish(ways: readonly Way[], groupCount: number): MethodResult {
  const listed = ways.slice(0, MAX_LISTED_WAYS);
  return {
    ways: listed.map((way, index) =>
      index === 0
        ? way
        : {
            labels: alignTo(way.labels, listed[0].labels, groupCount),
            loss: way.loss,
          },
    ),
  };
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

/** What a `Weighting` is built from. */
export interface WeightingInput {
  /** Map id, which seeds the random numbers. */
  mapId: string;
  /** Which weighting. */
  weightKind: WeightKind;
  /** Weight per piece. */
  weights: Float64Array;
  /** The pair summary of every answer. */
  summary: PairSummary;
  /** The exact method's answers: the hashed sample, lowest hash first. */
  sample: readonly Int8Array[];
  /** How many answers each of the sample counts as; one each by default. */
  sampleCounts?: readonly number[];
  /** Search effort; defaults to `defaultSearchSettings`. */
  settings?: Partial<SearchSettings>;
  /** Which loss both methods use; `information` by default. */
  lossKind?: LossKind;
}

/**
 * One weighting of one map, ready to search: its summary's mean matrix and
 * positions, and the hashed sample. The exact method's indexed answers are
 * worked out the first time they are needed.
 */
export class Weighting {
  /** Map id, which seeds the random numbers. */
  readonly mapId: string;
  /** Which weighting. */
  readonly weightKind: WeightKind;
  /** Weight per piece. */
  readonly weights: Float64Array;
  /** The exact method's answers: the hashed sample, lowest hash first. */
  readonly sample: readonly Int8Array[];
  /** How many answers each of the sample counts as; one each when absent. */
  readonly sampleCounts: readonly number[] | undefined;
  /** Which loss both methods use. */
  readonly lossKind: LossKind;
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
  constructor(input: WeightingInput) {
    this.mapId = input.mapId;
    this.weightKind = input.weightKind;
    this.weights = input.weights;
    this.sample = input.sample;
    this.sampleCounts = input.sampleCounts;
    this.lossKind = input.lossKind ?? "information";
    const built = positionsFor(input.summary, input.weights);
    this.matrix = built.matrix;
    this.pieceShares = built.pieceShares;
    this.positions = built.positions;
    this.settings = { ...defaultSearchSettings(), ...input.settings };
  }

  /** The seed for one method and k; the default loss keeps its old seeds. */
  private seed(groupCount: number, method: Method): number {
    return this.lossKind === "information"
      ? partSeed(this.mapId, this.weightKind, groupCount, method)
      : partSeed(
          this.mapId,
          this.weightKind,
          groupCount,
          method,
          this.lossKind,
        );
  }

  /** The starts and jumps `cheap` tries. */
  get cheapTries(): number {
    return this.settings.restarts + this.settings.jumps;
  }

  /** The most starts and jumps `exact` tries. */
  get exactTries(): number {
    const { restarts, jumps } = exactSettings(this.settings);
    return EXACT_SEEDS + restarts + jumps;
  }

  /** The sample indexed for the exact scorer. */
  problem(): PreparedProblem {
    this.prepared ??= prepareProblem(
      {
        weights: this.weights,
        answers: deduplicated(this.sample, this.sampleCounts),
      },
      this.lossKind,
    );
    return this.prepared;
  }

  /**
   * The cheap method's ways into `groupCount` groups. `onTried` is called
   * after each start and jump.
   */
  cheap(groupCount: number, onTried?: () => void): MethodResult {
    const scorer = new SummaryScorer(this.matrix, this.pieceShares, groupCount);
    const ways = searchWays(
      scorer,
      this.positions,
      this.pieceShares,
      seededRandom(this.seed(groupCount, "cheap")),
      this.settings,
      [],
      onTried,
    );
    return finish(ways, groupCount);
  }

  /**
   * The exact method's ways into `groupCount` groups; its search
   * also starts from `seeds`, the cheap method's best ways. `onTried` is as
   * for `cheap`.
   */
  exact(
    groupCount: number,
    seeds: readonly Way[],
    onTried?: () => void,
  ): MethodResult {
    const scorer = new ExactScorer(this.problem(), groupCount);
    const ways = searchWays(
      scorer,
      this.positions,
      this.pieceShares,
      seededRandom(this.seed(groupCount, "exact")),
      exactSettings(this.settings),
      seeds.slice(0, EXACT_SEEDS).map((way) => way.labels),
      onTried,
    );
    return finish(ways, groupCount);
  }
}
