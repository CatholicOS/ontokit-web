import { homedir } from "node:os";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// A public project read by someone who is not a member: the API returns null
// for every person field and an empty list for every list of people.
const SHOTS = process.env.PRIVACY_SHOTS || join(homedir(), "ontokit-review-shots-1204", "reader-privacy");
const PROJECT = "project-1";
const base = `/api/v1/projects/${PROJECT}`;
const FORBIDDEN = /\b(undefined|null|Unknown|NaN)\b/;

const pr = {
  id: "pr-1", project_id: PROJECT, pr_number: 7, title: "Clarify lease terms", description: "Tightens the definition of Lease.",
  source_branch: "feature/lease", target_branch: "main", status: "open",
  author_id: null, author: null, github_sync_status: "not_configured",
  merged_by: null, merged_by_user: null, commits_ahead: 2, created_at: "2026-12-01T10:00:00Z",
};
const reply = (id: string, body: string, replies: unknown[] = []) => ({
  id, pull_request_id: "pr-1", author_id: null, author: null, body, created_at: "2026-12-02T09:00:00Z", replies,
});
const commit = (hash: string, message: string) => ({
  hash, short_hash: hash.slice(0, 7), message, author_name: null, author_email: null,
  timestamp: "2026-12-01T10:00:00Z", parent_hashes: [],
});
const branch = {
  name: "main", is_current: true, is_default: true, commit_hash: "aaaaaaa1111", commit_message: "Initial import",
  commit_date: "2026-12-01T10:00:00Z", commits_ahead: 0, commits_behind: 0, remote_commits_ahead: null,
  remote_commits_behind: null, created_by_id: null, created_by_name: null, can_delete: false, has_open_pr: false,
  has_delete_permission: false,
};

async function mockApi(page: Page, baseURL: string, requests: string[]) {
  await page.route("**/*", async (route) => {
    if (new URL(route.request().url()).origin === baseURL) await route.continue();
    else await route.abort("blockedbyclient");
  });
  await page.route("**/api/v1/**", async (route) => {
    const { pathname, search } = new URL(route.request().url());
    requests.push(pathname + search);
    if (route.request().method() !== "GET") return route.abort("blockedbyclient");
    const json = (body: unknown) => route.fulfill({ json: body });
    if (pathname === base) {
      return json({ id: PROJECT, name: "Example ontology", is_public: true, owner_id: null, owner: null, member_count: 3,
        created_at: "2026-11-01T00:00:00Z", user_role: null, source_file_path: "ontology.ttl" });
    }
    if (pathname === `${base}/members`) return json({ items: [], total: 3 });
    if (pathname === `${base}/pull-requests`) return json({ items: [pr], total: 1, skip: 0, limit: 20 });
    if (pathname === `${base}/pull-requests/7`) return json(pr);
    if (pathname === `${base}/pull-requests/7/reviews`) {
      return json({ total: 1, items: [{ id: "r1", pull_request_id: "pr-1", reviewer_id: null, reviewer: null,
        status: "approved", body: "Reads well to me.", created_at: "2026-12-02T08:00:00Z" }] });
    }
    if (pathname === `${base}/pull-requests/7/comments`) {
      const items = [reply("c1", "Should this cover sublets?", [reply("c2", "Yes, in a follow-up.", [reply("c3", "Agreed.")])])];
      return json({ items, total: 3 });
    }
    if (pathname === `${base}/pull-requests/7/commits`) {
      return json({ total: 2, items: [commit("1111111aaaa", "Rewrite lease definition"), commit("2222222bbbb", "Fix typo")] });
    }
    if (pathname === `${base}/pull-requests/7/diff`) return json({ files: [], total_additions: 0, total_deletions: 0, files_changed: 0 });
    if (pathname === `${base}/revisions`) {
      return json({ project_id: PROJECT, total: 2, refs: {}, commits: [
        commit("aaaaaaa1111", "Initial import"), commit("bbbbbbb2222", "Add Lease class")] });
    }
    if (pathname === `${base}/branches`) return json({ items: [branch], current_branch: "main", default_branch: "main" });
    if (pathname === `${base}/analytics/activity`) {
      return json({ total_events: 8, top_editors: [], daily_counts: [{ date: "2026-12-01", count: 3 }, { date: "2026-12-02", count: 5 }] });
    }
    if (pathname === `${base}/analytics/contributors`) return json([]);
    if (pathname === `${base}/analytics/hot-entities`) return json([]);
    if (pathname === `${base}/ontology/tree`) return json({ nodes: [], total_classes: 0 });
    if (pathname === "/api/v1/projects") return json({ items: [], total: 0 });
    if (pathname.endsWith("/analytics/changes")) {
      return json({ window: { branch: "main", days: 7 }, summary: { total_events: 1, entities_changed: 1,
        by_net_change: { added: 0, modified: 1, removed: 0, transient: 0 }, by_origin: { human: 1, ai: 0, ai_edited: 0, system: 0 },
        authors: [] }, items: [], next_cursor: null });
    }
    // Everything else an unrelated widget asks for reads as empty.
    return json({ items: [], total: 0 });
  });
}

async function checkPage(page: Page, errors: string[], scope = "main") {
  const text = await page.locator(scope).innerText();
  expect(text.split("\n").filter((line) => FORBIDDEN.test(line))).toEqual([]);
  const serious = (await new AxeBuilder({ page }).include(scope).analyze()).violations
    .filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(serious.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
  expect(errors).toEqual([]);
}

async function shot(page: Page, name: string, theme: "light" | "dark") {
  if (theme === "dark") await page.getByRole("group", { name: "Theme" }).getByRole("button", { name: "Dark", exact: true }).click();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.screenshot({ path: join(SHOTS, `${name}-${theme}.png`), fullPage: true, animations: "disabled",
    style: "nextjs-portal { display: none; }" });
}

test.describe("reader whose identities are withheld", () => {
  let errors: string[];
  let requests: string[];
  test.beforeEach(async ({ page, baseURL }) => {
    errors = [];
    requests = [];
    page.on("pageerror", (error) => errors.push(error.stack ?? error.message));
    page.on("console", (message) => {
      const text = message.text();
      // The browser logs every blocked outside request; the mock blocks them on purpose.
      if (message.type() === "error" && !/ERR_BLOCKED_BY_CLIENT|Failed to load resource/.test(text)) errors.push(`${text} @ ${message.location().url}`);
    });
    await mockApi(page, baseURL!, requests);
  });

  test("pull request list omits bylines", async ({ page }) => {
    await page.goto(`/projects/${PROJECT}/pull-requests`);
    await expect(page.getByText("Clarify lease terms")).toBeVisible();
    await checkPage(page, errors);
  });

  for (const theme of ["light", "dark"] as const) {
    test(`pull request detail with reviews and threaded comments (${theme})`, async ({ page }) => {
      await page.goto(`/projects/${PROJECT}/pull-requests/7`);
      await expect(page.getByText("Should this cover sublets?")).toBeVisible();
      await expect(page.getByText("Yes, in a follow-up.")).toBeVisible();
      await expect(page.getByText("Agreed.")).toBeVisible();
      await expect(page.getByText("Reads well to me.")).toBeVisible();
      await checkPage(page, errors);
      await page.getByRole("button", { name: /Commits/ }).click();
      await expect(page.getByText("Rewrite lease definition")).toBeVisible();
      await checkPage(page, errors);
      await page.getByRole("button", { name: /Conversation/ }).click();
      await shot(page, "pr-detail", theme);
    });

    test(`revision history (${theme})`, async ({ page }) => {
      await page.goto(`/projects/${PROJECT}/editor`);
      await page.getByRole("button", { name: /History/ }).first().click();
      await expect(page.getByText("Add Lease class")).toBeVisible();
      await checkPage(page, errors, "body");
      await shot(page, "revision-history", theme);
    });

    test(`contributors (${theme})`, async ({ page }) => {
      await page.goto(`/projects/${PROJECT}/analytics`);
      await expect(page.getByText("8 edits in the last 30 days")).toBeVisible();
      await expect(page.getByText("Sign in as a project member to see who.")).toBeVisible();
      await expect(page.getByText("No contributor data")).toHaveCount(0);
      await checkPage(page, errors);
      await shot(page, "contributors", theme);
    });
  }

  test("project dashboard shows the member count", async ({ page }) => {
    await page.goto(`/projects/${PROJECT}/dashboard`);
    await expect(page.getByText(/3 members/).first()).toBeVisible();
    await checkPage(page, errors);
  });

  test("changes page drops a shared author link without calling the author filter", async ({ page }) => {
    await page.goto(`/projects/${PROJECT}/changes?author=someone`);
    await expect(page.getByText("Only project members can filter changes by author.")).toBeVisible();
    await expect(page.getByRole("group", { name: "Author" })).toHaveCount(0);
    expect(requests.filter((r) => /[?&]author=/.test(r))).toEqual([]);
    await checkPage(page, errors);
  });
});
