import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.REVIEW_PORT || 8933);
if (!Number.isInteger(port) || port < 8700 || port > 9999) {
  throw new Error("Choose a local port from 8700 through 9999 for the review-mode test.");
}
const baseURL = `http://127.0.0.1:${port}`;
const api = process.env.REVIEW_API_URL || "http://127.0.0.1:8731";
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(api)) {
  throw new Error("REVIEW_API_URL must be a loopback API, such as http://127.0.0.1:8731.");
}

// Review mode against a running ontokit-api smoke server (U12). The fixture
// specs in playwright.compare.config.ts need no API; this one needs the stack
// that docs/handoffs/2026-12-04-review-mode-real-api-u12.md describes.
export default defineConfig({
  testDir: "./ui-tests",
  testMatch: [
    "review-mode-real-api.spec.ts",
    "review-mode-real-api-properties.spec.ts",
    "review-mode-real-api-graph-filters.spec.ts",
    "review-orphans-real-api.spec.ts",
  ],
  outputDir: "test-results/review-mode",
  globalSetup: "./ui-tests/real-api/global-setup.ts",
  forbidOnly: true,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 180_000,
  expect: { timeout: 20_000 },
  reporter: "list",
  webServer: {
    command: `node node_modules/next/dist/bin/next dev --webpack --hostname 127.0.0.1 --port ${port}`,
    url: `${baseURL}/api/auth/session`,
    reuseExistingServer: process.env.REVIEW_REUSE_SERVER === "1",
    timeout: 180_000,
    env: {
      // Optional mode lets the browser hold a session the test supplies; the smoke API picks the user.
      AUTH_MODE: "optional",
      NEXT_PUBLIC_API_URL: api,
      NEXT_TELEMETRY_DISABLED: "1",
      // Keep Next's agent guidance generator from changing repository files.
      CODEX_CI: "",
      CODEX_SANDBOX: "",
      CODEX_THREAD_ID: "",
    },
  },
  use: {
    ...devices["Desktop Chrome"],
    baseURL,
    viewport: { width: 1440, height: 900 },
    colorScheme: "light",
    locale: "en-US",
    reducedMotion: "reduce",
    trace: "off",
  },
});
