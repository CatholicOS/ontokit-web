import { join } from "node:path";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/**
 * Review mode against a running ontokit-api (U12). The API is the smoke server
 * from the API repository: it trusts the X-Smoke-User header, so the browser
 * only needs a session object for the editor to offer decisions. The project
 * comes from ui-tests/real-api/seed_review_project.py; the counts below follow
 * that draft: 48 changes, 46 decisions (each of the two moves is one decision).
 *
 * The tests run in order against one project and build on each other's
 * decisions, ending in a pull request whose branch the API then reads back.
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
const progress = (page: Page) => bar(page).getByTestId("review-progress");
const tree = (page: Page) => page.getByRole("tree", { name: "Changed classes" });
const row = (page: Page, name: RegExp) => tree(page).getByRole("treeitem", { name });
const change = (page: Page, name: RegExp) => page.getByRole("group", { name });

async function openEveryBranch(page: Page) {
  const closed = tree(page).locator('[role="treeitem"][aria-expanded="false"]');
  await expect(tree(page).getByRole("treeitem").first()).toBeVisible();
  await expect.poll(async () => {
    if (await closed.count()) await closed.first().getByTestId("toggle-chevron").click();
    return (await closed.count()) + (await tree(page).locator(".animate-pulse").count());
  }, { timeout: 45_000 }).toBe(0);
}

async function openClass(page: Page, name: string) {
  // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- name is a class label written in this spec, never input
  await tree(page).getByRole("treeitem", { name: new RegExp(`^${name},`) }).first().click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  expect(process.env.REVIEW_PROJECT_ID, "REVIEW_PROJECT_ID").toBeTruthy();
  const fresh = await compare(request, {});
  expect(fresh.total, "the seeded draft").toBe(48);
  expect(fresh.summary.by_decision.undecided, "run against a freshly seeded project").toBe(48);
});

test("a viewer reads the review from the List link and gets no decision controls", async ({ page }) => {
  await signIn(page, "smoke-viewer");
  await page.goto(`/projects/${project()}/compare?${new URLSearchParams(pair)}`);
  await page.getByRole("link", { name: "Review in Tree" }).click();
  await expect(page).toHaveURL((url) => url.pathname.endsWith("/editor") && url.searchParams.get("review") === "1");
  await expect(progress(page)).toContainText("0 of 46 decided");
  await expect(bar(page)).toContainText("You can read this review. Only project editors, admins, and owners decide changes.");
  for (const name of ["Accept shown", "Reject shown", "Create pull request"]) await expect(bar(page).getByRole("button", { name })).toHaveCount(0);

  await openEveryBranch(page);
  await expect(row(page, /^Remedy, 4 changes undecided in this branch$/)).toBeVisible();
  await expect(tree(page).getByRole("button", { name: /^Decide changes in/ })).toHaveCount(0);
  await openClass(page, "Court");
  const german = change(page, /^Label added, German.* on Court$/);
  await expect(german).toContainText("Gericht");
  await expect(page.getByRole("button", { name: /^(Accept|Reject) for|^Edit |Ask AI/ })).toHaveCount(0);
  await shot(page, "viewer-detail-desktop");

  // The API refuses a viewer's write as well; the missing buttons are not the only guard.
  const { items: [item], base_sha, head_sha } = await compare(page.request, { entity: `${NS}Court` });
  const denied = await page.request.put(`${API}/api/v1/projects/${project()}/compare/decisions`, {
    headers: { "x-smoke-user": "smoke-viewer" },
    data: { ...pair, base_sha, head_sha, decisions: [{ change_id: item.change_id, decision: "accepted" }] },
  });
  expect(denied.status()).toBe(403);
});

test("an editor enters from the List link; the tree shows changed branches with counts; J and K walk changes", async ({ page }) => {
  await signIn(page, "smoke-editor");
  await page.goto(`/projects/${project()}/compare?${new URLSearchParams(pair)}`);
  await shot(page, "list-desktop");
  await page.getByRole("link", { name: "Review in Tree" }).click();
  await expect(progress(page)).toContainText("0 of 46 decided");
  await expect(page.getByTestId("review-shown")).toHaveText("All 46 changes shown");
  await expect(page).toHaveURL((url) => url.searchParams.get("branch") === "draft");

  // Only changed branches show, each with its roll-up count; the root's count is the bar's.
  await expect(row(page, /^Legal Concept, 46 changes undecided in this branch$/)).toBeVisible();
  await openEveryBranch(page);
  for (const name of [
    /^Actor, 8 changes undecided in this branch$/,
    /^Document, .*19 changes undecided in this branch$/,
    /^Matter, .*13 changes undecided in this branch$/,
    /^Remedy, 4 changes undecided in this branch$/,
    /^Alternative Dispute Resolution, added, .*11 changes undecided in this branch$/,
    /^Subpoena, added, 3 changes undecided$/,
    /^Writ of Assistance, removed in this draft, 3 changes undecided$/,
    /^Brief, moved from Document, 1 change undecided$/,
    /^Brief, no longer here, moved to Pleading$/,
    /^Appeal, moved from Proceeding, 1 change undecided$/,
    // Proceeding holds only the old place of Appeal, and says so.
    /^Proceeding, no changes here; a class moved out of this branch$/,
    /^Appeal, no longer here, moved to Litigation$/,
    /^Court, changed, AI proposal, 3 changes undecided$/,
  ]) await expect(row(page, name).first()).toBeVisible();
  // An unchanged class with no changed descendant stays out.
  await expect(row(page, /^Partnership/)).toHaveCount(0);
  await shot(page, "tree-desktop");

  // J moves to the next undecided change and selects its class; K goes back.
  await page.keyboard.press("j");
  await expect(page).toHaveURL((url) => url.searchParams.has("change"));
  const first = new URL(page.url()).searchParams.get("change");
  await expect(row(page, /^Corporation, changed, 1 change undecided$/)).toHaveAttribute("aria-selected", "true");
  await expect(change(page, /^Label removed, .* on Corporation$/)).toContainText("Corp");
  await page.keyboard.press("j");
  await expect(page).toHaveURL((url) => ![null, first].includes(url.searchParams.get("change")));
  await expect(row(page, /^Court, changed/)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("k");
  await expect(page).toHaveURL((url) => url.searchParams.get("change") === first);
});

test("the detail pane accepts, rejects, and edits a change", async ({ page }) => {
  await signIn(page, "smoke-editor");
  await page.goto(reviewUrl());
  await openEveryBranch(page);
  await openClass(page, "Court");

  const german = change(page, /^Label added, German.* on Court$/);
  await german.getByRole("button", { name: /^Accept for/ }).click();
  await expect(german).toContainText("Accepted");
  const spanish = change(page, /^Label added, Spanish.* on Court$/);
  await spanish.getByRole("button", { name: /^Reject for/ }).click();
  await expect(spanish).toContainText("Rejected");
  const french = change(page, /^Label added, French.* on Court$/);
  await french.getByRole("button", { name: /^Edit / }).click();
  await french.getByRole("textbox", { name: /Proposed value/ }).fill("Cour");
  await french.getByRole("button", { name: "Save and accept" }).click();
  await expect(french).toContainText("Accepted with edit");
  await expect(french).toContainText("Cour");
  await expect(progress(page)).toContainText("3 of 46 decided");
  await expect(row(page, /^Court, changed, AI proposal, all 3 changes decided: 2 accepted, 1 rejected$/)).toBeVisible();
  await shot(page, "detail-desktop");

  // The API holds the same three decisions.
  const stored = (await compare(page.request, { entity: `${NS}Court` })).items;
  const by = (language: string) => stored.find((item) => item.language === language)?.decision;
  expect(by("de")?.decision).toBe("accepted");
  expect(by("es")?.decision).toBe("rejected");
  expect(by("fr")?.decision).toBe("accepted");
  expect(by("fr")?.edited_value?.value).toBe("Cour");
});

test("a branch accepts all its changes after a counted confirmation", async ({ page }) => {
  await signIn(page, "smoke-editor");
  await page.goto(reviewUrl());
  await openEveryBranch(page);
  const remedy = row(page, /^Remedy, 4 changes undecided in this branch$/);
  await remedy.hover();
  await remedy.getByRole("button", { name: "Decide changes in Remedy" }).click();
  await page.getByRole("menuitem", { name: "Accept 4 in this branch" }).click();
  const confirm = page.getByRole("dialog").last();
  await expect(confirm).toContainText("4 changes");
  await shot(page, "branch-confirm-desktop");
  await confirm.getByRole("button", { name: /^Accept 4 changes$/ }).click();
  await expect(row(page, /^Remedy, all 4 changes decided in this branch: 4 accepted, 0 rejected$/)).toBeVisible();
  await expect(progress(page)).toContainText("7 of 46 decided");
  expect((await compare(page.request, { subtree: `${NS}Remedy`, decision: "accepted" })).total).toBe(4);
});

test("rejecting an added class asks what happens to the classes under it before it rejects anything", async ({ page }) => {
  await signIn(page, "smoke-editor");
  await page.goto(reviewUrl());
  await openEveryBranch(page);
  await openClass(page, "Alternative Dispute Resolution");
  const added = change(page, /^Entity added/);
  await expect(added).toContainText("New class in this draft");
  await added.getByRole("button", { name: /^Reject for/ }).click();
  // The rejection strands Arbitration and Mediation, so the review asks what happens to them first.
  const confirm = page.getByTestId("orphan-dialog");
  await expect(confirm).toHaveAccessibleName("Rejecting Alternative Dispute Resolution leaves 2 classes without a parent");
  await confirm.getByRole("radio", { name: /^Decide later/ }).check();
  // The class's own label and parent, and the two links that put Arbitration and Mediation under it.
  await expect(confirm.getByTestId("orphan-writes")).toContainText("Rejects 5 changes: this one and 4 that depend on it (on Alternative Dispute Resolution, Arbitration, Mediation).");
  await shot(page, "closure-confirm-desktop");
  await confirm.getByRole("button", { name: /^Reject 5 changes$/ }).click();
  await expect(confirm).toHaveCount(0);
  await expect(row(page, /^Alternative Dispute Resolution, added, .*6 changes undecided in this branch; decided so far: 0 accepted, 5 rejected$/)).toBeVisible();
  await expect(progress(page)).toContainText("12 of 46 decided");
  const rejected = (await compare(page.request, { subtree: `${NS}DisputeResolution`, decision: "rejected" })).items;
  expect(rejected.map(({ entity, change_type }) => `${entity.iri.replace(NS, "")} ${change_type}`).sort()).toEqual([
    "Arbitration parent_added", "DisputeResolution entity_added", "DisputeResolution label_added",
    "DisputeResolution parent_added", "Mediation parent_added",
  ]);
});

test("the graph marks added, removed, changed, and moved classes, and a selected class shows its changes", async ({ page }) => {
  await signIn(page, "smoke-editor");
  await page.goto(reviewUrl({ view: "graph" }));
  await expect(progress(page)).toContainText("12 of 46 decided");
  const canvas = page.getByTestId("graph-pane");
  const node = (name: RegExp) => canvas.getByRole("button", { name });
  const graphOf = (name: string) => canvas.getByRole("group", { name: `Graph of ${name}` });
  await openEveryBranch(page);
  await row(page, /^Document,/).click();
  await expect(graphOf("Document")).toBeVisible();

  // Counts on the canvas follow the tree's: Brief's move is one decision.
  await expect(node(/^Subpoena, added in this draft, 3 of 3 changes undecided$/)).toBeVisible();
  await expect(node(/^Writ of Assistance, removed in this draft, 3 of 3 changes undecided$/)).toBeVisible();
  await expect(node(/^Contract, changed in this draft, 4 of 4 changes undecided$/)).toBeVisible();
  await expect(node(/^Brief, moved in this draft, 1 change undecided$/)).toBeVisible();
  await expect(canvas.locator('[data-edge-change="added"]').first()).toBeVisible();
  await expect(canvas.locator('[data-edge-change="removed"]').first()).toBeVisible();
  const key = canvas.getByRole("group", { name: "Key" });
  for (const entry of ["Added class", "Removed class", "Changed class", "Moved class", "Added link", "Removed link"]) await expect(key).toContainText(entry);

  // The whole lineage and the Key sit inside the canvas and the window.
  const pane = (await canvas.boundingBox())!;
  for (const box of [await key.boundingBox(), ...await Promise.all((await canvas.locator(".react-flow__node").all()).map((each) => each.boundingBox()))]) {
    expect(box!.y).toBeGreaterThanOrEqual(pane.y - 1);
    expect(box!.x).toBeGreaterThanOrEqual(pane.x - 1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(pane.x + pane.width + 1);
    expect(box!.y + box!.height).toBeLessThanOrEqual(Math.min(pane.y + pane.height, 900) + 1);
  }
  await shot(page, "graph-desktop");

  // Selecting a class refocuses the graph and shows that class's changes beside it; a decision there updates the node.
  await node(/^Contract, changed in this draft/).click();
  await expect(graphOf("Contract")).toBeVisible();
  const detail = page.getByTestId("review-graph-detail");
  await expect(detail.getByRole("heading", { name: "Contract", exact: true })).toBeVisible();
  const german = detail.getByRole("group", { name: /^Label added, German.* on Contract$/ });
  await expect(german).toContainText("Vertrag");
  await german.getByRole("button", { name: /^Accept for/ }).click();
  await expect(node(/^Contract, changed in this draft, 3 of 4 changes undecided$/)).toBeVisible();
  await expect(node(/^Lease, changed in this draft, 5 of 5 changes undecided$/)).toBeVisible();
  await expect(progress(page)).toContainText("13 of 46 decided");
  await shot(page, "graph-selected-desktop");
});

test("on a phone the graph fills the pane and the selected class's changes open in a sheet", async ({ page }) => {
  await signIn(page, "smoke-editor");
  await page.setViewportSize({ width: 412, height: 915 });
  await page.goto(reviewUrl({ view: "graph" }));
  await expect(progress(page)).toContainText("13 of 46 decided");
  await bar(page).getByRole("button", { name: "Next" }).click();
  const canvas = page.getByTestId("graph-pane");
  await expect(canvas.getByRole("group", { name: /^Graph of / })).toBeVisible();
  expect((await canvas.boundingBox())!.height).toBeGreaterThanOrEqual(300);
  const handle = page.getByRole("button", { name: /^Show changes on / });
  await expect(handle).toHaveAttribute("aria-expanded", "false");
  await shot(page, "graph-phone");
  await handle.click();
  const detail = page.getByTestId("review-graph-detail");
  await expect(detail.locator("[data-change-id]").first()).toBeVisible();
  await expect(detail.getByRole("button", { name: /^Accept for/ }).first()).toBeVisible();
  await shot(page, "graph-sheet-phone");
  await page.keyboard.press("Escape");
  await expect(handle).toHaveAttribute("aria-expanded", "false");
});

test("filters narrow by language, origin, and change type, and Accept shown covers what is left", async ({ page }) => {
  await signIn(page, "smoke-editor");
  await page.goto(reviewUrl());
  await expect(progress(page)).toContainText("13 of 46 decided");

  // Change type, from the Filters dialog.
  await bar(page).getByRole("button", { name: /^Filters/ }).click();
  const filters = page.getByRole("dialog", { name: "Filters" });
  await filters.getByRole("group", { name: "Change type" }).getByRole("button", { name: /^Definition added/ }).click();
  await expect(page.getByTestId("review-shown")).toHaveText("3 of 46 changes shown");
  await page.keyboard.press("Escape");
  await openEveryBranch(page);
  // Lease has two parents in the draft, so it shows under both, with one count.
  await expect(row(page, /^Lease, changed, AI proposal, 1 change undecided$/)).toHaveCount(2);
  await expect(row(page, /^Court,/)).toHaveCount(0);
  await bar(page).getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByTestId("review-shown")).toHaveText("All 46 changes shown");

  // Language and origin (flow F1): Spanish AI proposals, spot-check one, accept the rest shown.
  await bar(page).getByRole("button", { name: /^Filters/ }).click();
  await filters.getByRole("group", { name: "Language" }).getByRole("button", { name: /Spanish|^es\b/i }).click();
  await filters.getByRole("group", { name: "Origin" }).getByRole("button", { name: /^AI \d+$/ }).click();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL((url) => url.searchParams.get("language") === "es" && url.searchParams.get("origin") === "ai");
  // Six Spanish AI labels: Contract, Court, Lease, Damages, Trial, Complaint. Judge's is a person's.
  await expect(page.getByTestId("review-shown")).toHaveText("6 of 46 changes shown");
  await openEveryBranch(page);
  await expect(row(page, /^Judge,/)).toHaveCount(0);
  await openClass(page, "Trial");
  await expect(change(page, /^Label added, Spanish.* on Trial$/)).toContainText("Juicio");
  await shot(page, "filtered-desktop");
  await bar(page).getByRole("button", { name: "Accept shown" }).click();
  const confirm = page.getByRole("dialog").last();
  // Court's is rejected and Damages' accepted already; four are left.
  await expect(confirm).toContainText("Covers 4 changes matching");
  await confirm.getByRole("button", { name: /^Accept 4 changes$/ }).click();
  await expect(progress(page)).toContainText("17 of 46 decided");
  const spanish = (await compare(page.request, { language: "es", origin: "ai" })).items;
  expect(spanish.filter(({ decision }) => decision?.decision === "accepted")).toHaveLength(5);
  expect(spanish.find(({ entity }) => entity.iri === `${NS}Court`)?.decision?.decision).toBe("rejected");
});

test("a superseded change offers the way to the newer proposal", async ({ page }) => {
  // The smoke server has no AI provider, so the API's own refusal body is replayed here for one write.
  await signIn(page, "smoke-editor");
  const trial = (await compare(page.request, { entity: `${NS}Trial` })).items;
  const french = trial.find(({ language }) => language === "fr")!;
  const newer = trial.find(({ language }) => language === "es")!;
  await page.route(`${API}/api/v1/projects/${project()}/compare/decisions`, (route) => route.request().method() === "PUT"
    ? route.fulfill({
        status: 409, headers: { "access-control-allow-origin": "*" },
        json: { detail: { code: "change_superseded", change_id: french.change_id, superseded_by: newer.change_id } },
      })
    : route.fallback());
  await page.goto(reviewUrl());
  await openEveryBranch(page);
  await openClass(page, "Trial");
  await change(page, /^Label added, French.* on Trial$/).getByRole("button", { name: /^Accept for/ }).click();
  const alert = bar(page).getByRole("alert");
  await expect(alert).toContainText("A newer AI proposal replaced this change. Decide the newer proposal instead.");
  await shot(page, "superseded-desktop");
  await alert.getByRole("button", { name: "Go to newer proposal" }).click();
  await expect(page).toHaveURL((url) => url.searchParams.get("change") === newer.change_id);
  await expect(bar(page).getByRole("alert")).toHaveCount(0);
  await expect(page.locator(`[data-change-id="${newer.change_id}"]`)).toBeFocused();
});

test("Create pull request opens one with exactly the accepted changes; a reload offers Update", async ({ page }) => {
  await signIn(page, "smoke-editor");
  await page.goto(reviewUrl());
  await expect(progress(page)).toContainText("17 of 46 decided");
  const accepted = (await compare(page.request, { decision: "accepted" })).items;
  expect(accepted).toHaveLength(11);

  await bar(page).getByRole("button", { name: "Create pull request" }).click();
  const confirm = page.getByRole("dialog", { name: "Create pull request?" });
  await expect(confirm).toContainText("The pull request holds 11 accepted changes.");
  await expect(confirm).toContainText("29 undecided changes will be left out.");
  await shot(page, "pull-request-confirm-desktop");
  await confirm.getByRole("button", { name: "Create pull request" }).click();
  await expect(bar(page).getByRole("link", { name: /^Pull request #\d+ opened$/ })).toBeVisible();

  await page.reload();
  await expect(bar(page).getByRole("button", { name: /^Update pull request #\d+$/ })).toBeVisible();
  await shot(page, "pull-request-update-desktop");

  // The review branch differs from the base by the accepted changes and nothing else.
  const pullRequest = (await compare(page.request, {})).summary.pull_request;
  expect(pullRequest?.branch).toBeTruthy();
  const applied = (await compare(page.request, { head: pullRequest!.branch })).items;
  const key = (item: Item, value = item.after?.value ?? item.before?.value ?? "") =>
    [item.entity.iri, item.change_type, item.property, item.language, value].join(" | ");
  const expected = accepted.map((item) => key(item, item.decision?.edited_value?.value ?? undefined)).sort();
  expect(applied.map((item) => key(item)).sort()).toEqual(expected);
  expect(expected).toContain(`${NS}Court | label_added | http://www.w3.org/2000/01/rdf-schema#label | fr | Cour`);
});
