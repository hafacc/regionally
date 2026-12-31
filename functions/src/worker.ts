import { parentPort, workerData } from "node:worker_threads";
import { type ComputedConsensus, computeConsensus } from "./compute.ts";
import type { ConsensusTask } from "./refresh.ts";

/** What a worker thread sends back: its result, or why it failed. */
export type WorkerReply =
  | { ok: true; result: ComputedConsensus | null }
  | { ok: false; message: string };

const task = workerData as ConsensusTask;
let reply: WorkerReply;
try {
  reply = {
    ok: true,
    result: await computeConsensus(
      task.variantId,
      task.groupCount,
      task.answers,
    ),
  };
} catch (error) {
  reply = {
    ok: false,
    message:
      error instanceof Error ? (error.stack ?? error.message) : String(error),
  };
}
parentPort?.postMessage(reply);
