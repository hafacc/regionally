/**
 * Work out and store every map's consensus once, as the daily function does,
 * against the Firestore emulator: `127.0.0.1:8080` and the `demo-regionally`
 * project unless `FIRESTORE_EMULATOR_HOST` and `GCLOUD_PROJECT` say
 * otherwise. `--force` works out maps whose answers haven't changed too.
 * Run from `functions/` with `bun consensus`, while `bun dev:emulated` runs
 * in `web/`.
 */

import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { refreshConsensus } from "./refresh.ts";

// Never the real project: the Admin SDK talks to the emulator whenever this is set.
process.env.FIRESTORE_EMULATOR_HOST ??= "127.0.0.1:8080";
initializeApp({ projectId: process.env.GCLOUD_PROJECT ?? "demo-regionally" });
const reports = await refreshConsensus(getFirestore(), {
  force: process.argv.includes("--force"),
  log: console.log,
});
for (const report of reports) {
  console.log(
    `${report.variantId}: ${report.status}, ${report.answerCount} answers, ${report.seconds.toFixed(1)} s${report.error ? ` (${report.error})` : ""}`,
  );
}
process.exit(reports.some(({ status }) => status === "failed") ? 1 : 0);
