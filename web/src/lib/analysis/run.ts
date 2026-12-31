import type { WeightKind } from "../maps";
import { type AnswerIndex, deduplicated, indexAnswers } from "./answer-index";
import { SummaryScorer } from "./cheap";
import { columnWeights, FactorScorer, factorProduct } from "./factor";
import { type Positions, spectralPositions } from "./positions";
import { seededRandom } from "./random";
import { hash53 } from "./sample";
import {
  ExactScorer,
  type PreparedProblem,
  prepareIndexed,
  type Scorer,
} from "./scorer";
import {
  alignTo,
  defaultSearchSettings,
  type Neighbors,
  nearestNeighbors,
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
function partSeed(...parts: (string | number)[]): number {
  return hash53(parts.join("/")) % 4294967296;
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

/**
 * What the fast method reads: the dense pair summary of every answer (the
 * states), or the sample's answers in factor form (maps with thousands of
 * pieces, whose dense summary would not fit).
 */
export type FastSource =
  | { kind: "summary"; summary: PairSummary }
  | { kind: "factor" };

/** What a `Weighting` is built from. */
export interface WeightingInput {
  /** Map id, which seeds the random numbers. */
  mapId: string;
  /** Which weighting. */
  weightKind: WeightKind;
  /** Weight per piece. */
  weights: Float64Array;
  /** What the fast method reads. */
  fast: FastSource;
  /** The exact method's answers: the hashed sample, lowest hash first. */
  sample: readonly Int8Array[];
  /** How many answers each of the sample counts as; one each by default. */
  sampleCounts?: readonly number[];
  /** The sample deduplicated and indexed, when already built. */
  index?: AnswerIndex;
  /** Search effort; defaults to `defaultSearchSettings`. */
  settings?: Partial<SearchSettings>;
  /** Which loss both methods use; `information` by default. */
  lossKind?: LossKind;
  /** Subspace iterations for the positions; 20 by default. */
  positionIterations?: number;
  /**
   * Most sampled answers the positions read, in factor form; all by default.
   * The positions only seed and steer the search, so a random part of the
   * sample places pieces nearly as well, for a fraction of the time.
   */
  positionAnswers?: number;
  /**
   * Nearest pieces in position each polish moves pieces among when asked to
   * keep moves nearby (see `descend`); none by default, so every piece may
   * always move to every group.
   */
  neighborCount?: number;
  /** Pieces sharing a border on the map, also neighbors in each polish. */
  adjacent?: readonly (readonly number[])[];
}

/**
 * One weighting of one map, ready to search: the fast method's summary and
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
  /** Each piece's share of the map's weight. */
  readonly pieceShares: Float64Array;
  /** Spectral positions from the summary. */
  readonly positions: Positions;
  /** Search effort. */
  readonly settings: SearchSettings;
  private readonly fastScorer: (groupCount: number) => Scorer;
  private readonly neighborCount: number;
  private readonly adjacent: readonly (readonly number[])[] | undefined;
  private neighbors: Neighbors | null = null;
  private index: AnswerIndex | null;
  private prepared: PreparedProblem | null = null;

  /** Build the fast method's summary and the positions for one weighting. */
  constructor(input: WeightingInput) {
    this.mapId = input.mapId;
    this.weightKind = input.weightKind;
    this.weights = input.weights;
    this.sample = input.sample;
    this.sampleCounts = input.sampleCounts;
    this.lossKind = input.lossKind ?? "information";
    this.settings = { ...defaultSearchSettings(), ...input.settings };
    this.neighborCount = input.neighborCount ?? 0;
    this.adjacent = input.adjacent;
    this.index = input.index ?? null;
    this.pieceShares = shares(input.weights);
    const iterations = input.positionIterations ?? 20;
    if (input.fast.kind === "summary") {
      const matrix = meanMatrix(input.fast.summary);
      this.positions = spectralPositions(
        matrix,
        this.pieceShares,
        POSITION_DIMENSIONS,
        iterations,
      );
      this.fastScorer = (groupCount) =>
        new SummaryScorer(matrix, this.pieceShares, groupCount);
    } else {
      const index = this.answerIndex();
      const weights = columnWeights(index, this.pieceShares, this.lossKind);
      this.positions = spectralPositions(
        factorProduct(index, weights, input.positionAnswers),
        this.pieceShares,
        POSITION_DIMENSIONS,
        iterations,
      );
      this.fastScorer = (groupCount) =>
        new FactorScorer(index, weights, this.pieceShares, groupCount);
    }
  }

  /**
   * The pieces each polish may move pieces among when `nearby`, worked out
   * the first time; undefined, so any move is tried, otherwise or when the
   * map has no neighbor count.
   */
  private neighborsFor(nearby: boolean): Neighbors | undefined {
    if (!nearby || this.neighborCount === 0) return undefined;
    this.neighbors ??= nearestNeighbors(
      this.positions,
      this.neighborCount,
      this.adjacent,
    );
    return this.neighbors;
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

  /** The sample, deduplicated and indexed by piece. */
  answerIndex(): AnswerIndex {
    this.index ??= indexAnswers(
      deduplicated(this.sample, this.sampleCounts),
      this.weights.length,
    );
    return this.index;
  }

  /** The sample indexed for the exact scorer. */
  problem(): PreparedProblem {
    this.prepared ??= prepareIndexed(
      this.answerIndex(),
      this.weights,
      this.lossKind,
    );
    return this.prepared;
  }

  /**
   * The cheap method's ways into `groupCount` groups; with `nearby`, each
   * polish moves a piece only into a group one of its neighbors is in.
   * `onTried` is called after each start and jump.
   */
  cheap(
    groupCount: number,
    nearby = false,
    onTried?: () => void,
  ): MethodResult {
    const ways = searchWays(
      this.fastScorer(groupCount),
      this.positions,
      this.pieceShares,
      seededRandom(this.seed(groupCount, "cheap")),
      this.settings,
      [],
      this.neighborsFor(nearby),
      onTried,
    );
    return finish(ways, groupCount);
  }

  /**
   * The exact method's ways into `groupCount` groups; its search
   * also starts from `seeds`, the cheap method's best ways. `nearby` and
   * `onTried` are as for `cheap`.
   */
  exact(
    groupCount: number,
    seeds: readonly Way[],
    nearby = false,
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
      this.neighborsFor(nearby),
      onTried,
    );
    return finish(ways, groupCount);
  }
}
