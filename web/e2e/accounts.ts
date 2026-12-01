import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** Where the local backend's pretend account takes its Google id from, as `local-backend.ts`. */
export const GOOGLE_ID_KEY = "regionally:local:google-id";

/** A Google id that is dealt `count` colors. */
export function googleIdDealt(count: number): string {
  return execFileSync("bun", [
    fileURLToPath(new URL("dealt-id.ts", import.meta.url)),
    String(count),
  ])
    .toString()
    .trim();
}
