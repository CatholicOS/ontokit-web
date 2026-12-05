import { join } from "node:path";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/**
 * The orphan question against a running ontokit-api smoke server. Each test
 * rejects Reptile in its own freshly seeded project (the API's
 * scripts/seed_compare_review_smoke.py: Gecko and Iguana sit only under
 * Reptile), so pass seven project ids in REVIEW_ORPHAN_PROJECT_IDS, separated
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

/** Another reviewer's write, straight to the API. */
async function accept(request: APIRequestContext, project: string, names: string[]) {
  const now = await compare(request, project);
  const response = await request.put(`${API}/api/v1/projects/${project}/compare/decisions`, {
    headers: { "x-smoke-user": who },
    data: {
      ...pair, base_sha: now.base_sha, head_sha: now.head_sha,
      decisions: names.flatMap((name) => on(now.items, name)).map(({ change_id }) => ({ change_id, decision: "accepted" })),
    },
  });
  expect(response.status(), await response.text()).toBe(200);
}
const isWrite = (response: { url(): string; request(): { method(): string } }) =>
  /\/compare\/decisions(\/bulk)?$/.test(new URL(response.url()).pathname) && ["PUT", "POST"].includes(response.request().method());

test.skip(projects.length < 7, "Set REVIEW_ORPHAN_PROJECT_IDS to seven freshly seeded smoke projects.");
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
  return await response.json() as { base_sha: string; head_sha: string; total: number; items: Item[]; summary: { by_decision: Record<string, number> } };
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
  // The API rejects the same six changes whichever option is chosen; a move adds acceptances, not rejections.
  await expect(dialog(page).getByTestId("orphan-writes")).toHaveText(
    "Keep and move under: Rejects 6 changes: this one and 5 that depend on it (on Basilisk, Gecko, Iguana, and 1 other). Accepts Gecko and Iguana with their new parent links, and decides nothing else on them.",
  );
  await shot(page, "real-api-orphan-dialog-move");

  const saved = page.waitForResponse((response) => response.url().includes("/compare/decisions") && response.request().method() === "PUT");
  await dialog(page).getByRole("button", { name: "Reject 6 changes, move 2 classes" }).click();
  const response = await saved;
  expect(response.status()).toBe(200);
  const body = await response.json() as { head_sha?: string; updated: number };
  // Six rejections, plus each kept class and its new link accepted.
  expect(body.updated).toBe(10);
  expect(body.head_sha).toBeTruthy();
  expect(body.head_sha).not.toBe(before.head_sha);
  await expect(dialog(page)).toHaveCount(0);

  const after = await compare(request, project);
  expect(after.head_sha).toBe(body.head_sha);
  for (const name of ["Gecko", "Iguana"]) {
    const moved = on(after.items, name).find((item) => item.change_type === "parent_added" && item.after?.value === `${NS}Animal`);
    expect(moved?.decision?.decision, `${name} under Animal`).toBe("accepted");
    expect(on(after.items, name).some((item) => item.needs_parent), name).toBe(false);
    // What the dialog promised: only the link to the rejected parent is rejected; the class's own label is untouched.
    expect(on(after.items, name).filter((item) => item.decision?.decision === "rejected").map((item) => item.after?.value)).toEqual([`${NS}Reptile`]);
    expect(on(after.items, name).find((item) => item.change_type === "label_added")?.decision ?? null, `${name} label`).toBeNull();
    expect(on(after.items, name).find((item) => item.change_type === "entity_added")?.decision?.decision, `${name} declaration`).toBe("accepted");
  }
  expect(after.summary.by_decision.rejected).toBe(6);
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

test("accepting a class whose parent was rejected asks for a move; the pull request names what it left out", async ({ page, request }) => {
  const project = projects[3];
  await rejectReptile(page, project);
  await dialog(page).getByRole("radio", { name: /^Decide later/ }).check();
  await dialog(page).getByRole("button", { name: "Reject 6 changes" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByTestId("review-needs-parent")).toContainText("2 need parent");

  // The reverse guard: Gecko's only parent is gone, so accepting it must move it.
  await tree(page).getByRole("treeitem", { name: /^Gecko,/ }).first().click();
  await expect(page.getByRole("heading", { name: "Gecko", exact: true })).toBeVisible();
  await page.getByRole("group", { name: /^Entity added.* on Gecko$/ }).getByRole("button", { name: /^Accept for/ }).click();
  const guard = dialog(page);
  await expect(guard).toHaveAccessibleName("Gecko’s parent, Reptile, was rejected");
  await expect(guard.getByRole("radio")).toHaveCount(0);
  await expect(guard.getByRole("combobox", { name: "New parent" }).locator("option:checked")).toContainText("Animal");
  await shot(page, "real-api-reverse-guard");
  const saved = page.waitForResponse(isWrite);
  await guard.getByRole("button", { name: "Accept and move Gecko" }).click();
  const response = await saved;
  expect(response.status()).toBe(200);
  expect(response.request().postDataJSON().orphan_policy).toBe("reparent");
  expect((await response.json() as { head_sha?: string }).head_sha).toBeTruthy();
  await expect(guard).toHaveCount(0);

  const after = await compare(request, project);
  expect(on(after.items, "Gecko").find((item) => item.after?.value === `${NS}Animal`)?.decision?.decision).toBe("accepted");
  expect(on(after.items, "Gecko").some((item) => item.needs_parent)).toBe(false);
  expect(on(after.items, "Iguana").some((item) => item.needs_parent)).toBe(true);
  await expect(page.getByTestId("review-needs-parent")).toContainText("1 needs parent");

  // Iguana still has no parent: the pull request says so before and after.
  await page.getByRole("region", { name: "Review" }).getByRole("button", { name: "Create pull request" }).click();
  const confirm = page.getByRole("dialog", { name: "Create pull request?" });
  await expect(confirm).toContainText("1 class needs a parent and will be left out.");
  await confirm.getByRole("button", { name: "Create pull request" }).click();
  await expect(page.getByRole("region", { name: "Review" }).getByRole("link", { name: /^Pull request #\d+ opened$/ })).toBeVisible();
  const notice = page.getByTestId("review-left-out");
  await expect(notice).toContainText("1 class was left out because it has no parent.");
  await shot(page, "real-api-pull-request-left-out");
  await notice.getByRole("button", { name: "Go to first class" }).click();
  await expect(page.getByRole("heading", { name: "Iguana", exact: true })).toBeVisible();
});

test("a bulk reject asks once for the whole batch and writes the count the button named", async ({ page, request }) => {
  const project = projects[4];
  await signIn(page);
  const writes: Array<{ status: number; body: Record<string, unknown> }> = [];
  page.on("response", (response) => { if (isWrite(response)) writes.push({ status: response.status(), body: response.request().postDataJSON() as Record<string, unknown> }); });
  await page.goto(`/projects/${project}/editor?${new URLSearchParams({ review: "1", ...pair, change_type: "parent_added" })}`);
  const bar = page.getByRole("region", { name: "Review" });
  await expect(bar.getByTestId("review-shown")).toContainText("shown");
  await bar.getByRole("button", { name: "Reject shown" }).click();
  const ask = dialog(page);
  // Rejecting every new parent link strands every class the draft added.
  await expect(ask).toHaveAccessibleName("Rejecting these changes leaves 5 classes without a parent");
  await expect(page.getByRole("dialog")).toHaveCount(1);
  // The API's preview: 8 planned rejections, and the cascade adds 11.
  await expect(ask.getByTestId("orphan-writes")).toContainText("19 changes in all.");
  await shot(page, "real-api-orphan-dialog-bulk");
  const saved = page.waitForResponse(isWrite);
  await ask.getByRole("button", { name: "Reject 19 changes" }).click();
  const response = await saved;
  expect(response.status()).toBe(200);
  expect((await response.json() as { updated: number }).updated).toBe(19);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // One question, one write.
  expect(writes).toHaveLength(1);
  expect(writes[0].body.orphan_policy).toBe("reject_descendants");
  expect((await compare(request, project)).summary.by_decision.rejected).toBe(19);
});

test("rejecting children the reviewer accepted names the overturn and sends overwrite", async ({ page, request }) => {
  const project = projects[5];
  await accept(request, project, ["Gecko", "Reptile"]);
  await rejectReptile(page, project);
  const ask = dialog(page);
  await expect(ask.getByTestId("orphan-overturns")).toHaveText("This also overturns 2 changes you accepted.");
  await shot(page, "real-api-orphan-dialog-overturn");
  const saved = page.waitForResponse(isWrite);
  await ask.getByRole("button", { name: "Reject 10 changes" }).click();
  const response = await saved;
  expect(response.request().postDataJSON()).toMatchObject({ orphan_policy: "reject_descendants", overwrite: true });
  expect(response.status()).toBe(200);
  expect((await response.json() as { updated: number }).updated).toBe(10);
  await expect(ask).toHaveCount(0);
  const after = await compare(request, project);
  expect(on(after.items, "Gecko").map((item) => item.decision?.decision)).toEqual(["rejected", "rejected", "rejected"]);
});

test("an acceptance that lands while the dialog is open is refused, shown, and confirmed; never retried silently", async ({ page, request }) => {
  const project = projects[6];
  await rejectReptile(page, project);
  const ask = dialog(page);
  await expect(ask.getByTestId("orphan-overturns")).toHaveCount(0);
  // Another reviewer accepts Gecko and Reptile after this reviewer's preview.
  await accept(request, project, ["Gecko", "Reptile"]);
  const writes: Array<{ status: number; body: Record<string, unknown> }> = [];
  page.on("response", (response) => { if (isWrite(response)) writes.push({ status: response.status(), body: response.request().postDataJSON() as Record<string, unknown> }); });
  await ask.getByRole("button", { name: "Reject 10 changes" }).click();
  // The API answers 409 count_mismatch with the cascade; the dialog comes back with the overturn line.
  await expect(ask.getByRole("status")).toContainText("Rejecting the children now overturns changes you accepted. Nothing was saved.");
  await expect(ask.getByTestId("orphan-overturns")).toHaveText("This also overturns 2 changes you accepted.");
  expect(writes).toHaveLength(1);
  expect(writes[0].status).toBe(409);
  expect(writes[0].body.overwrite).toBeUndefined();
  expect((await compare(request, project)).summary.by_decision.rejected ?? 0).toBe(0);
  await shot(page, "real-api-orphan-dialog-overturn-refused");
  await ask.getByRole("button", { name: "Reject 10 changes" }).click();
  await expect(ask).toHaveCount(0);
  expect(writes).toHaveLength(2);
  expect(writes[1]).toMatchObject({ status: 200, body: { orphan_policy: "reject_descendants", overwrite: true } });
  expect((await compare(request, project)).summary.by_decision.rejected).toBe(10);
});
