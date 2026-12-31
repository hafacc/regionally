import {
  COUNTIES_MAP,
  decodeAssignment,
  type MapInfo,
  pieceWeights,
  STATES_MAP,
  type WeightKind,
} from "../maps";
import type { VariantId } from "../variants";
import { type AnswerIndex, deduplicated, indexAnswers } from "./answer-index";
import type { Report } from "./progress";
import type { CountyPlaces } from "./rasterize";
import {
  type Method,
  type MethodResult,
  Weighting,
  type WeightingInput,
} from "./run";
import {
  answerHash,
  countInSample,
  type SampleEntry,
  updateSample,
} from "./sample";
import type { SearchSettings } from "./search";
import {
  emptySummary,
  foldAnswers,
  type LossKind,
  type PairSummary,
  shares,
} from "./summary";
import { groupNearIdentical, groupTies, type TieGroup } from "./ties";

/** One saved answer as the worker needs it. */
export interface WorkerAnswer {
  /** The answer's id, which also decides its place in the hashed sample. */
  id: string;
  /** One digit per piece. */
  assignment: string;
  /**
   * For an admin's test: how many answers it counts as. It is always read,
   * whatever the sample, and keeps its share of the whole there.
   */
  countsAs?: number;
}

/** What the page asks the worker to work out. */
export interface ComputeRequest {
  /** Echoed back on every reply. */
  requestId: number;
  /** Which map. */
  mapId: VariantId;
  /** Every saved answer for the map. */
  answers: readonly WorkerAnswer[];
  /** Which weighting. */
  weightKind: WeightKind;
  /** Number of groups, k. */
  groupCount: number;
  /** Which method. */
  method: Method;
  /** Which loss both methods use; `information` by default. */
  lossKind?: LossKind;
  /** Whether to also group the near-identical ways. */
  groupTies?: boolean;
  /**
   * Whether each polish moves a piece only into a region a bordering or
   * similar piece is in, on maps that have neighbors; off by default.
   */
  nearbyMoves?: boolean;
}

/** One method's result for one weighting and k, with what it was built on. */
export interface ComputedResult extends MethodResult {
  /** Answers in the summary. */
  answerCount: number;
  /** Answers the exact method read. */
  sampleSize: number;
  /** How long this request took, in milliseconds. */
  millis: number;
  /** The ways grouped with those too close to tell apart, when asked for. */
  ties?: TieGroup[];
}

/**
 * How the analysis reads one map: its pieces, how an answer is decoded, and
 * how hard to search. The states keep a dense pair summary of every answer;
 * the counties, with 3,142 pieces, read the hashed sample in
 * factor form instead.
 */
export interface AnalysisMap {
  /** The map's id, which also seeds its runs and its sample. */
  id: VariantId;
  /** What the answers paint. */
  pieces: MapInfo;
  /** Whether the fast method keeps a dense pair summary. */
  dense: boolean;
  /** One stored answer as the analysis reads it, or null if it doesn't parse. */
  decode(assignment: string): Int8Array | null;
  /** Search effort, over `defaultSearchSettings`. */
  settings?: Partial<SearchSettings>;
  /** Subspace iterations for the positions. */
  positionIterations?: number;
  /** Most sampled answers the positions read. */
  positionAnswers?: number;
  /** Nearest pieces each polish moves pieces among, when asked to keep moves nearby. */
  neighborCount?: number;
  /** Pieces sharing a border, also neighbors in each polish. */
  adjacent?: readonly (readonly number[])[];
}

/** The counties' search effort: each move reads every sampled answer. */
const COUNTY_SETTINGS: Partial<SearchSettings> = {
  restarts: 6,
  jumps: 12,
  polishSweeps: 30,
};

/**
 * The analysis of one map, with what it needs loaded: the counties' borders,
 * which steer the search.
 */
export async function analysisMap(
  id: VariantId,
  loadPlaces: () => Promise<CountyPlaces>,
): Promise<AnalysisMap> {
  if (id === "states") {
    return { id, pieces: STATES_MAP, dense: true, decode: decodeAssignment };
  } else {
    const { adjacent } = await loadPlaces();
    return {
      id,
      pieces: COUNTIES_MAP,
      dense: false,
      decode: (assignment) =>
        assignment.length === COUNTIES_MAP.pieceIds.length
          ? decodeAssignment(assignment)
          : null,
      settings: COUNTY_SETTINGS,
      positionIterations: 6,
      positionAnswers: 256,
      neighborCount: 10,
      adjacent,
    };
  }
}

/** What the engine keeps for one map between requests. */
interface MapState {
  map: AnalysisMap;
  answers: Map<string, Int8Array>;
  // What each admin's test among them counts as.
  counts: Map<string, number>;
  sample: SampleEntry[];
  // Both keyed by `weightingKey`.
  summaries: Map<string, { summary: PairSummary; folded: Set<string> }>;
  weightings: Map<string, Weighting>;
  results: Map<string, MethodResult>;
  // The sample indexed, shared by every weighting.
  index: AnswerIndex | null;
}

/** What a summary and its weighting are kept under. */
function weightingKey(weightKind: WeightKind, lossKind: LossKind): string {
  return `${weightKind}-${lossKind}`;
}

/**
 * The analysis as the worker runs it: per map, the decoded answers, the
 * hashed sample, the fast method's summaries, positions and every result
 * worked out so far, kept between requests so asking again is instant.
 */
export class Engine {
  private readonly states = new Map<string, MapState>();

  /** Bring a map's state up to the saved answers. */
  private sync(map: AnalysisMap, answers: readonly WorkerAnswer[]): MapState {
    let state = this.states.get(map.id);
    const incoming = new Map(
      answers.map((answer) => [answer.id, answer.countsAs]),
    );
    // A deleted or differently counted answer means rebuilding, since a summary can't take an
    // answer back out exactly.
    if (
      !state ||
      [...state.answers.keys()].some(
        (id) => !incoming.has(id) || incoming.get(id) !== state?.counts.get(id),
      )
    ) {
      state = {
        map,
        answers: new Map(),
        counts: new Map(),
        sample: [],
        summaries: new Map(),
        weightings: new Map(),
        results: new Map(),
        index: null,
      };
      this.states.set(map.id, state);
    }
    const added: SampleEntry[] = [];
    for (const answer of answers) {
      if (state.answers.has(answer.id)) continue;
      const decoded = map.decode(answer.assignment);
      if (!decoded) continue;
      state.answers.set(answer.id, decoded);
      if (answer.countsAs !== undefined)
        state.counts.set(answer.id, answer.countsAs);
      added.push({
        id: answer.id,
        hash:
          answer.countsAs === undefined ? answerHash(answer.id, map.id) : -1,
      });
    }
    if (added.length > 0) {
      state.sample = updateSample(state.sample, added);
      state.weightings.clear();
      state.results.clear();
      state.index = null;
    }
    return state;
  }

  private summaryFor(
    state: MapState,
    weightKind: WeightKind,
    lossKind: LossKind,
  ): PairSummary {
    const pieceIds = state.map.pieces.pieceIds;
    const key = weightingKey(weightKind, lossKind);
    let kept = state.summaries.get(key);
    if (!kept) {
      kept = { summary: emptySummary(pieceIds.length), folded: new Set() };
      state.summaries.set(key, kept);
    }
    const folded = kept.folded;
    const fresh = [...state.answers].filter(([id]) => !folded.has(id));
    if (fresh.length > 0) {
      foldAnswers(
        [kept.summary],
        [shares(pieceWeights(pieceIds, weightKind))],
        fresh.flatMap(([id, labels]) =>
          Array.from({ length: state.counts.get(id) ?? 1 }, () => labels),
        ),
        [lossKind],
      );
      for (const [id] of fresh) kept.folded.add(id);
    }
    return kept.summary;
  }

  private weightingFor(
    state: MapState,
    weightKind: WeightKind,
    lossKind: LossKind,
    report: Report,
  ): Weighting {
    const key = weightingKey(weightKind, lossKind);
    let weighting = state.weightings.get(key);
    if (!weighting) {
      const map = state.map;
      report({ doing: "Adding up the answers", done: null });
      const sample = state.sample.map(
        (entry) => state.answers.get(entry.id) as Int8Array,
      );
      const tests = state.counts.size;
      const sampleCounts =
        tests > 0
          ? state.sample.map(({ id }) => {
              const countsAs = state.counts.get(id);
              return countsAs === undefined
                ? 1
                : countInSample(
                    countsAs,
                    sample.length - tests,
                    state.answers.size - tests,
                  );
            })
          : undefined;
      if (!map.dense && !state.index) {
        state.index = indexAnswers(
          deduplicated(sample, sampleCounts),
          map.pieces.pieceIds.length,
        );
      }
      const input: WeightingInput = {
        mapId: map.id,
        weightKind,
        weights: pieceWeights(map.pieces.pieceIds, weightKind),
        fast: map.dense
          ? {
              kind: "summary",
              summary: this.summaryFor(state, weightKind, lossKind),
            }
          : { kind: "factor" },
        sample,
        sampleCounts,
        index: state.index ?? undefined,
        settings: map.settings,
        lossKind,
        positionIterations: map.positionIterations,
        positionAnswers: map.positionAnswers,
        neighborCount: map.neighborCount,
        adjacent: map.adjacent,
      };
      weighting = new Weighting(input);
      state.weightings.set(key, weighting);
    }
    return weighting;
  }

  private resultFor(
    state: MapState,
    request: Omit<ComputeRequest, "requestId">,
    report: Report,
  ): MethodResult {
    const { weightKind, groupCount, method } = request;
    const lossKind = request.lossKind ?? "information";
    const nearby = request.nearbyMoves ?? false;
    const key = (which: Method) =>
      `${weightingKey(weightKind, lossKind)}-${groupCount}-${which}-${nearby ? "nearby" : "anywhere"}`;
    const weighting = this.weightingFor(state, weightKind, lossKind, report);
    let cheap = state.results.get(key("cheap"));
    let exact = state.results.get(key("exact"));
    const tries =
      (cheap ? 0 : weighting.cheapTries) +
      (method === "cheap" || exact ? 0 : weighting.exactTries);
    let tried = 0;
    const onTried = () => {
      tried++;
      report({ doing: "Comparing splits", done: tried / tries });
    };
    if (!cheap) {
      cheap = weighting.cheap(groupCount, nearby, onTried);
      state.results.set(key("cheap"), cheap);
    }
    if (method === "cheap") {
      return cheap;
    } else {
      if (!exact) {
        exact = weighting.exact(groupCount, cheap.ways, nearby, onTried);
        state.results.set(key("exact"), exact);
      }
      return exact;
    }
  }

  /**
   * Work out one method's result for one map, weighting and k, from every
   * saved answer; null when no answer parses.
   */
  compute(
    map: AnalysisMap,
    request: Omit<ComputeRequest, "requestId">,
    report: Report = () => {},
  ): Omit<ComputedResult, "millis"> | null {
    const state = this.sync(map, request.answers);
    if (state.answers.size === 0) return null;
    const result = this.resultFor(state, request, report);
    const lossKind = request.lossKind ?? "information";
    let ties: TieGroup[] | undefined;
    if (request.groupTies) {
      const weighting = this.weightingFor(
        state,
        request.weightKind,
        lossKind,
        () => {},
      );
      ties = map.dense
        ? groupTies(
            result.ways,
            weighting.sample,
            weighting.weights,
            request.groupCount,
            lossKind,
            weighting.sampleCounts,
          )
        : groupNearIdentical(
            result.ways,
            weighting.weights,
            request.groupCount,
          );
    }
    return {
      ...result,
      answerCount: state.answers.size,
      sampleSize: state.sample.length,
      ties,
    };
  }
}
