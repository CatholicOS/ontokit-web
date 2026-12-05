import { join } from "node:path";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/**
 * Graph view with review filters on, against a running ontokit-api: the graph
 * reads each batch of classes with the entity filter and the review filters
 * together. The fixture spec proves the drawing; this proves the real API takes
 * the combined query and that the canvas counts what the Tree counts.
 *
 * It reads the class project (ui-tests/real-api/seed_review_project.py) and
 * writes no decision, so it runs before review-mode-real-api.spec.ts, which
 * needs that project untouched.
 */

const API = process.env.REVIEW_API_URL || "http://127.0.0.1:8731";
const project = () => process.env.REVIEW_PROJECT_ID!;
const NS = "http://example.test/law/";
const pair = { base: "main", head: "draft" };

type Who = "smoke-editor" | "smoke-viewer";

interface Item {
  change_id: string;
  entity: { iri: string };
  change_type: string;
  property: string | null;
  language: string | null;
  after: { value: string } | null;
  before: { value: string } | null;
  decision: { decision: string; edited_value?: { value: string } | null } | null;
}

async function signIn(page: Page, who: Who) {
  await page.route("**/api/auth/session", (route) => route.fulfill({
    json: { user: { id: who, name: who }, accessToken: "smoke", expires: "2099-01-01T00:00:00Z" },
  }));
  // The header rides on the request after the page sends it, so the browser asks no extra preflight.
  await page.route(`${API}/**`, (route) => route.continue({ headers: { ...route.request().headers(), "x-smoke-user": who } }));
  await page.addInitScript(() => {
    const style = document.createElement("style");
    style.textContent = "nextjs-portal { display: none !important; }";
    document.addEventListener("DOMContentLoaded", () => document.head.append(style));
  });
}

async function compare(request: APIRequestContext, query: Record<string, string | string[]>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...pair, limit: "500", ...query })) {
    for (const each of [value].flat()) params.append(key, each);
  }
  const response = await request.get(`${API}/api/v1/projects/${project()}/compare?${params}`);
  expect(response.status(), await response.text()).toBe(200);
  return await response.json() as { base_sha: string; head_sha: string; total: number; items: Item[]; summary: { pull_request: { number: number; branch: string } | null; by_decision: Record<string, number> } };
}

const reviewUrl = (extra: Record<string, string> = {}) =>
  `/projects/${project()}/editor?${new URLSearchParams({ review: "1", ...pair, ...extra })}`;

async function shot(page: Page, name: string) {
  const dir = process.env.REVIEW_SCREENSHOT_DIR;
  if (!dir) return;
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    await page.waitForTimeout(150);
    await page.screenshot({ path: join(dir, `${name}-${scheme}.png`), animations: "disabled" });
  }
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
}

const bar = (page: Page) => page.getByRole("region", { name: "Review" });
const tree = (page: Page) => page.getByRole("tree", { name: "Changed classes" });
const row = (page: Page, name: RegExp) => tree(page).getByRole("treeitem", { name });

async function openEveryBranch(page: Page) {
  const closed = tree(page).locator('[role="treeitem"][aria-expanded="false"]');
  await expect(tree(page).getByRole("treeitem").first()).toBeVisible();
  await expect.poll(async () => {
    if (await closed.count()) await closed.first().getByTestId("toggle-chevron").click();
    return (await closed.count()) + (await tree(page).locator(".animate-pulse").count());
  }, { timeout: 45_000 }).toBe(0);
}


test("the graph with filters on reads the API with the entity filter and the review filters together, and dims what they exclude", async ({ page }) => {
  await signIn(page, "smoke-viewer");
  // Every compare read that names entities, with its status: the graph's batches are among them.
  const reads: { url: URL; status: number }[] = [];
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (url.pathname.endsWith(`/projects/${project()}/compare`) && url.searchParams.has("entity")) reads.push({ url, status: response.status() });
  });
  await page.goto(reviewUrl({ view: "graph", language: "es", origin: "ai" }));
  await expect(page.getByTestId("review-shown")).toHaveText("6 of 46 changes shown");
  const canvas = page.getByTestId("graph-pane");
  const node = (name: RegExp) => canvas.getByRole("button", { name });
  await openEveryBranch(page);
  // The Tree under the same filters: Contract and Lease each hold one Spanish AI label.
  // Contract's row speaks for its branch: its own label and Lease's.
  await expect(row(page, /^Contract, changed, AI proposal, 2 changes undecided in this branch$/)).toBeVisible();
  await expect(row(page, /^Lease, changed, AI proposal, 1 change undecided$/).first()).toBeVisible();
  await row(page, /^Document,/).click();
  await expect(canvas.getByRole("group", { name: "Graph of Document" })).toBeVisible();

  // The canvas counts what the Tree counts: one of Contract's four changes matches.
  const contract = node(/^Contract, changed in this draft, 4 of 4 changes undecided, 1 of 4 changes match the filters, 1 to decide$/);
  await expect(contract).toBeVisible();
  await expect(contract).not.toHaveAttribute("data-filtered", "out");
  // A class whose changes all sit outside the filters stays drawn, dimmed, and says so in words.
  for (const name of [
    /^Subpoena, added in this draft, 3 of 3 changes undecided, filtered out: all 3 of its changes sit outside filters$/,
    /^Writ of Assistance, removed in this draft, 3 of 3 changes undecided, filtered out: all 3 of its changes sit outside filters$/,
  ]) {
    await expect(node(name)).toBeVisible();
    await expect(node(name)).toHaveAttribute("data-filtered", "out");
    await expect(node(name)).toContainText("outside filters");
  }
  await expect(canvas.locator('[data-edge-filtered="out"]').first()).toBeVisible();
  await expect(canvas.getByRole("group", { name: "Key" })).toContainText("Dimmed: outside filters");
  await shot(page, "graph-filters-desktop");

  // The real API took `entity` beside `language` and `origin`, and answered the same count the canvas shows.
  const filtered = reads.filter(({ url }) => url.searchParams.get("language") === "es" && url.searchParams.get("origin") === "ai");
  expect(filtered.length, "a graph read that carries the review filters").toBeGreaterThan(0);
  expect(filtered.some(({ url }) => url.searchParams.getAll("entity").includes(`${NS}Contract`))).toBe(true);
  expect(reads.filter(({ status }) => status >= 400).map(({ url, status }) => `${status} ${url.search}`)).toEqual([]);
  const direct = await compare(page.request, { entity: [`${NS}Contract`, `${NS}Subpoena`, `${NS}WritOfAssistance`], language: "es", origin: "ai" });
  expect(direct.items.map(({ entity }) => entity.iri)).toEqual([`${NS}Contract`]);

  // Refocused on Contract, the canvas shows Lease's one match too: one and one, the Tree's two for that branch.
  await contract.click();
  await expect(canvas.getByRole("group", { name: "Graph of Contract" })).toBeVisible();
  await expect(node(/^Lease, changed in this draft, 5 of 5 changes undecided, 1 of 5 changes match the filters, 1 to decide$/)).toBeVisible();
  await row(page, /^Document,/).click();
  await expect(canvas.getByRole("group", { name: "Graph of Document" })).toBeVisible();

  // Filters off: the same canvas at full strength.
  await bar(page).getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByTestId("review-shown")).toHaveText("All 46 changes shown");
  await expect(node(/^Subpoena, added in this draft, 3 of 3 changes undecided$/)).toBeVisible();
  await expect(canvas.locator('[data-edge-filtered="out"]')).toHaveCount(0);
  await expect(canvas.getByRole("group", { name: "Key" })).not.toContainText("Dimmed");
});
