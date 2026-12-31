import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { Worker } from "node:worker_threads";
import { type Firestore, Timestamp } from "firebase-admin/firestore";
import type { WorkerAnswer } from "../../web/src/lib/analysis/engine.ts";
import { answersInRecords } from "../../web/src/lib/backend.ts";
import {
  consensusPath,
  type MapReport,
  STORED_GROUP_COUNTS,
} from "../../web/src/lib/consensus.ts";
import type { VariantId } from "../../web/src/lib/variants.ts";
import type { ComputedConsensus } from "./compute.ts";
import type { WorkerReply } from "./worker.ts";

/** One map and number of regions for a worker thread to work out. */
export interface ConsensusTask {
  /** Which map. */
  variantId: VariantId;
  /** Number of regions, k. */
  groupCount: number;
  /** Every answer to the map. */
  answers: WorkerAnswer[];
}

/** What `refreshConsensus` may be told. */
export interface RefreshOptions {
  /** Work out every map again, even those whose answers haven't changed. */
  force?: boolean;
  /** The maps to look at; all by default. */
  variantIds?: readonly VariantId[];
  /** Most worker threads at once; one per CPU by default. */
  threads?: number;
  /** Where progress goes; nowhere by default. */
  log?: (line: string) => void;
}

/** Every map, the slowest first so it starts first. */
const VARIANT_IDS: readonly VariantId[] = ["points", "counties", "states"];

/** The worker thread's file: the bundle's `worker.js`, or `worker.ts` when run from source. */
function workerFile(): URL {
  return new URL(
    import.meta.url.endsWith(".ts") ? "./worker.ts" : "./worker.js",
    import.meta.url,
  );
}

let version: string | null = null;

/**
 * The analysis code's version: the first 12 hex digits of SHA-256 of the
 * worker thread's file, which in the bundle holds all the analysis code.
 */
export function codeVersion(): string {
  version ??= createHash("sha256")
    .update(readFileSync(workerFile()))
    .digest("hex")
    .slice(0, 12);
  return version;
}

/**
 * Every answer to a map, read as the results page reads them: the states'
 * from `meta/answers`, the others' from each of their shards in order.
 */
export async function readAnswers(
  db: Firestore,
  variantId: VariantId,
): Promise<WorkerAnswer[]> {
  let records: unknown[];
  if (variantId === "states") {
    records = (await db.doc("meta/answers").get()).data()?.records ?? [];
  } else {
    const shards = await db.collection(`variants/${variantId}/shards`).get();
    records = shards.docs
      .sort((first, second) => Number(first.id) - Number(second.id))
      .flatMap((shard) => shard.data().records ?? []);
  }
  return answersInRecords(variantId, records).map(({ id, assignment }) => ({
    id,
    assignment,
  }));
}

/**
 * Whether every number of regions is stored from `answerCount` answers by
 * this code version, so there is nothing new to work out.
 */
async function upToDate(
  db: Firestore,
  variantId: VariantId,
  answerCount: number,
): Promise<boolean> {
  const stored = await db.getAll(
    ...STORED_GROUP_COUNTS.map((groupCount) =>
      db.doc(consensusPath(variantId, groupCount)),
    ),
  );
  return stored.every((snapshot) => {
    const data = snapshot.data();
    return data?.answerCount === answerCount && data?.version === codeVersion();
  });
}

/** Run one task on its own worker thread. */
export function runTask(
  task: ConsensusTask,
): Promise<ComputedConsensus | null> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerFile(), { workerData: task });
    let replied = false;
    worker.once("message", (reply: WorkerReply) => {
      replied = true;
      if (reply.ok) {
        resolve(reply.result);
      } else {
        reject(new Error(reply.message));
      }
    });
    worker.once("error", reject);
    worker.once("exit", (code) => {
      if (!replied) reject(new Error(`worker thread exited with ${code}`));
    });
  });
}

/** Run `work` on each of `items`, at most `limit` at a time, in order. */
export async function inPool<Item>(
  items: readonly Item[],
  limit: number,
  work: (item: Item) => Promise<void>,
): Promise<void> {
  let next = 0;
  const lanes = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      while (next < items.length) {
        const item = items[next++];
        await work(item);
      }
    },
  );
  await Promise.all(lanes);
}

/**
 * Work out and store every map's consensus for 2 to 7 regions with the
 * default options, as `computeConsensus` does, in
 * `variants/{map}/consensus/{k}`.
 *
 * A map whose stored results already come from its current number of
 * answers and this code version is skipped unless `force` is set. Each map
 * and number of regions runs on its own worker thread, one per CPU at once,
 * the points first since they take longest; a map's results are written
 * together, in one batch, once all of its numbers of regions are done, each
 * stamped with the time, the code version and how long it took.
 *
 * ```ts
 * const reports = await refreshConsensus(getFirestore(), { force: true });
 * ```
 */
export async function refreshConsensus(
  db: Firestore,
  options: RefreshOptions = {},
): Promise<MapReport[]> {
  const log = options.log ?? (() => {});
  const threads = options.threads ?? availableParallelism();
  const reports: MapReport[] = [];
  const pending: {
    variantId: VariantId;
    answers: WorkerAnswer[];
    results: Map<number, ComputedConsensus | null>;
    started: number;
    finished: number;
    error?: string;
  }[] = [];
  for (const variantId of options.variantIds ?? VARIANT_IDS) {
    const report = { variantId, answerCount: 0, seconds: 0 };
    try {
      const answers = await readAnswers(db, variantId);
      report.answerCount = answers.length;
      if (answers.length === 0) {
        reports.push({ ...report, status: "no answers" });
      } else if (
        !options.force &&
        (await upToDate(db, variantId, answers.length))
      ) {
        reports.push({ ...report, status: "unchanged" });
      } else {
        pending.push({
          variantId,
          answers,
          results: new Map(),
          started: 0,
          finished: 0,
        });
      }
    } catch (caught) {
      const error = caught instanceof Error ? caught.message : String(caught);
      reports.push({ ...report, status: "failed", error });
      log(`${variantId} couldn't be read: ${error}`);
    }
  }
  const tasks = pending.flatMap((page) =>
    // The most regions first: they take longest.
    STORED_GROUP_COUNTS.toReversed().map((groupCount) => ({
      page,
      groupCount,
    })),
  );
  log(
    `working out ${pending.map(({ variantId }) => variantId).join(", ") || "nothing"} on ${Math.min(threads, tasks.length)} threads`,
  );
  await inPool(tasks, threads, async ({ page, groupCount }) => {
    if (page.error) return;
    page.started ||= performance.now();
    try {
      const result = await runTask({
        variantId: page.variantId,
        groupCount,
        answers: page.answers,
      });
      page.results.set(groupCount, result);
      log(
        `${page.variantId} ${groupCount}: ${((result?.millis ?? 0) / 1000).toFixed(1)} s`,
      );
      if (page.results.size === STORED_GROUP_COUNTS.length) {
        const computedAt = Timestamp.now();
        const batch = db.batch();
        for (const [count, computed] of page.results) {
          if (computed)
            batch.set(db.doc(consensusPath(page.variantId, count)), {
              ...computed,
              computedAt,
              version: codeVersion(),
            });
        }
        await batch.commit();
        page.finished = performance.now();
      }
    } catch (error) {
      page.error = error instanceof Error ? error.message : String(error);
      log(`${page.variantId} ${groupCount} failed: ${page.error}`);
    }
  });
  for (const page of pending) {
    const report = {
      variantId: page.variantId,
      answerCount: page.answers.length,
      seconds: ((page.finished || performance.now()) - page.started) / 1000,
    };
    reports.push(
      page.error
        ? { ...report, status: "failed", error: page.error }
        : { ...report, status: "computed" },
    );
  }
  return reports;
}

/** Fail a run that nobody is watching if any map in it failed. */
export function requireSuccess(reports: readonly MapReport[]): void {
  const failed = reports.filter(({ status }) => status === "failed");
  if (failed.length > 0) {
    throw new Error(
      `consensus failed for ${failed.map(({ variantId }) => variantId).join(", ")}`,
    );
  }
}
