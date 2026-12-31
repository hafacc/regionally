import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { logger } from "firebase-functions";
import { setGlobalOptions } from "firebase-functions/v2";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { onSchedule } from "firebase-functions/v2/scheduler";
import type { MapReport } from "../../web/src/lib/consensus.ts";
import { refreshConsensus, requireSuccess } from "./refresh.ts";

initializeApp();
// Next to the database, which is in nam5.
setGlobalOptions({ region: "us-central1" });

/**
 * What a full run needs: a worker thread per CPU, each working out one map
 * and number of regions at a time, and one run at a time on one instance.
 * The thread count is passed on, since a container may report the host's
 * CPUs rather than its own.
 */
const RUN_OPTIONS = {
  cpu: 8,
  memory: "4GiB",
  concurrency: 1,
  maxInstances: 1,
} as const;

/** Run `refreshConsensus` on the project's database, logging what each map did. */
async function runAndLog(force: boolean): Promise<MapReport[]> {
  const reports = await refreshConsensus(getFirestore(), {
    force,
    threads: RUN_OPTIONS.cpu,
    log: (line) => logger.info(line),
  });
  for (const report of reports) {
    if (report.status === "failed") {
      logger.error("consensus", report);
    } else {
      logger.info("consensus", report);
    }
  }
  return reports;
}

/**
 * Once a day, work out and store every map's consensus for 2 to 7 regions
 * with the default options (see `refreshConsensus`), skipping maps whose
 * answers haven't changed since the last run. Fails if any map did.
 */
export const dailyConsensus = onSchedule(
  {
    ...RUN_OPTIONS,
    schedule: "every day 04:00",
    timeZone: "America/New_York",
    timeoutSeconds: 1800,
  },
  async () => {
    requireSuccess(await runAndLog(false));
  },
);

/**
 * The daily run, by hand, for admins only: `{ force: true }` works out maps
 * whose answers haven't changed too. Answers with each map's report, failed
 * ones too.
 */
export const refreshConsensusNow = onCall(
  { ...RUN_OPTIONS, timeoutSeconds: 3600 },
  async (request) => {
    if (request.auth?.token.admin !== true) {
      throw new HttpsError(
        "permission-denied",
        "Only admins may work out the results by hand.",
      );
    }
    const data: unknown = request.data;
    const force =
      typeof data === "object" &&
      data !== null &&
      "force" in data &&
      data.force === true;
    return { reports: await runAndLog(force) };
  },
);
