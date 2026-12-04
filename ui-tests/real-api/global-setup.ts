import { execFileSync } from "node:child_process";
import { join } from "node:path";

/**
 * Each run reviews a fresh project, because the spec writes decisions and a
 * pull request. Pass REVIEW_PROJECT_ID to reuse one you seeded, or
 * REVIEW_API_DIR (an ontokit-api checkout, with DATABASE_URL and
 * GIT_REPOS_BASE_PATH in the environment) to have this seed one.
 */
export default function globalSetup() {
  if (process.env.REVIEW_PROJECT_ID) return;
  const apiDir = process.env.REVIEW_API_DIR;
  if (!apiDir) throw new Error("Set REVIEW_PROJECT_ID, or REVIEW_API_DIR to seed a project for this run.");
  const output = execFileSync("uv", ["run", "python", join(__dirname, "seed_review_project.py")], {
    cwd: apiDir, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"],
  });
  const id = output.trim().split("\n").at(-1) ?? "";
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error("The seed did not print a project ID.");
  process.env.REVIEW_PROJECT_ID = id;
}
