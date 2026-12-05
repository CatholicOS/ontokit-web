import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { createDemoEditor } from "../lib/compare/fixtureEditor";
import { buildOrphanDemoHierarchy, buildOrphanDemoItems } from "../lib/compare/fixtures";

/**
 * Review mode when a decision would leave classes without a parent. Runs on the
 * in-memory backend's orphan project: a person added Sublease under Lease, and
 * the AI draft put two classes under Sublease alone and a third under Sublease
 * and Payment.
 */

const HEAD = "ai-draft/enrichment-2026-12-04";
const PROJECT = "compare-demo-orphans";
const prefix = `/api/v1/projects/${PROJECT}`;
const ns = "https://folio.example/";
const demo = createDemoEditor(buildOrphanDemoHierarchy(), buildOrphanDemoItems());
const classCount = demo.nodes.filter((node) => node.kind === "class").length;
const side = (url: string) => new URL(url).searchParams.get("branch") === "main" ? "base" as const : "head" as const;
const reads: Record<string, unknown> = {
  [prefix]: {
    id: PROJECT, name: "Lease vocabulary", description: "A synthetic ontology for local interface checks.",
    is_public: true, owner_id: "fixture-owner", user_role: null, member_count: 1, source_file_path: "ontology.ttl",
    created_at: "2026-10-20T12:00:00Z", updated_at: "2026-10-20T12:00:00Z",
  },
  [`${prefix}/ontology/tree`]: { nodes: demo.children(null, "head"), total_classes: classCount },
  [`${prefix}/branches`]: {
    items: [
      { name: "main", is_current: true, is_default: true, commit_hash: "example-base" },
      { name: HEAD, is_current: false, is_default: false, commit_hash: "example-head" },
    ],
    current_branch: "main", default_branch: "main",
  },
  [`${prefix}/suggestions/capabilities`]: { tier: "anonymous", can_mint_entities: false, accepted_count: 0, promotion_threshold: 3 },
  [`${prefix}/pull-requests`]: { items: [], total: 0 },
  [`${prefix}/lint/status`]: null,
  [`${prefix}/llm/status`]: { configured: false },
  [`${prefix}/suggestions/pending`]: { items: [] },
  [`${prefix}/normalization/status`]: { needs_normalization: false },
  [`${prefix}/revisions/file`]: { content: `@prefix : <${ns}> .`, revision: "example-head", filename: "ontology.ttl" },
  [`${prefix}/remote-sync`]: { enabled: false },
  [`${prefix}/translation/config`]: { enabled: false, source_language: "en", language_tags: [] },
  [`${prefix}/translation/palette`]: { languages: [] },
  [`${prefix}/translation/state`]: { items: [] },
  [`${prefix}/lint/issues`]: { items: [], total: 0 },
  [`${prefix}/analytics/changed-entities`]: { truncated: false, items: [] },
};

// Screenshots for review are taken at two device pixels per CSS pixel.
test.use({ deviceScaleFactor: 2 });

async function stubEditor(page: Page, baseURL: string | undefined) {
  await page.route("**/*", (route) => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort("blockedbyclient"));
  await page.route("**/api/auth/session", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/v1/**", (route) => {
    const url = new URL(route.request().url());
    const { pathname } = url;
    const get = route.request().method() === "GET";
    if (get && Object.hasOwn(reads, pathname)) return route.fulfill({ json: reads[pathname] });
    if (get && pathname === `${prefix}/ontology/search`) {
      const query = (url.searchParams.get("q") ?? url.searchParams.get("query") ?? "").toLowerCase();
      const results = demo.nodes.filter((node) => node.kind === "class" && node.head && node.label.toLowerCase().includes(query))
        .map((node) => ({ iri: node.iri, label: node.label, entity_type: "class", deprecated: false }));
      return route.fulfill({ json: { results, total: results.length } });
    }
    const entity = /\/ontology\/classes\/([^/]+)$/.exec(pathname);
    if (get && entity && entity[1] !== "graph") {
      const detail = demo.classDetail(decodeURIComponent(entity[1]), side(route.request().url()));
      return detail ? route.fulfill({ json: detail }) : route.fulfill({ status: 404, json: { detail: "Class not found on this branch." } });
    }
    const entityRead = /\/entities\/([^/]+)\/(references|similar)$|\/analytics\/entity\/([^/]+)\/history$/.exec(pathname);
    if (get && entityRead) {
      const iri = decodeURIComponent(entityRead[1] ?? entityRead[3]);
      if (entityRead[2] === "references") return route.fulfill({ json: { target_iri: iri, total: 0, groups: [] } });
      if (entityRead[2] === "similar") return route.fulfill({ json: [] });
      return route.fulfill({ json: { entity_iri: iri, events: [], total: 0 } });
    }
    if (get && pathname === `${prefix}/ontology/classes/graph`) {
      const graph = demo.graph(url.searchParams.get("class_iri") ?? "", side(route.request().url()));
      return graph ? route.fulfill({ json: graph }) : route.fulfill({ status: 404, json: { detail: "Class not found on this branch." } });
    }
    const ancestors = /\/ontology\/tree\/([^/]+)\/ancestors$/.exec(pathname);
    if (get && ancestors) {
      const nodes = demo.ancestors(decodeURIComponent(ancestors[1]), side(route.request().url()));
      return route.fulfill({ json: { nodes: nodes.map((node) => ({ ...node, deprecated: false })), total_classes: classCount } });
    }
    const children = /\/ontology\/tree\/([^/]+)\/children$/.exec(pathname);
    if (get && children) {
      const nodes = demo.children(decodeURIComponent(children[1]), side(route.request().url()));
      return route.fulfill({ json: { nodes: nodes.map((node) => ({ ...node, deprecated: false })), total_classes: classCount } });
    }
    return route.fulfill({ status: 404, json: { detail: "No synthetic response for this endpoint." } });
  });
}

const reviewUrl = (extra: Record<string, string> = {}) =>
  `/projects/${PROJECT}/editor?${new URLSearchParams({ branch: "main", review: "1", base: "main", head: HEAD, ...extra })}`;

/** Everything a test needs on the page: the tree opened to every level, and helpers that work on a phone too. */
async function enter(page: Page, baseURL: string | undefined, project: string, extra: Record<string, string> = {}) {
  const phone = project === "phone";
  const scheme = process.env.REVIEW_COLOR_SCHEME === "dark" ? "dark" : "light";
  await stubEditor(page, baseURL);
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
  await page.goto(reviewUrl(extra));
  await page.addStyleTag({ content: "nextjs-portal { display: none; }" });
  const bar = page.getByRole("region", { name: "Review" });
  const tree = page.getByRole("tree", { name: "Changed classes" });
  const showTree = async () => {
    if (phone && !(await tree.isVisible())) await page.getByRole("button", { name: "Classes", exact: true }).click();
  };
  const expandAll = async () => {
    await showTree();
    await expect(tree.getByRole("treeitem").first()).toBeVisible();
    const closed = tree.locator('[role="treeitem"][aria-expanded="false"]');
    await expect.poll(async () => {
      if (await closed.count()) await closed.first().getByTestId("toggle-chevron").click();
      const pending = (await closed.count()) + (await tree.locator(".animate-pulse").count());
      if (pending) return pending;
      // A level that just arrived takes a moment to report its own closed rows.
      await page.waitForTimeout(400);
      return (await closed.count()) + (await tree.locator(".animate-pulse").count());
    }, { timeout: 30_000 }).toBe(0);
  };
  const open = async (name: string) => {
    await expandAll();
    // The row's accessible name is its aria-label: the class label, then its marks and counts.
    await tree.locator(`[role="treeitem"][aria-label^="${name},"]`).first().click();
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  };
  const shot = async (name: string) => {
    const dir = process.env.COMPARE_SCREENSHOT_DIR;
    if (!dir) return;
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.screenshot({ path: join(dir, `${name}-${project}-${scheme}.png`), animations: "disabled", style: "nextjs-portal { display: none; }" });
  };
  const change = (name: RegExp) => page.getByRole("group", { name });
  const row = (name: RegExp) => tree.getByRole("treeitem", { name });
  return { phone, bar, tree, open, expandAll, showTree, shot, change, row };
}

const dialog = (page: Page) => page.getByTestId("orphan-dialog");
const rejected = (bar: Locator) => bar.getByTestId("review-progress");

/** Reject Sublease from its own row and wait for the question. */
async function rejectSublease(page: Page, view: Awaited<ReturnType<typeof enter>>) {
  await view.open("Sublease");
  await view.change(/^Entity added.* on Sublease$/).getByRole("button", { name: /^Reject for/ }).click();
  await expect(dialog(page)).toBeVisible();
}

test("asks before a reject that strands classes; Cancel writes nothing; each option names its count", async ({ page, baseURL }, testInfo) => {
  const view = await enter(page, baseURL, testInfo.project.name);
  await expect(rejected(view.bar)).toHaveText("0 of 59 decided");
  await rejectSublease(page, view);
  const ask = dialog(page);

  // One dialog, named for what the reviewer did, listing the classes by label.
  await expect(ask).toHaveAccessibleName("Rejecting Sublease leaves 2 classes without a parent");
  const list = ask.getByRole("list", { name: "Classes left without a parent" });
  await expect(list.getByRole("listitem")).toHaveText(["Commercial sublease", "Residential sublease"]);
  // The class with a second parent is not an orphan.
  await expect(ask).not.toContainText("Sublease deposit");

  // Three options in one labelled group; the draft added both classes, so rejecting them is recommended.
  const options = ask.getByRole("group", { name: "What happens to these classes?" });
  await expect(options.getByRole("radio")).toHaveCount(3);
  await expect(options.getByRole("radio", { name: /^Reject children too\s*Recommended/ })).toBeChecked();
  await expect(ask).toContainText("The draft added these classes under the one you are rejecting.");
  // 6 changes on and under Sublease, plus the 2 changes each child holds beyond its link: the closure counts once.
  await expect(ask.getByRole("button", { name: "Reject 10 changes" })).toBeVisible();
  // The line under the options says exactly what the selected one writes, and changes with it.
  const writes = ask.getByTestId("orphan-writes");
  const shared = "Rejects 6 changes: this one and 5 that depend on it (on Commercial sublease, Residential sublease, Sublease, and 1 other).";
  await expect(writes).toHaveText(`Reject children too: ${shared} Also rejects 4 more changes on Commercial sublease and Residential sublease: 10 changes in all.`);
  await expect(ask).not.toContainText("Also rejects 5 dependent changes");
  await view.shot("orphan-dialog");

  await options.getByRole("radio", { name: /^Decide later/ }).check();
  await expect(ask.getByRole("button", { name: "Reject 6 changes" })).toBeVisible();
  await expect(ask).toContainText("out of the pull request until each has a parent");
  await expect(writes).toHaveText(`Decide later: ${shared} Decides nothing else on Commercial sublease and Residential sublease; any change you accepted on them goes back to undecided.`);

  await options.getByRole("radio", { name: /^Keep and move under/ }).check();
  await expect(ask.getByRole("combobox", { name: "New parent" })).toHaveValue("");
  await expect(ask.getByRole("combobox", { name: "New parent" }).locator("option:checked")).toHaveText("Lease");
  await expect(ask).toContainText("Lease is the parent of the rejected class.");
  await expect(ask.getByRole("button", { name: "Reject 6 changes, move 2 classes" })).toBeVisible();
  // A move rejects only the shared six; the kept classes' own changes are not among them.
  await expect(writes).toHaveText(`Keep and move under: ${shared} Accepts Commercial sublease and Residential sublease with their new parent links, and decides nothing else on them.`);
  await expect(ask).toContainText("Adds each new parent link to the draft and accepts it with its class. Their other changes stay undecided.");
  await view.shot("orphan-dialog-move");

  // Escape cancels, focus returns inside the change the reviewer was on, and nothing was written.
  await page.keyboard.press("Escape");
  await expect(ask).toHaveCount(0);
  await expect(view.change(/^Entity added.* on Sublease$/)).not.toContainText("Rejected");
  await expect(rejected(view.bar)).toHaveText("0 of 59 decided");
  // A tap leaves focus where the touch layout puts it; the keyboard path is the desktop's.
  if (!view.phone) {
    await expect.poll(() => view.change(/^Entity added.* on Sublease$/).evaluate((row) => row.contains(document.activeElement))).toBe(true);
  }
});

test("rejects the children too from the keyboard, and remembers the choice until told to ask again", async ({ page, baseURL }, testInfo) => {
  const view = await enter(page, baseURL, testInfo.project.name);
  await view.open("Sublease");
  const declaration = view.change(/^Entity added.* on Sublease$/);
  await declaration.focus();
  await page.keyboard.press("r");
  const ask = dialog(page);
  await expect(ask).toBeVisible();
  await ask.getByRole("checkbox", { name: "Use this choice for the rest of this review" }).check();
  await ask.getByRole("button", { name: "Reject 10 changes" }).click();
  await expect(ask).toHaveCount(0);
  await expect(declaration).toContainText("Rejected");
  await expect(view.bar.getByTestId("review-progress")).toContainText(/^10 of /);
  await view.open("Residential sublease");
  await expect(view.change(/^Entity added.* on Residential sublease$/)).toContainText("Rejected");
  // The class with a second parent keeps its place.
  await view.open("Sublease deposit");
  await expect(view.change(/^Entity added.* on Sublease deposit$/)).not.toContainText("Rejected");

  // The Filters dialog says the choice is in force and offers the way out.
  await view.bar.getByRole("button", { name: /^Filters/ }).click();
  const filters = page.getByRole("dialog", { name: /^Filters/ });
  await expect(filters.getByTestId("review-remembered-orphans")).toContainText("“Reject children too” applies without asking.");
  await view.shot("orphan-remembered");
  await filters.getByRole("button", { name: "Ask me each time" }).click();
  await expect(filters.getByTestId("review-remembered-orphans")).toHaveCount(0);
});

test("keeps the children under a new parent and carries the new draft head forward", async ({ page, baseURL }, testInfo) => {
  const view = await enter(page, baseURL, testInfo.project.name);
  await rejectSublease(page, view);
  const ask = dialog(page);
  await ask.getByRole("radio", { name: /^Keep and move under/ }).check();

  // Another class comes from the editor's own class search.
  await ask.getByRole("button", { name: "Choose another class" }).click();
  await ask.getByPlaceholder("Search for a class...").fill("Contr");
  await ask.getByRole("button", { name: /Contract/ }).first().click();
  await expect(ask.getByRole("combobox", { name: "New parent" }).locator("option:checked")).toHaveText("Contract");
  await ask.getByRole("combobox", { name: "New parent" }).selectOption({ label: "Lease" });
  await ask.getByRole("button", { name: "Reject 6 changes, move 2 classes" }).click();
  await expect(ask).toHaveCount(0);

  // The move committed to the draft. The session follows the new head: no "draft changed" notice, no error.
  await expect(view.bar).not.toContainText("Someone changed this draft");
  await expect(view.bar.getByRole("alert")).toHaveCount(0);
  await view.open("Residential sublease");
  await expect(view.change(/^Parent added.* on Residential sublease$/).filter({ hasText: "Lease" }).filter({ hasText: "Accepted" })).toHaveCount(1);
  await expect(view.change(/^Entity added.* on Residential sublease$/)).toContainText("Accepted");
  await expect(page.getByTestId("needs-parent")).toHaveCount(0);

  // The next decision writes against the new head first time. The move left the label undecided, as it said.
  const label = view.change(/^Label added, English.* on Residential sublease$/);
  await expect(label).not.toContainText(/Accepted|Rejected/);
  await label.getByRole("button", { name: /^Accept for/ }).click();
  await expect(label).toContainText("Accepted");
  await expect(view.bar).not.toContainText("Someone changed this draft");
  await expect(view.bar.getByRole("alert")).toHaveCount(0);
});

test("decides later: Needs parent marks, the reverse guard, and the pull request's left-out notice", async ({ page, baseURL }, testInfo) => {
  const view = await enter(page, baseURL, testInfo.project.name);
  await rejectSublease(page, view);
  await dialog(page).getByRole("radio", { name: /^Decide later/ }).check();
  await dialog(page).getByRole("button", { name: "Reject 6 changes" }).click();
  await expect(dialog(page)).toHaveCount(0);

  // The bar counts the flagged classes, and the tree marks them and the branches above them.
  const count = view.bar.getByTestId("review-needs-parent");
  await expect(count).toHaveText("2 need parent");
  await view.expandAll();
  await expect(view.row(/^Residential sublease, added, AI proposal, needs parent, /).first()).toBeVisible();
  await expect(view.row(/^Sublease deposit, added, AI proposal, \d/).first()).toBeVisible();
  await expect(view.row(/^Legal concept, 2 classes here need a parent, /)).toBeVisible();
  await view.shot("needs-parent-tree");

  // The count jumps to the first flagged class; its row says why it waits and offers the fix.
  await count.click();
  await expect(page.getByRole("heading", { name: "Commercial sublease", exact: true })).toBeVisible();
  const marker = page.getByTestId("needs-parent");
  await expect(marker).toHaveCount(1);
  await expect(marker).toContainText("Needs parent");
  await expect(marker).toContainText("Stays out of the pull request until it has one.");
  await view.shot("needs-parent-row");

  // Accepting the class is the reverse guard: its only parent was rejected, so the only way through is a move.
  await view.change(/^Entity added.* on Commercial sublease$/).getByRole("button", { name: /^Accept for/ }).click();
  const guard = dialog(page);
  await expect(guard).toHaveAccessibleName("Commercial sublease’s parent, Sublease, was rejected");
  await expect(guard.getByRole("radio")).toHaveCount(0);
  await expect(guard.getByRole("combobox", { name: "New parent" }).locator("option:checked")).toHaveText("Lease");
  await expect(guard.getByRole("button", { name: "Accept and move Commercial sublease" })).toBeVisible();
  await view.shot("reverse-guard");
  await guard.getByRole("button", { name: "Cancel" }).click();
  await expect(view.change(/^Entity added.* on Commercial sublease$/)).not.toContainText("Accepted");

  // The graph card carries the same marker.
  if (!view.phone) {
    await page.getByRole("group", { name: "Review view" }).getByRole("button", { name: "Graph" }).click();
    const card = page.getByTestId("graph-pane").getByTestId("graph-needs-parent").first();
    await expect(card).toHaveText("Needs parent");
    await view.shot("needs-parent-graph");
    await page.getByRole("group", { name: "Review view" }).getByRole("button", { name: "Tree" }).click();
    await expect(marker).toHaveCount(1);
  }

  // "Choose parent" moves the class. The API moves a class only by accepting it, and the dialog says so.
  await marker.getByRole("button", { name: "Choose parent for Commercial sublease" }).click();
  await expect(dialog(page)).toHaveAccessibleName("Choose a parent for Commercial sublease");
  await expect(dialog(page)).toContainText("The review moves a class only as part of accepting it. This accepts Commercial sublease and the new parent link; its other changes stay undecided.");
  await view.shot("choose-parent");
  await dialog(page).getByRole("button", { name: "Accept and move Commercial sublease" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByTestId("needs-parent")).toHaveCount(0);
  await expect(view.change(/^Entity added.* on Commercial sublease$/)).toContainText("Accepted");
  await expect(view.change(/^Label added, English.* on Commercial sublease$/)).not.toContainText(/Accepted|Rejected/);
  await expect(count).toHaveText("1 needs parent");

  // The pull request says how many classes it left out and why, with a way to the first one.
  await view.bar.getByRole("button", { name: "Create pull request" }).click();
  const confirm = page.getByRole("dialog", { name: "Create pull request?" });
  await expect(confirm).toContainText("1 class needs a parent and will be left out.");
  await confirm.getByRole("button", { name: "Create pull request" }).click();
  const notice = view.bar.getByTestId("review-left-out");
  await expect(notice).toContainText("1 class was left out because it has no parent.");
  await view.shot("pull-request-left-out");
  await notice.getByRole("button", { name: "Go to first class" }).click();
  await expect(page.getByRole("heading", { name: "Residential sublease", exact: true })).toBeVisible();
});

test("a bulk reject asks once for the whole batch", async ({ page, baseURL }, testInfo) => {
  // Only what a person changed: Sublease goes, the AI's classes under it stay.
  const view = await enter(page, baseURL, testInfo.project.name, { origin: "human" });
  await expect(view.bar.getByTestId("review-shown")).toContainText("shown");
  if (view.phone) await view.bar.getByRole("button", { name: "Filters and actions" }).click();
  await (view.phone ? page.getByRole("dialog") : view.bar).getByRole("button", { name: "Reject shown" }).click();
  const ask = dialog(page);
  await expect(ask).toHaveAccessibleName("Rejecting these changes leaves 2 classes without a parent");
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expect(ask).toContainText(/Covers \d+ changes matching/);
  const confirm = ask.getByRole("button", { name: /^Reject \d+ changes$/ });
  await expect(confirm).toBeVisible();
  await view.shot("orphan-dialog-bulk");
  await confirm.click();
  // One answer covered the batch: no second question, and the children went with their parent.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(view.bar.getByRole("alert")).toHaveCount(0);
  await view.bar.getByRole("button", { name: "Remove filter: From Human" }).click();
  await view.open("Residential sublease");
  await expect(view.change(/^Entity added.* on Residential sublease$/)).toContainText("Rejected");
});

test("rejecting children that hold an acceptance names the overturn before it writes", async ({ page, baseURL }, testInfo) => {
  const view = await enter(page, baseURL, testInfo.project.name);
  // The reviewer accepts a child's label first; the acceptance brings the class's declaration with it.
  await view.open("Commercial sublease");
  const label = view.change(/^Label added, English.* on Commercial sublease$/);
  await label.getByRole("button", { name: /^Accept for/ }).click();
  await page.getByRole("dialog", { name: "Accept 2 changes?" }).getByRole("button", { name: "Accept 2 changes" }).click();
  await expect(label).toContainText("Accepted");

  await rejectSublease(page, view);
  const ask = dialog(page);
  const overturns = ask.getByTestId("orphan-overturns");
  await expect(overturns).toHaveText("This also overturns 2 changes you accepted.");
  await view.shot("orphan-dialog-overturn");
  // The other options overturn nothing by rejection, and the count on the button follows the option.
  await ask.getByRole("button", { name: /^Reject \d+ changes$/ }).click();
  await expect(ask).toHaveCount(0);
  await expect(view.bar.getByRole("alert")).toHaveCount(0);
  await view.open("Commercial sublease");
  await expect(view.change(/^Label added, English.* on Commercial sublease$/)).toContainText("Rejected");
});
