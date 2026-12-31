/**
 * Bundle the functions into `lib/`: `index.js`, the deployed functions;
 * `worker.js`, the worker thread that works out one map and number of
 * regions; and `local.js` and `measure.js`, the local runs. The analysis
 * code comes from `web/src/lib`, bundled in; the Firebase SDKs stay
 * outside, installed from this package's dependencies.
 */

import { rm } from "node:fs/promises";

await rm(new URL("../lib", import.meta.url), { recursive: true, force: true });
const result = await Bun.build({
  entrypoints: ["index", "worker", "local", "measure"].map(
    (name) => new URL(`../src/${name}.ts`, import.meta.url).pathname,
  ),
  outdir: new URL("../lib", import.meta.url).pathname,
  target: "node",
  format: "esm",
  external: [
    "firebase-admin",
    "firebase-admin/*",
    "firebase-functions",
    "firebase-functions/*",
  ],
});
if (!result.success) {
  for (const message of result.logs) console.error(message);
  process.exit(1);
}
for (const output of result.outputs) {
  console.log(`${output.path} ${(output.size / 1024).toFixed(0)} KB`);
}
