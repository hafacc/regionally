import { loadLandAtlas } from "../land-atlas";
import type { MapPoint } from "../points";
import {
  type AnalysisMap,
  analysisMap,
  type ComputedResult,
  type ComputeRequest,
  Engine,
} from "./engine";
import type { Spots } from "./point-consensus";
import {
  type PointsComputed,
  PointsEngine,
  type PointsRequest,
  pointsLand,
} from "./points-engine";
import type { Progress } from "./progress";
import { loadCountyPlaces } from "./rasterize";
import { type ShownLand, shownLand, shownPoints } from "./shown-points";

/** Asks for a results map's points without those that don't show. */
export interface PruneRequest {
  /** Marks it apart from the searches. */
  kind: "prune";
  /** Echoed back on every reply. */
  requestId: number;
  /** The points. */
  points: readonly MapPoint[];
}

/** Any request the worker takes. */
type Request = ComputeRequest | PointsRequest | PruneRequest;

/** What the worker sends back. */
export type WorkerMessage =
  | { kind: "progress"; requestId: number; progress: Progress }
  | { kind: "result"; requestId: number; result: ComputedResult | null }
  | { kind: "points"; requestId: number; result: PointsComputed | null }
  | { kind: "pruned"; requestId: number; result: MapPoint[] }
  | { kind: "error"; requestId: number; message: string };

/** The slice of a dedicated worker's global scope this file uses. */
interface WorkerScope {
  onmessage: ((event: MessageEvent<Request>) => void) | null;
  postMessage(message: WorkerMessage): void;
}

// The project's lib is the DOM's, so the worker's own scope is typed here.
const scope = self as unknown as WorkerScope;
const engine = new Engine();
const pointsEngine = new PointsEngine();
const maps = new Map<string, Promise<AnalysisMap>>();
let spots: Promise<Spots> | null = null;
let drawn: Promise<ShownLand> | null = null;
// Requests run one at a time, in order, though loading a map is async.
let queue: Promise<void> = Promise.resolve();

/** Where the points' answers are read, built the first time it is needed. */
function loadPointsLand(): Promise<Spots> {
  spots ??= loadLandAtlas().then(pointsLand);
  return spots;
}

/** What a drawn map is checked against, built the first time it is needed. */
function loadShownLand(): Promise<ShownLand> {
  drawn ??= loadLandAtlas().then(shownLand);
  return drawn;
}

async function handlePoints(request: PointsRequest): Promise<void> {
  const { requestId } = request;
  const started = performance.now();
  try {
    const result = pointsEngine.compute(
      await loadPointsLand(),
      request,
      (progress) =>
        scope.postMessage({ kind: "progress", requestId, progress }),
    );
    scope.postMessage({
      kind: "points",
      requestId,
      result: result && { ...result, millis: performance.now() - started },
    });
  } catch (error) {
    scope.postMessage({
      kind: "error",
      requestId,
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

async function handlePrune(request: PruneRequest): Promise<void> {
  const { requestId } = request;
  try {
    const result = shownPoints(request.points, await loadShownLand());
    scope.postMessage({ kind: "pruned", requestId, result });
  } catch (error) {
    scope.postMessage({
      kind: "error",
      requestId,
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

async function handle(request: ComputeRequest): Promise<void> {
  const { requestId } = request;
  const started = performance.now();
  try {
    let map = maps.get(request.mapId);
    if (!map) {
      map = analysisMap(request.mapId, loadCountyPlaces);
      maps.set(request.mapId, map);
    }
    const result = engine.compute(await map, request, (progress) =>
      scope.postMessage({ kind: "progress", requestId, progress }),
    );
    scope.postMessage({
      kind: "result",
      requestId,
      result: result && { ...result, millis: performance.now() - started },
    });
  } catch (error) {
    scope.postMessage({
      kind: "error",
      requestId,
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

scope.onmessage = (event: MessageEvent<Request>) => {
  const request = event.data;
  queue = queue.then(() => {
    if (!("kind" in request)) {
      return handle(request);
    } else if (request.kind === "prune") {
      return handlePrune(request);
    } else {
      return handlePoints(request);
    }
  });
};
