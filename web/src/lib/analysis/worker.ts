import {
  decodeAssignment,
  type MapInfo,
  mapById,
  pieceWeights,
  type WeightKind,
} from "../maps";
import { type Method, type MethodResult, Weighting } from "./run";
import { answerHash, type SampleEntry, updateSample } from "./sample";
import { emptySummary, foldAnswers, type PairSummary, shares } from "./summary";
import { groupTies, type TieGroup } from "./ties";

/** One saved answer as the worker needs it. */
export interface WorkerAnswer {
  /** The answer's id, which also decides its place in the hashed sample. */
  id: string;
  /** One digit per piece. */
  assignment: string;
}

/** What the page asks the worker to work out. */
export interface ComputeRequest {
  /** Echoed back on every reply. */
  requestId: number;
  /** Which map. */
  mapId: string;
  /** Every saved answer for the map. */
  answers: readonly WorkerAnswer[];
  /** Which weighting. */
  weightKind: WeightKind;
  /** Number of groups, k. */
  groupCount: number;
  /** Which method. */
  method: Method;
  /** Whether to also group the near-identical ways. */
  groupTies?: boolean;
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

/** What the worker sends back. */
export type WorkerMessage =
  | { kind: "progress"; requestId: number; stage: string }
  | { kind: "result"; requestId: number; result: ComputedResult | null }
  | { kind: "error"; requestId: number; message: string };

/** What the worker keeps for one map between requests. */
interface MapState {
  map: MapInfo;
  answers: Map<string, Int8Array>;
  sample: SampleEntry[];
  summaries: Partial<
    Record<WeightKind, { summary: PairSummary; folded: Set<string> }>
  >;
  weightings: Partial<Record<WeightKind, Weighting>>;
  results: Map<string, MethodResult>;
}

const states = new Map<string, MapState>();

/**
 * Bring a map's state up to the saved answers. New answers are folded into
 * the summaries kept so far; a deleted one means rebuilding them, since a
 * summary can't take an answer back out exactly.
 */
function sync(map: MapInfo, answers: readonly WorkerAnswer[]): MapState {
  let state = states.get(map.id);
  const incoming = new Set(answers.map((answer) => answer.id));
  if (!state || [...state.answers.keys()].some((id) => !incoming.has(id))) {
    state = {
      map,
      answers: new Map(),
      sample: [],
      summaries: {},
      weightings: {},
      results: new Map(),
    };
    states.set(map.id, state);
  }
  const added: SampleEntry[] = [];
  for (const answer of answers) {
    if (!state.answers.has(answer.id)) {
      state.answers.set(answer.id, decodeAssignment(answer.assignment));
      added.push({ id: answer.id, hash: answerHash(answer.id, map.id) });
    }
  }
  if (added.length > 0) {
    state.sample = updateSample(state.sample, added);
    state.weightings = {};
    state.results.clear();
  }
  return state;
}

function summaryFor(state: MapState, weightKind: WeightKind): PairSummary {
  const pieceCount = state.map.pieceIds.length;
  state.summaries[weightKind] ??= {
    summary: emptySummary(pieceCount),
    folded: new Set(),
  };
  const kept = state.summaries[weightKind];
  const fresh = [...state.answers].filter(([id]) => !kept.folded.has(id));
  if (fresh.length > 0) {
    foldAnswers(
      [kept.summary],
      [shares(pieceWeights(state.map.pieceIds, weightKind))],
      fresh.map(([, labels]) => labels),
    );
    for (const [id] of fresh) kept.folded.add(id);
  }
  return kept.summary;
}

function weightingFor(
  state: MapState,
  weightKind: WeightKind,
  report: (stage: string) => void,
): Weighting {
  let weighting = state.weightings[weightKind];
  if (!weighting) {
    report("Adding up the answers");
    const summary = summaryFor(state, weightKind);
    report("Placing pieces");
    weighting = new Weighting(
      state.map.id,
      weightKind,
      pieceWeights(state.map.pieceIds, weightKind),
      summary,
      state.sample.map((entry) => state.answers.get(entry.id) as Int8Array),
    );
    state.weightings[weightKind] = weighting;
  }
  return weighting;
}

function resultFor(
  state: MapState,
  request: ComputeRequest,
  report: (stage: string) => void,
): MethodResult {
  const { weightKind, groupCount, method } = request;
  const key = (which: Method) => `${weightKind}-${groupCount}-${which}`;
  const weighting = weightingFor(state, weightKind, report);
  let cheap = state.results.get(key("cheap"));
  if (!cheap) {
    report("Searching with the fast method");
    cheap = weighting.cheap(groupCount);
    state.results.set(key("cheap"), cheap);
  }
  if (method === "cheap") {
    return cheap;
  } else {
    let exact = state.results.get(key("exact"));
    if (!exact) {
      report("Searching with the exact method");
      exact = weighting.exact(groupCount, cheap.ways);
      state.results.set(key("exact"), exact);
    }
    return exact;
  }
}

/** The slice of a dedicated worker's global scope this file uses. */
interface WorkerScope {
  onmessage: ((event: MessageEvent<ComputeRequest>) => void) | null;
  postMessage(message: WorkerMessage): void;
}

// The project's lib is the DOM's, so the worker's own scope is typed here.
const scope = self as unknown as WorkerScope;

scope.onmessage = (event: MessageEvent<ComputeRequest>) => {
  const request = event.data;
  const { requestId } = request;
  const started = performance.now();
  try {
    const map = mapById(request.mapId);
    if (!map) throw new Error(`no map ${request.mapId}`);
    const state = sync(map, request.answers);
    if (state.answers.size === 0) {
      scope.postMessage({ kind: "result", requestId, result: null });
      return;
    }
    const result = resultFor(state, request, (stage) =>
      scope.postMessage({ kind: "progress", requestId, stage }),
    );
    const ties = request.groupTies
      ? groupTies(
          result.ways,
          weightingFor(state, request.weightKind, () => {}).sample,
          pieceWeights(map.pieceIds, request.weightKind),
          request.groupCount,
        )
      : undefined;
    scope.postMessage({
      kind: "result",
      requestId,
      result: {
        ...result,
        answerCount: state.answers.size,
        sampleSize: state.sample.length,
        millis: performance.now() - started,
        ties,
      },
    });
  } catch (error) {
    scope.postMessage({
      kind: "error",
      requestId,
      message: error instanceof Error ? error.message : String(error),
    });
  }
};
