import { execFileSync } from "node:child_process";
import { join } from "node:path";

/**
 * Each run reviews fresh projects, because the specs write decisions and pull
 * requests. Pass REVIEW_PROJECT_ID (classes) and REVIEW_PROPERTIES_PROJECT_ID
 * (properties and individuals) to reuse projects you seeded, or REVIEW_API_DIR
 * (an ontokit-api checkout, with DATABASE_URL and GIT_REPOS_BASE_PATH in the
 * environment) to have this seed whichever is missing.
 */
const SEEDS = {
  REVIEW_PROJECT_ID: "seed_review_project.py",
  REVIEW_PROPERTIES_PROJECT_ID: "seed_review_properties_project.py",
};

export default function globalSetup() {
  for (const [variable, script] of Object.entries(SEEDS)) {
    if (process.env[variable]) continue;
    const apiDir = process.env.REVIEW_API_DIR;
    if (!apiDir) throw new Error(`Set ${variable}, or REVIEW_API_DIR to seed a project for this run.`);
    const output = execFileSync("uv", ["run", "python", join(__dirname, script)], {
      cwd: apiDir, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"],
    });
    const id = output.trim().split("\n").at(-1) ?? "";
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error(`${script} did not print a project ID.`);
    process.env[variable] = id;
  }
}
