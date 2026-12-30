import type { ComputedResult, ComputeRequest } from "./engine";
import type { Progress, Report } from "./progress";
import type { WorkerMessage } from "./worker";

/** A request on its way, and who is told how far along it is. */
interface Running {
  result: Promise<unknown>;
  listeners: Report[];
  latest: Progress | null;
}

/** One analysis Web Worker and what the page is waiting for from it. */
class AnalysisWorker {
  #worker: Worker | null = null;
  #nextRequestId = 1;
  #pending = new Map<
    number,
    {
      resolve: (result: never) => void;
      reject: (error: Error) => void;
      onProgress: Report;
    }
  >();
  #running = new Map<string, Running>();

  /**
   * Send a request, starting the worker first if it isn't running. While one
   * with the same `key` is on its way, share its result instead.
   */
  send<Result>(
    key: string,
    request: object,
    onProgress?: Report,
  ): Promise<Result> {
    const kept = this.#running.get(key);
    if (kept) {
      this.listen(key, onProgress);
      return kept.result as Promise<Result>;
    }
    const requestId = this.#nextRequestId++;
    const running: Running = {
      result: new Promise<Result>((resolve, reject) => {
        this.#pending.set(requestId, {
          resolve,
          reject,
          onProgress: (progress) => {
            running.latest = progress;
            for (const listener of running.listeners) listener(progress);
          },
        });
        this.#start().postMessage({ ...request, requestId });
      }).finally(() => {
        if (this.#running.get(key) === running) this.#running.delete(key);
      }),
      listeners: onProgress ? [onProgress] : [],
      latest: null,
    };
    this.#running.set(key, running);
    return running.result as Promise<Result>;
  }

  /** Be told how far along the request with this key is, if it is on its way. */
  listen(key: string, onProgress?: Report): void {
    const running = this.#running.get(key);
    if (!running || !onProgress) return;
    running.listeners.push(onProgress);
    if (running.latest) onProgress(running.latest);
  }

  /** Stop the worker, with all it has kept, and turn down what it was asked. */
  stop(error: Error): void {
    for (const waiting of this.#pending.values()) waiting.reject(error);
    this.#pending.clear();
    this.#running.clear();
    this.#worker?.terminate();
    this.#worker = null;
  }

  #start(): Worker {
    if (this.#worker) return this.#worker;
    const worker = new Worker(new URL("./worker.ts", import.meta.url), {
      type: "module",
    });
    worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
      const message = event.data;
      const waiting = this.#pending.get(message.requestId);
      if (!waiting) return;
      if (message.kind === "progress") {
        waiting.onProgress(message.progress);
      } else {
        this.#pending.delete(message.requestId);
        if (message.kind === "error") {
          waiting.reject(new Error(message.message));
        } else {
          waiting.resolve(message.result as never);
        }
      }
    };
    worker.onerror = (event) =>
      this.stop(new Error(event.message || "the analysis worker failed"));
    this.#worker = worker;
    return worker;
  }
}

const waysWorker = new AnalysisWorker();

/**
 * Work out one method's result for one map, weighting and k in the analysis
 * Web Worker, which keeps each map's summary, positions and results between
 * calls. Calls run one at a time, in order. Resolves null when the map has no
 * answers.
 */
export function compute(
  request: Omit<ComputeRequest, "requestId">,
  onProgress?: Report,
): Promise<ComputedResult | null> {
  const { answers, ...choices } = request;
  const key = JSON.stringify([
    Object.entries({ groupTies: false, ...choices }).sort(),
    answers.map(({ id }) => id),
  ]);
  return waysWorker.send(key, request, onProgress);
}
