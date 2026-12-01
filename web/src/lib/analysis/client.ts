import type { ComputedResult, ComputeRequest, WorkerMessage } from "./worker";

let worker: Worker | null = null;
let nextRequestId = 1;
const pending = new Map<
  number,
  {
    resolve: (result: ComputedResult | null) => void;
    reject: (error: Error) => void;
    onProgress: (stage: string) => void;
  }
>();

function analysisWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL("./worker.ts", import.meta.url), {
      type: "module",
    });
    worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
      const message = event.data;
      const waiting = pending.get(message.requestId);
      if (!waiting) return;
      if (message.kind === "progress") {
        waiting.onProgress(message.stage);
      } else {
        pending.delete(message.requestId);
        if (message.kind === "result") {
          waiting.resolve(message.result);
        } else {
          waiting.reject(new Error(message.message));
        }
      }
    };
    worker.onerror = (event) => {
      const error = new Error(event.message || "the analysis worker failed");
      for (const waiting of pending.values()) waiting.reject(error);
      pending.clear();
      worker?.terminate();
      worker = null;
    };
  }
  return worker;
}

/**
 * Work out one method's result for one map, weighting and k in the analysis
 * Web Worker, which keeps each map's summary, positions and results between
 * calls. Calls run one at a time, in order. Resolves null when the map has no
 * answers.
 */
export function compute(
  request: Omit<ComputeRequest, "requestId">,
  onProgress: (stage: string) => void = () => {},
): Promise<ComputedResult | null> {
  const requestId = nextRequestId++;
  return new Promise((resolve, reject) => {
    pending.set(requestId, { resolve, reject, onProgress });
    analysisWorker().postMessage({ ...request, requestId });
  });
}
