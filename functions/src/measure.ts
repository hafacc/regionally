/**
 * Time the daily run on synthetic answers, map by map, as the function runs
 * it: each number of regions on its own worker thread, at most `threads` at
 * once. Prints each map's wall-clock time and the CPU time of every thread,
 * each number of regions' time (CPU time too with one thread, when only
 * that task runs), and the process's peak resident memory, worker threads
 * included. Run from `functions/` with `bun measure [answers] [threads]
 * [maps]`, e.g. `bun measure 1000 1 points`: 1,000 answers, one thread per
 * CPU and every map by default.
 */

import { availableParallelism } from "node:os";
import { syntheticAnswers } from "../../web/scripts/synthetic.ts";
import { STORED_GROUP_COUNTS } from "../../web/src/lib/consensus.ts";
import type { VariantId } from "../../web/src/lib/variants.ts";
import { inPool, runTask } from "./refresh.ts";

const [answerArgument, threadArgument, mapArgument] = process.argv.slice(2);
const answerCount = Number(answerArgument ?? 1000);
const threads = Number(threadArgument ?? availableParallelism());
const megabytes = (bytes: number) => `${(bytes / 2 ** 20).toFixed(0)} MB`;

const variantIds = (mapArgument?.split(",") ?? [
  "states",
  "counties",
  "points",
]) as VariantId[];

for (const variantId of variantIds) {
  const answers = syntheticAnswers(variantId, answerCount);
  const idle = process.memoryUsage().rss;
  let peak = idle;
  const sampler = setInterval(() => {
    peak = Math.max(peak, process.memoryUsage().rss);
  }, 100);
  const started = performance.now();
  const cpuBefore = process.cpuUsage();
  const times: string[] = [];
  await inPool(
    STORED_GROUP_COUNTS.toReversed(),
    threads,
    async (groupCount) => {
      const taskCpu = process.cpuUsage();
      const result = await runTask({ variantId, groupCount, answers });
      const used = process.cpuUsage(taskCpu);
      times.push(
        `${groupCount}: ${((result?.millis ?? 0) / 1000).toFixed(1)} s${threads === 1 ? ` (CPU ${((used.user + used.system) / 1e6).toFixed(1)} s)` : ""}`,
      );
    },
  );
  clearInterval(sampler);
  const cpu = process.cpuUsage(cpuBefore);
  console.log(
    `${variantId}, ${answerCount} answers, ${threads} threads: ${((performance.now() - started) / 1000).toFixed(1)} s, CPU ${((cpu.user + cpu.system) / 1e6).toFixed(0)} s | ${times.join(", ")} | peak ${megabytes(peak)} (idle ${megabytes(idle)})`,
  );
}
process.exit(0);
