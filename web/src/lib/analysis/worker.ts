import {
  type AnalysisMap,
  analysisMap,
  type ComputedResult,
  type ComputeRequest,
  Engine,
} from "./engine";
import type { Progress } from "./progress";
import { loadCountyPlaces } from "./rasterize";

/** What the worker sends back. */
export type WorkerMessage =
  | { kind: "progress"; requestId: number; progress: Progress }
  | { kind: "result"; requestId: number; result: ComputedResult | null }
  | { kind: "error"; requestId: number; message: string };

/** The slice of a dedicated worker's global scope this file uses. */
interface WorkerScope {
  onmessage: ((event: MessageEvent<ComputeRequest>) => void) | null;
  postMessage(message: WorkerMessage): void;
}

// The project's lib is the DOM's, so the worker's own scope is typed here.
const scope = self as unknown as WorkerScope;
const engine = new Engine();
const maps = new Map<string, Promise<AnalysisMap>>();
// Requests run one at a time, in order, though loading a map is async.
let queue: Promise<void> = Promise.resolve();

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

scope.onmessage = (event: MessageEvent<ComputeRequest>) => {
  queue = queue.then(() => handle(event.data));
};
