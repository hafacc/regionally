import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";

/** Where the static build is served for the check. */
export const APP_ORIGIN = "http://localhost:4317";

// Runs against the static build, worker and all, built to keep everything
// in the browser (no Firebase). The system Chrome, so nothing is downloaded.
export default defineConfig({
  testDir: ".",
  workers: 1,
  timeout: 300_000,
  expect: { timeout: 60_000 },
  reporter: "list",
  outputDir: "../node_modules/.cache/regionally-e2e",
  use: {
    channel: "chrome",
    baseURL: APP_ORIGIN,
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "desktop",
      testMatch: [
        "regionally.e2e.ts",
        "counties.e2e.ts",
        "points.e2e.ts",
        "admin.e2e.ts",
        "stored.e2e.ts",
        "maps.e2e.ts",
        "once.e2e.ts",
      ],
      use: { viewport: { width: 1280, height: 900 } },
    },
    {
      name: "phone",
      testMatch: [
        "phone.e2e.ts",
        "counties-phone.e2e.ts",
        "points-phone.e2e.ts",
        "fit-phone.e2e.ts",
      ],
      use: { ...devices["Pixel 7"], channel: "chrome" },
    },
  ],
  webServer: {
    command:
      "VITE_BACKEND=local bun run export && bunx vite preview --port 4317 --strictPort",
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    url: APP_ORIGIN,
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
