import { mapById } from "../maps";
import { type ComputedResult, type ComputeRequest, Engine } from "./engine";
import type { Progress } from "./progress";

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

scope.onmessage = (event: MessageEvent<ComputeRequest>) => {
  const request = event.data;
  const { requestId } = request;
  const started = performance.now();
  try {
    const map = mapById(request.mapId);
    if (!map) throw new Error(`no map ${request.mapId}`);
    const result = engine.compute(map, request, (progress) =>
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
};
