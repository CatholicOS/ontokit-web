import { join } from "node:path";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/**
 * The orphan question against a running ontokit-api smoke server. Each test
 * rejects Reptile in its own freshly seeded project (the API's
 * scripts/seed_compare_review_smoke.py: Gecko and Iguana sit only under
 * Reptile), so pass three project ids in REVIEW_ORPHAN_PROJECT_IDS, separated
 * by commas. Without them the tests skip.
 */

const API = process.env.REVIEW_API_URL || "http://127.0.0.1:8731";
const projects = (process.env.REVIEW_ORPHAN_PROJECT_IDS ?? "").split(",").map((id) => id.trim()).filter(Boolean);
const NS = "http://example.test/";
const pair = { base: "main", head: "draft" };
const who = "smoke-editor";

interface Item {
  change_id: string;
  entity: { iri: string; label?: string };
  change_type: string;
  after: { value: string } | null;
  decision: { decision: string } | null;
  needs_parent?: boolean;
}

test.skip(projects.length < 3, "Set REVIEW_ORPHAN_PROJECT_IDS to three freshly seeded smoke projects.");
test.use({ deviceScaleFactor: 2 });

async function signIn(page: Page) {
  await page.route("**/api/auth/session", (route) => route.fulfill({
    json: { user: { id: who, name: who }, accessToken: "smoke", expires: "2099-01-01T00:00:00Z" },
  }));
  await page.route(`${API}/**`, (route) => route.continue({ headers: { ...route.request().headers(), "x-smoke-user": who } }));
  await page.addInitScript(() => {
    const style = document.createElement("style");
    style.textContent = "nextjs-portal { display: none !important; }";
    document.addEventListener("DOMContentLoaded", () => document.head.append(style));
  });
}

async function compare(request: APIRequestContext, project: string) {
  const response = await request.get(`${API}/api/v1/projects/${project}/compare?${new URLSearchParams({ ...pair, limit: "500" })}`, { headers: { "x-smoke-user": who } });
  expect(response.status(), await response.text()).toBe(200);
  return await response.json() as { head_sha: string; total: number; items: Item[]; summary: { by_decision: Record<string, number> } };
}
const on = (items: Item[], name: string) => items.filter((item) => item.entity.iri === `${NS}${name}`);

async function shot(page: Page, name: string) {
  const dir = process.env.REVIEW_SCREENSHOT_DIR;
  if (!dir) return;
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.screenshot({ path: join(dir, `${name}.png`), animations: "disabled" });
}

const tree = (page: Page) => page.getByRole("tree", { name: "Changed classes" });
const dialog = (page: Page) => page.getByTestId("orphan-dialog");

/** Open the review, walk to Reptile, and reject its declaration. */
async function rejectReptile(page: Page, project: string) {
  await signIn(page);
  await page.goto(`/projects/${project}/editor?${new URLSearchParams({ review: "1", ...pair })}`);
  const closed = tree(page).locator('[role="treeitem"][aria-expanded="false"]');
  await expect(tree(page).getByRole("treeitem").first()).toBeVisible();
  await expect.poll(async () => {
    if (await closed.count()) await closed.first().getByTestId("toggle-chevron").click();
    return (await closed.count()) + (await tree(page).locator(".animate-pulse").count());
  }, { timeout: 45_000 }).toBe(0);
  await tree(page).getByRole("treeitem", { name: /^Reptile,/ }).first().click();
  await expect(page.getByRole("heading", { name: "Reptile", exact: true })).toBeVisible();
  await page.getByRole("group", { name: /^Entity added.* on Reptile$/ }).getByRole("button", { name: /^Reject for/ }).click();
  await expect(dialog(page)).toHaveAccessibleName("Rejecting Reptile leaves 2 classes without a parent");
  await expect(dialog(page).getByRole("list", { name: "Classes left without a parent" }).getByRole("listitem")).toHaveText(["Gecko", "Iguana"]);
}

test("nothing is written until the reviewer chooses; rejecting the children writes the count the button named", async ({ page, request }) => {
  const [project] = projects;
  const before = await compare(request, project);
  expect(before.summary.by_decision.rejected ?? 0, "run against a freshly seeded project").toBe(0);
  await rejectReptile(page, project);
  expect((await compare(request, project)).summary.by_decision.rejected ?? 0).toBe(0);
  await expect(dialog(page).getByRole("radio", { name: /^Reject children too\s*Recommended/ })).toBeChecked();
  await shot(page, "real-api-orphan-dialog");

  const saved = page.waitForResponse((response) => response.url().includes("/compare/decisions") && response.request().method() === "PUT");
  await dialog(page).getByRole("button", { name: "Reject 10 changes" }).click();
  const response = await saved;
  expect(response.status()).toBe(200);
  expect(response.request().postDataJSON().orphan_policy).toBe("reject_descendants");
  expect((await response.json()).updated).toBe(10);
  await expect(dialog(page)).toHaveCount(0);

  const after = await compare(request, project);
  expect(after.head_sha).toBe(before.head_sha);
  for (const name of ["Reptile", "Gecko", "Iguana"]) {
    expect(on(after.items, name).every((item) => item.decision?.decision === "rejected"), name).toBe(true);
  }
  expect(after.items.filter((item) => item.decision?.decision === "rejected")).toHaveLength(10);
  await shot(page, "real-api-rejected-children");
});

test("keeping the children moves them, and later writes ride the new head", async ({ page, request }) => {
  const project = projects[1];
  const before = await compare(request, project);
  await rejectReptile(page, project);
  await dialog(page).getByRole("radio", { name: /^Keep and move under/ }).check();
  await expect(dialog(page).getByRole("combobox", { name: "New parent" }).locator("option:checked")).toContainText("Animal");
  await shot(page, "real-api-orphan-dialog-move");

  const saved = page.waitForResponse((response) => response.url().includes("/compare/decisions") && response.request().method() === "PUT");
  await dialog(page).getByRole("button", { name: "Reject and move 2 classes" }).click();
  const response = await saved;
  expect(response.status()).toBe(200);
  const body = await response.json() as { head_sha?: string };
  expect(body.head_sha).toBeTruthy();
  expect(body.head_sha).not.toBe(before.head_sha);
  await expect(dialog(page)).toHaveCount(0);

  const after = await compare(request, project);
  expect(after.head_sha).toBe(body.head_sha);
  for (const name of ["Gecko", "Iguana"]) {
    const moved = on(after.items, name).find((item) => item.change_type === "parent_added" && item.after?.value === `${NS}Animal`);
    expect(moved?.decision?.decision, `${name} under Animal`).toBe("accepted");
    expect(on(after.items, name).some((item) => item.needs_parent), name).toBe(false);
  }
  expect(on(after.items, "Reptile").find((item) => item.change_type === "entity_added")?.decision?.decision).toBe("rejected");

  // The page took the new head as its own: no draft-changed notice, and the next write names that head.
  await expect(page.getByText(/draft changed/i)).toHaveCount(0);
  await tree(page).getByRole("treeitem", { name: /^Cat,/ }).first().click();
  await expect(page.getByRole("heading", { name: "Cat", exact: true })).toBeVisible();
  const next = page.waitForResponse((response) => response.url().includes("/compare/decisions") && response.request().method() === "PUT");
  await page.getByRole("group", { name: /^Label added.* on Cat$/ }).getByRole("button", { name: /^Reject for/ }).click();
  const second = await next;
  expect(second.request().postDataJSON().head_sha).toBe(body.head_sha);
  expect(second.status()).toBe(200);
  await shot(page, "real-api-moved-children");
});

test("deciding later flags the children and counts them in the bar and the tree", async ({ page, request }) => {
  const project = projects[2];
  await rejectReptile(page, project);
  await dialog(page).getByRole("radio", { name: /^Decide later/ }).check();
  const saved = page.waitForResponse((response) => response.url().includes("/compare/decisions") && response.request().method() === "PUT");
  await dialog(page).getByRole("button", { name: "Reject 6 changes" }).click();
  const response = await saved;
  expect(response.status()).toBe(200);
  expect(response.request().postDataJSON().orphan_policy).toBe("leave_undecided");
  await expect(dialog(page)).toHaveCount(0);

  const after = await compare(request, project);
  for (const name of ["Gecko", "Iguana"]) expect(on(after.items, name).some((item) => item.needs_parent), name).toBe(true);
  await expect(page.getByTestId("review-needs-parent")).toContainText("2 need parent");
  await page.getByTestId("review-needs-parent").click();
  await expect(page.getByTestId("needs-parent")).toContainText("Needs parent");
  await shot(page, "real-api-needs-parent");
});
