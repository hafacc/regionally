/**
 * Print a Google id that is dealt the number of colors given as the
 * argument. Run by bun, since Playwright's loader can't import the atlas JSON.
 */
import { colorCountFor } from "../src/lib/backend.ts";

const count = Number(process.argv[2]);
for (let attempt = 0; ; attempt++) {
  const googleId = `tester-${attempt}`;
  if ((await colorCountFor(googleId)) === count) {
    console.log(googleId);
    break;
  }
}
