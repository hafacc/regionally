import { readFileSync } from "node:fs";

/** The project `.firebaserc` names as the default, if it names one. */
export function defaultProject(): string | undefined {
  try {
    const rc = JSON.parse(
      readFileSync(new URL("../../.firebaserc", import.meta.url), "utf8"),
    );
    return rc.projects?.default;
  } catch {
    return undefined;
  }
}
