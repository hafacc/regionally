import { afterAll, beforeEach, expect, it } from "bun:test";
import { computePoints } from "../src/lib/analysis/client";
import type { Found, PointsRequest } from "../src/lib/analysis/points-engine";

/** What the worker is asked, and how it answers each try. */
let asked: PointsRequest[] = [];
let answer: (request: PointsRequest) => Found | "fail" | "never";
let stopped = 0;

/** A worker that answers from `answer`. */
class FakeWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: unknown = null;

  postMessage(request: PointsRequest): void {
    asked.push(request);
    const result = answer(request);
    const { requestId } = request;
    if (result === "never") return;
    queueMicrotask(() =>
      this.onmessage?.({
        data:
          result === "fail"
            ? { kind: "error", requestId, message: "no map" }
            : { kind: "points", requestId, result },
      }),
    );
  }

  terminate(): void {
    stopped++;
  }
}

const realWorker = globalThis.Worker;
globalThis.Worker = FakeWorker as unknown as typeof Worker;
afterAll(() => {
  globalThis.Worker = realWorker;
});

const found = (tries: number): Found => ({ points: [], loss: 1, tries });
let questions = 0;
/** A question nobody has asked, so nothing is known of it. */
const question = (tries: number) => ({
  answers: [{ id: `answer ${questions++}`, assignment: "" }],
  groupCount: 3,
  tries,
});

beforeEach(() => {
  asked = [];
  stopped = 0;
  answer = ({ tries = 1 }) => found(tries);
});

it("resolves once, after every try, each carrying on from the last", async () => {
  expect((await computePoints(question(3)))?.tries).toBe(3);
  expect(asked.map(({ tries, outOf }) => [tries, outOf])).toEqual([
    [1, 3],
    [2, 3],
    [3, 3],
  ]);
  expect(asked[2].found?.tries).toBe(2);
});

it("keeps the best found when a later try fails, and tries again when asked again", async () => {
  answer = ({ tries = 1 }) => (tries > 1 ? "fail" : found(1));
  const request = question(2);
  expect((await computePoints(request))?.tries).toBe(1);
  answer = ({ tries = 1 }) => found(tries);
  expect((await computePoints(request))?.tries).toBe(2);
  expect(asked.map(({ tries }) => tries)).toEqual([1, 2, 2]);
});

it("goes on to the next try when the first fails, and rejects when all do", async () => {
  answer = ({ tries = 1 }) => (tries === 1 ? "fail" : found(tries));
  expect((await computePoints(question(2)))?.tries).toBe(2);
  answer = () => "fail";
  await expect(computePoints(question(2))).rejects.toThrow("no map");
});

it("stops the worker when it is no longer wanted, keeping the tries made", async () => {
  answer = ({ tries = 1 }) => (tries === 1 ? found(1) : "never");
  const request = question(2);
  const stopper = new AbortController();
  const stoppedCall = computePoints(request, undefined, stopper.signal);
  while (asked.length < 2) await Promise.resolve();
  stopper.abort();
  await expect(stoppedCall).rejects.toThrow();
  expect(stopped).toBe(1);
  answer = ({ tries = 1 }) => found(tries);
  expect((await computePoints(request))?.tries).toBe(2);
  expect(asked.map(({ tries }) => tries)).toEqual([1, 2, 2]);
});
