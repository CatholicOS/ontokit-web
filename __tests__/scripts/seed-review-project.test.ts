import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

const script = path.resolve(__dirname, "../../ui-tests/real-api/seed_review_project.py");

/** Run the seed with one DATABASE_URL. The guard runs before the API modules load, so no connection opens. */
function seed(databaseUrl?: string) {
  const env: Record<string, string | undefined> = { PATH: process.env.PATH };
  if (databaseUrl !== undefined) env.DATABASE_URL = databaseUrl;
  const run = spawnSync("python3", ["-I", script], { env: env as NodeJS.ProcessEnv, encoding: "utf8", timeout: 20_000 });
  return { status: run.status, stderr: run.stderr };
}

describe("seed_review_project.py database guard", () => {
  it.each([
    ["a remote host", "postgresql+asyncpg://user:pw@db.example.com:5432/ontokit"],
    ["a private network address", "postgresql+asyncpg://user:pw@10.0.0.5/ontokit"],
    ["a lookalike name", "postgresql+asyncpg://user:pw@localhost.example.com/ontokit"],
    ["no host", "postgresql+asyncpg:///ontokit"],
  ])("refuses %s", (_label, url) => {
    const run = seed(url);
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("Refusing to seed");
  });

  it("refuses when DATABASE_URL is unset", () => {
    const run = seed();
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("DATABASE_URL is not set");
  });

  it.each([
    "postgresql+asyncpg://user:pw@localhost:5432/ontokit",
    "postgresql+asyncpg://user:pw@127.0.0.1/ontokit",
    "postgresql+asyncpg://user:pw@[::1]:5432/ontokit",
    "postgresql+asyncpg:///ontokit?host=/var/run/postgresql",
  ])("lets a loopback or socket URL through the guard: %s", (url) => {
    // Past the guard the script needs the API's modules, which this checkout lacks.
    expect(seed(url).stderr).not.toContain("Refusing to seed");
  });
});
