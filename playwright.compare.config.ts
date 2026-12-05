import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.COMPARE_PORT || 8921);
if (!Number.isInteger(port) || port < 8700 || port > 9999) {
  throw new Error("Choose a local port from 8700 through 9999 for the Compare test.");
}
const baseURL = `http://127.0.0.1:${port}`;

// The compare demo projects run on the in-memory fixture backend, so this suite
// needs no API, credentials, or network beyond the local dev server.
export default defineConfig({
  testDir: "./ui-tests",
  testMatch: ["compare-review.spec.ts", "review-mode.spec.ts", "review-orphans.spec.ts"],
  outputDir: "test-results/compare",
  forbidOnly: true,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: "list",
  webServer: {
    command: `node node_modules/next/dist/bin/next dev --webpack --hostname 127.0.0.1 --port ${port}`,
    url: `${baseURL}/projects/compare-demo/compare`,
    reuseExistingServer: false,
    timeout: 180_000,
    env: {
      AUTH_MODE: "disabled",
      NEXT_PUBLIC_API_URL: baseURL,
      NEXT_TELEMETRY_DISABLED: "1",
      // Keep Next's agent guidance generator from changing repository files.
      CODEX_CI: "",
      CODEX_SANDBOX: "",
      CODEX_THREAD_ID: "",
    },
  },
  use: {
    baseURL,
    colorScheme: "light",
    locale: "en-US",
    timezoneId: "America/Los_Angeles",
    reducedMotion: "reduce",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
    { name: "phone", use: { ...devices["Pixel 7"] } },
  ],
});
