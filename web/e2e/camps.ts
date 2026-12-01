/**
 * Print two-camp answers on the states map as JSON, as the local backend
 * stores them, for the end-to-end checks to seed. Run by bun, since
 * Playwright's loader can't import the atlas JSON.
 */
import { seededRandom } from "../src/lib/analysis/random.ts";
import type { StoredAnswer } from "../src/lib/backend.ts";
import { encodeAssignment, STATES_MAP } from "../src/lib/maps.ts";
import { twoCamps } from "../tests/two-camps.ts";

const answers: StoredAnswer[] = twoCamps(
  STATES_MAP,
  18,
  12,
  seededRandom(1),
).map((colors, index) => ({
  id: String(index + 1),
  colorCount: Math.max(...colors) + 1,
  assignment: encodeAssignment(colors),
  day: Date.UTC(2026, 10, 1 + (index % 20)),
}));

console.log(JSON.stringify(answers));
