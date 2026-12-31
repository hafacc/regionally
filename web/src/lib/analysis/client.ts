import type { MapPoint } from "../points";
import type { ComputedResult, ComputeRequest } from "./engine";
import type { PointsComputed, PointsRequest } from "./points-engine";
import type { Progress, Report } from "./progress";
import type { PruneRequest, WorkerMessage } from "./worker";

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
// The points' searches take minutes, so they don't hold up the other maps'.
const pointsWorker = new AnalysisWorker();
// Drawing what is already found waits for neither.
const pruneWorker = new AnalysisWorker();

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

/** What the page asks for the points. */
type PointsQuestion = Omit<
  PointsRequest,
  "requestId" | "kind" | "found" | "outOf"
>;

// The points result with the most tries for each question, since stopping the
// worker forgets them.
const pointsFound = new Map<string, PointsComputed>();

/**
 * Work out the points' consensus with one number of colors in a Web Worker
 * of its own, which keeps the answers folded together between calls, and
 * with `mine`, match it to the viewer's map. Resolves once with the best of
 * `tries`, or of those that finished if a later one fails; with more tries
 * than before it carries on from what fewer found. `signal` stops the worker,
 * whatever it is on, so only one call may be under way at a time; the call
 * then rejects. Resolves null when there are no answers.
 */
export async function computePoints(
  request: PointsQuestion,
  onProgress: Report = () => {},
  signal?: AbortSignal,
): Promise<PointsComputed | null> {
  const { answers, lossKind, groupCount, mine, tries = 1 } = request;
  const question = JSON.stringify([
    lossKind,
    groupCount,
    mine,
    answers.map(({ id }) => id),
  ]);
  let known = pointsFound.get(question);
  const stop = () =>
    pointsWorker.stop(new Error("another points map was asked for"));
  signal?.addEventListener("abort", stop);
  try {
    // One try to a request, so those finished are kept when it is stopped.
    for (let made = known?.tries ?? 0; made < tries; made++) {
      signal?.throwIfAborted();
      try {
        const computed = await pointsWorker.send<PointsComputed | null>(
          `${made + 1} of ${tries} ${question}`,
          {
            ...request,
            tries: made + 1,
            outOf: tries,
            found: known && {
              points: known.points,
              loss: known.loss,
              tries: known.tries,
            },
            kind: "points",
          },
          onProgress,
        );
        if (!computed) return null;
        known = computed;
        pointsFound.set(question, computed);
      } catch (error) {
        if (signal?.aborted) throw error;
        console.warn("points", error);
        if (known) break;
        if (made + 1 === tries) throw error;
      }
    }
    return known ?? null;
  } finally {
    signal?.removeEventListener("abort", stop);
  }
}

// Each map's points that show, by its points, so none is worked out twice.
const shown = new Map<string, Promise<MapPoint[]>>();

/**
 * A results map's points without those that don't show (`shownPoints`), for
 * drawing it only: whatever is worked out from a map, or stored, keeps them all.
 */
export function pointsShown(points: readonly MapPoint[]): Promise<MapPoint[]> {
  const key = JSON.stringify(points.map(({ x, y, color }) => [x, y, color]));
  let kept = shown.get(key);
  if (!kept) {
    const request: Omit<PruneRequest, "requestId"> = { kind: "prune", points };
    kept = pruneWorker.send<MapPoint[]>(`prune ${key}`, request);
    shown.set(key, kept);
    kept.catch(() => shown.delete(key));
  }
  return kept;
}
