import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { createDemoEditor } from "../lib/compare/fixtureEditor";

const HEAD = "ai-draft/enrichment-2026-12-04";
const prefix = "/api/v1/projects/compare-demo";
const ns = "https://folio.example/";
const classes = [
  { iri: `${ns}Contract`, label: "Contract", child_count: 0 },
  { iri: `${ns}Lease`, label: "Lease", child_count: 0 },
  { iri: `${ns}Tenant`, label: "Tenant", child_count: 0 },
];
const demo = createDemoEditor();
const classCount = demo.nodes.filter((node) => node.kind === "class").length;
const side = (url: string) => new URL(url).searchParams.get("branch") === "main" ? "base" as const : "head" as const;
const branchList = {
  items: [
    { name: "main", is_current: true, is_default: true, commit_hash: "example-base" },
    { name: HEAD, is_current: false, is_default: false, commit_hash: "example-head" },
  ],
  current_branch: "main", default_branch: "main",
};
const reads: Record<string, unknown> = {
  [prefix]: {
    id: "compare-demo", name: "Lease vocabulary", description: "A synthetic ontology for local interface checks.",
    is_public: true, owner_id: "fixture-owner", user_role: null, member_count: 1, source_file_path: "ontology.ttl",
    created_at: "2026-10-20T12:00:00Z", updated_at: "2026-10-20T12:00:00Z",
  },
  [`${prefix}/ontology/tree`]: { nodes: classes, total_classes: classCount },
  [`${prefix}/branches`]: branchList,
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

/** Which ref each class detail read asked for, per page. */
const detailReadsFor = new WeakMap<Page, Array<{ iri: string; branch: string | null }>>();

/** Review runs on the in-memory backend; the editor's own reads get synthetic answers. */
async function stubEditor(page: Page, baseURL: string | undefined) {
  const compareCalls: string[] = [];
  const detailReads: Array<{ iri: string; branch: string | null }> = [];
  await page.route("**/*", (route) => new URL(route.request().url()).origin === baseURL
    ? route.continue()
    : route.abort("blockedbyclient"));
  await page.route("**/api/auth/session", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/v1/**", (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname.startsWith(`${prefix}/compare`)) compareCalls.push(pathname);
    if (route.request().method() === "GET" && Object.hasOwn(reads, pathname)) return route.fulfill({ json: reads[pathname] });
    const entity = /\/ontology\/classes\/([^/]+)$/.exec(pathname);
    if (route.request().method() === "GET" && entity && entity[1] !== "graph") {
      const iri = decodeURIComponent(entity[1]);
      const branch = new URL(route.request().url()).searchParams.get("branch");
      detailReads.push({ iri, branch });
      const detail = demo.classDetail(iri, branch === "main" ? "base" : "head");
      return detail ? route.fulfill({ json: detail }) : route.fulfill({ status: 404, json: { detail: "Class not found on this branch." } });
    }
    const entityRead = /\/entities\/([^/]+)\/(references|similar)$|\/analytics\/entity\/([^/]+)\/history$/.exec(pathname);
    if (route.request().method() === "GET" && entityRead) {
      const iri = decodeURIComponent(entityRead[1] ?? entityRead[3]);
      if (entityRead[2] === "references") return route.fulfill({ json: { target_iri: iri, total: 0, groups: [] } });
      if (entityRead[2] === "similar") return route.fulfill({ json: [] });
      return route.fulfill({ json: { entity_iri: iri, events: [], total: 0 } });
    }
    if (route.request().method() === "GET" && pathname === `${prefix}/ontology/classes/graph`) {
      const url = new URL(route.request().url());
      const graph = demo.graph(url.searchParams.get("class_iri") ?? "", side(route.request().url()));
      return graph ? route.fulfill({ json: graph }) : route.fulfill({ status: 404, json: { detail: "Class not found on this branch." } });
    }
    const ancestors = /\/ontology\/tree\/([^/]+)\/ancestors$/.exec(pathname);
    if (route.request().method() === "GET" && ancestors) {
      const nodes = demo.ancestors(decodeURIComponent(ancestors[1]), side(route.request().url()));
      return route.fulfill({ json: { nodes: nodes.map((node) => ({ ...node, deprecated: false })), total_classes: classCount } });
    }
    const children = /\/ontology\/tree\/([^/]+)\/children$/.exec(pathname);
    if (route.request().method() === "GET" && children) {
      const nodes = demo.children(decodeURIComponent(children[1]), side(route.request().url()));
      return route.fulfill({ json: { nodes: nodes.map((node) => ({ ...node, deprecated: false })), total_classes: classCount } });
    }
    return route.fulfill({ status: 404, json: { detail: "No synthetic response for this endpoint." } });
  });
  detailReadsFor.set(page, detailReads);
  return compareCalls;
}

async function screenshot(page: Page, name: string) {
  const dir = process.env.COMPARE_SCREENSHOT_DIR;
  if (!dir) return;
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.screenshot({ path: join(dir, `${name}.png`), animations: "disabled", style: "nextjs-portal { display: none; }" });
}

const reviewUrl = (extra: Record<string, string> = {}) =>
  `/projects/compare-demo/editor?${new URLSearchParams({ branch: "main", review: "1", base: "main", head: HEAD, ...extra })}`;

test("reviews a draft from the editor: bar, keys, views, filters, and Exit", async ({ page, baseURL }, testInfo) => {
  const phone = testInfo.project.name === "phone";
  const compareCalls = await stubEditor(page, baseURL);
  await page.goto(reviewUrl());

  const bar = page.getByRole("region", { name: "Review" });
  await expect(bar.getByTestId("review-progress")).toContainText("0 of 46 decided");
  await expect(bar.getByTestId("review-shown")).toHaveText("All 46 changes shown");
  // Entering review points the editor at the draft.
  await expect(page).toHaveURL((url) => url.searchParams.get("branch") === HEAD);
  await screenshot(page, `review-bar-${testInfo.project.name}`);

  // J moves to the next undecided change; A accepts it.
  await page.keyboard.press("j");
  await expect(page).toHaveURL((url) => url.searchParams.has("change"));
  await page.keyboard.press("a");
  await expect(bar.getByTestId("review-progress")).not.toContainText("0 of 46 decided");
  await screenshot(page, `review-accepted-${testInfo.project.name}`);

  // The view switch and the bulk actions sit in the bar on a desktop, in one dialog on a phone.
  const openActions = async () => {
    if (phone) await bar.getByRole("button", { name: "Filters and actions" }).click();
    return phone ? page.getByRole("dialog") : bar;
  };
  let scope = await openActions();
  if (phone) await screenshot(page, "review-filters-and-actions-phone");
  await scope.getByRole("group", { name: "Review view" }).getByRole("button", { name: "Graph" }).click();
  await expect(page).toHaveURL((url) => url.searchParams.get("view") === "graph");
  if (phone) await page.keyboard.press("Escape");
  await screenshot(page, `review-graph-${testInfo.project.name}`);

  // A filter narrows what the bar counts and what the bulk actions cover.
  await page.goto(reviewUrl({ language: "es" }));
  await expect(bar.getByTestId("review-shown")).toContainText("of 46 changes shown");
  scope = await openActions();
  await scope.getByRole("button", { name: /Accept shown/ }).click();
  const confirm = page.getByRole("dialog").last();
  await expect(confirm).toBeVisible();
  await screenshot(page, `review-confirm-${testInfo.project.name}`);
  await confirm.getByRole("button", { name: /^Accept/ }).click();
  await expect(bar.getByTestId("review-progress")).not.toContainText("0 of 46 decided");

  // Exit drops every review key and returns to the branch the reviewer came from.
  await bar.getByRole("button", { name: "Exit review" }).click();
  await expect(bar).toHaveCount(0);
  await expect(page).toHaveURL((url) => !url.searchParams.has("review") && url.searchParams.get("branch") === "main");
  expect(compareCalls).toEqual([]);
});

test("reviews in the tree: pruned branches, marks, ghosts, a branch decision, and every class", async ({ page, baseURL }, testInfo) => {
  const phone = testInfo.project.name === "phone";
  await stubEditor(page, baseURL);
  const detailReads = detailReadsFor.get(page)!;
  const scheme = process.env.REVIEW_COLOR_SCHEME === "dark" ? "dark" : "light";
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
  const shot = (name: string) => screenshot(page, `tree-${name}-${testInfo.project.name}-${scheme}`);
  await page.goto(reviewUrl());
  // The dev-only overlay sits over the tree's lower rows.
  await page.addStyleTag({ content: "nextjs-portal { display: none; }" });

  // Only the changed branch shows, with its roll-up count; the 7-day switch stands down.
  const tree = page.getByRole("tree", { name: "Changed classes" });
  const row = (name: string | RegExp) => tree.getByRole("treeitem", { name });
  await expect(row(/^Legal concept, 42 changes undecided in this branch$/)).toBeVisible();
  await expect(tree.getByRole("treeitem")).toHaveCount(1);
  await expect(page.getByRole("switch", { name: "Show recent changes" })).toHaveCount(0);

  // Arrow keys open the branch one level at a time.
  await tree.focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  await expect(row(/^Payment, 1 change undecided in this branch$/)).toBeVisible();
  // Open every level; each loads from the review backend as its row opens.
  const closed = tree.locator('[role="treeitem"][aria-expanded="false"]');
  await expect.poll(async () => {
    if (await closed.count()) await closed.first().getByTestId("toggle-chevron").click();
    return (await closed.count()) + (await tree.locator(".animate-pulse").count());
  }, { timeout: 30_000 }).toBe(0);
  await expect(tree.getByRole("treeitem")).toHaveCount(21);

  // Marks say what changed in words, not by colour alone.
  await expect(row(/^Rent escalation clause, added, AI proposal, 5 changes undecided$/).first()).toBeVisible();
  await expect(row(/^Security deposit, moved from Payment, AI proposal, 4 changes undecided$/)).toBeVisible();
  await expect(row(/^Security deposit, no longer here, moved to Contract$/)).toBeVisible();
  await expect(row(/^Late payment fee, removed in this draft, AI proposal, 1 change undecided$/)).toBeVisible();
  await shot("pruned");

  // A branch decision states the whole branch's count before it writes.
  const disputes = row(/^Dispute resolution, 8 changes undecided in this branch$/);
  await disputes.hover();
  await disputes.getByRole("button", { name: "Decide changes in Dispute resolution" }).click();
  await shot("branch-menu");
  await page.getByRole("menuitem", { name: "Accept 8 in this branch" }).click();
  const confirm = page.getByRole("dialog").last();
  await expect(confirm).toContainText("8 changes");
  await shot("branch-confirm");
  await confirm.getByRole("button", { name: /^Accept 8 changes$/ }).click();
  await expect(row(/^Dispute resolution, all 8 changes decided in this branch: 8 accepted, 0 rejected$/)).toBeVisible();
  await expect(row(/^Legal concept, 34 changes undecided in this branch; decided so far: 8 accepted, 0 rejected$/)).toBeVisible();
  await shot("branch-decided");

  // A ghost reads from the base ref; the draft no longer has the class.
  await row(/^Late payment fee, removed/).click();
  await expect.poll(() => detailReads.find(({ iri }) => iri.endsWith("LatePaymentFee"))?.branch).toBe("main");
  await expect(page.getByRole("button", { name: "Propose Edit" })).toHaveCount(0);
  await shot("ghost-selected");
  if (phone) await page.getByRole("button", { name: "Classes", exact: true }).click();

  // One switch brings back every class, marks still on.
  await page.getByRole("switch", { name: "Show every class" }).click();
  const full = page.getByRole("tree", { name: "Ontology class hierarchy" });
  await expect(full.getByRole("treeitem", { name: /^Lease, changed, AI proposal, \d+ changes undecided/ })).toBeVisible();
  await shot("every-class");
  await page.getByRole("switch", { name: "Show every class" }).click();
  await expect(tree).toBeVisible();

  // Next walks the tree's order and opens the path to the change it lands on.
  if (!phone) {
    await page.goto(reviewUrl());
    await expect(tree.getByRole("treeitem")).toHaveCount(1);
    await page.keyboard.press("j");
    await expect(row(/^Contract, changed, AI proposal, 17 changes undecided in this branch$/)).toHaveAttribute("aria-selected", "true");
    await shot("next-opens-path");
  }
});

test("reviews in the detail pane: changes sit in the entity's own sections", async ({ page, baseURL }, testInfo) => {
  const phone = testInfo.project.name === "phone";
  await stubEditor(page, baseURL);
  const scheme = process.env.REVIEW_COLOR_SCHEME === "dark" ? "dark" : "light";
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
  const shot = (name: string) => screenshot(page, `detail-${name}-${testInfo.project.name}-${scheme}`);
  await page.goto(reviewUrl());
  await page.addStyleTag({ content: "nextjs-portal { display: none; }" });
  const tree = page.getByRole("tree", { name: "Changed classes" });
  await expect(tree.getByRole("treeitem")).toHaveCount(1);
  const closed = tree.locator('[role="treeitem"][aria-expanded="false"]');
  await expect.poll(async () => {
    if (await closed.count()) await closed.first().getByTestId("toggle-chevron").click();
    return (await closed.count()) + (await tree.locator(".animate-pulse").count());
  }, { timeout: 30_000 }).toBe(0);
  const open = async (name: string) => {
    if (phone && !(await tree.isVisible())) await page.getByRole("button", { name: "Classes", exact: true }).click();
    // The row's accessible name is its aria-label: the class label, then its marks and counts.
    await tree.locator(`[role="treeitem"][aria-label^="${name},"]`).first().click();
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  };
  const change = (name: RegExp) => page.getByRole("group", { name });

  // A changed class keeps its normal sections; each change sits beside the values it joins.
  await open("Statute");
  const definition = change(/^Definition changed, English.* on Statute$/);
  await expect(definition).toContainText("A law.");
  await expect(definition).toContainText("A written law enacted by a legislature.");
  await expect(definition).toContainText("Changed");
  const german = change(/^Label added, German.* on Statute$/);
  await expect(german).toContainText("Gesetz");
  await expect(german).toContainText("Added");
  // The unchanged label and parent stay where the editor always shows them, and nothing is left loading.
  await expect(page.getByRole("button", { name: /Legal source$/ }).locator("visible=true")).toBeVisible();
  await expect(page.getByText("No synthetic response")).toHaveCount(0);
  await expect(page.locator("main .animate-pulse")).toHaveCount(0);
  for (const name of [/^Accept for/, /^Reject for/, /^Edit /]) await expect(definition.getByRole("button", { name })).toHaveCount(1);
  await shot("changed-class");

  // A and R act on the change that holds focus; J moves focus to the next one.
  await definition.focus();
  await page.keyboard.press("a");
  await expect(definition).toContainText("Accepted");
  await expect(definition).toContainText("Current");
  await page.keyboard.press("j");
  const focused = page.locator("[data-change-id]:focus");
  await expect(focused).toHaveCount(1);
  await expect(focused).not.toHaveAttribute("data-change-id", (await definition.getAttribute("data-change-id"))!);
  await page.keyboard.press("r");
  await expect(focused).toContainText("Rejected");
  await shot("decided");

  // An unsaved edit holds navigation until the reviewer keeps or discards it.
  await open("Statute");
  const spanish = change(/^Label added, Spanish.* on Statute$/);
  await spanish.getByRole("button", { name: /^Edit / }).click();
  const field = spanish.getByRole("textbox", { name: /Proposed value/ });
  await field.fill("Ley escrita");
  await shot("editing");
  await page.keyboard.press("Escape");
  await spanish.getByRole("button", { name: /^Edit / }).click();
  await field.fill("Ley escrita");
  await page.getByRole("region", { name: "Review" }).getByRole("button", { name: "Next" }).click();
  const guard = page.getByRole("dialog", { name: "Keep your unsaved edit?" });
  await expect(guard).toBeVisible();
  await shot("unsaved-edit");
  await guard.getByRole("button", { name: "Cancel" }).click();
  await spanish.getByRole("button", { name: "Save and accept" }).click();
  await expect(spanish).toContainText("Accepted with edit");
  await expect(spanish).toContainText("Ley escrita");
  await expect(spanish).toContainText("Original proposal");
  await shot("edited");

  // A move is one decision that names both parents.
  await open("Security deposit");
  const move = change(/^Parent move on Security deposit$/);
  await expect(move).toContainText("Payment");
  await expect(move).toContainText("Contract");
  await expect(move.getByRole("button")).toHaveCount(2);
  await shot("moved-class");

  // An added class and a removed class say so under the name.
  await open("Rent escalation clause");
  await expect(change(/^Entity added/)).toContainText("New class in this draft");
  await shot("added-class");
  await open("Late payment fee");
  await expect(change(/^Entity removed/)).toContainText("This draft removes the class");
  await expect(page.getByText("A charge for rent paid after its due date.")).toBeVisible();
  await shot("removed-class");
});

test("reviews in the graph: ghosts, added and removed links, and the detail pane", async ({ page, baseURL }, testInfo) => {
  const phone = testInfo.project.name === "phone";
  await stubEditor(page, baseURL);
  const scheme = process.env.REVIEW_COLOR_SCHEME === "dark" ? "dark" : "light";
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
  const shot = (name: string) => screenshot(page, `graph-${name}-${testInfo.project.name}-${scheme}`);
  await page.goto(reviewUrl({ view: "graph" }));
  await page.addStyleTag({ content: "nextjs-portal { display: none; }" });
  const bar = page.getByRole("region", { name: "Review" });
  await expect(bar.getByTestId("review-progress")).toContainText("0 of 46 decided");
  const detailReads = detailReadsFor.get(page)!;
  const canvas = page.getByTestId("graph-pane");
  const node = (name: RegExp) => canvas.getByRole("button", { name });
  const graphOf = (name: string) => canvas.getByRole("group", { name: `Graph of ${name}` });

  // Next moves the graph's focus to the class that holds the next change.
  await page.keyboard.press("j");
  await expect(graphOf("Contract")).toBeVisible();
  await expect(node(/^Contract, changed in this draft, 3 of 3 changes undecided$/)).toHaveAttribute("aria-current", "true");
  await expect(node(/^Security deposit, moved in this draft, 4 of 4 changes undecided$/)).toBeVisible();
  await shot("changed-class");
  if (phone) return;

  // Clicking a class selects it: the graph refocuses and the pane beside it shows that class's changes.
  await node(/^Lease, changed in this draft/).click();
  await expect(graphOf("Lease")).toBeVisible();
  const detail = page.getByTestId("review-graph-detail");
  await expect(detail.getByRole("heading", { name: "Lease", exact: true })).toBeVisible();
  await expect(detail.getByRole("group", { name: /^Label added, German.* on Lease$/ })).toContainText("Mietvertrag");
  // An added class and the links the draft adds say so in words, not by colour alone.
  await expect(node(/^Rent escalation clause, added in this draft, 5 of 5 changes undecided$/)).toBeVisible();
  await expect(canvas.locator('[data-edge-change="added"]')).toHaveText(["+ see also", "+ subclass of"]);
  const key = canvas.getByRole("group", { name: "Key" });
  for (const entry of ["Added link", "Added class", "Changed class", "Moved class"]) await expect(key).toContainText(entry);
  await expect(graphOf("Lease")).toHaveAccessibleDescription(/Rent escalation clause subclass of Lease \(added in this draft\)/);
  await shot("added-class-and-links");

  // A decision in the pane updates the count on the canvas.
  await detail.getByRole("group", { name: /^Label added, German.* on Lease$/ }).getByRole("button", { name: /^Accept for/ }).click();
  await expect(node(/^Lease, changed in this draft, 4 of 5 changes undecided$/)).toBeVisible();

  // The base side supplies what the draft removed: a removed child and a moved-away child, on ghost links.
  await page.getByRole("tree", { name: "Changed classes" }).getByRole("treeitem", { name: /^Payment,/ }).first().click();
  await expect(graphOf("Payment")).toBeVisible();
  await expect(node(/^Late payment fee, removed in this draft, 1 change undecided$/)).toBeVisible();
  await expect(node(/^Security deposit, moved in this draft/)).toBeVisible();
  await expect(canvas.locator('[data-edge-change="removed"]')).toHaveText(["− subclass of", "− subclass of"]);
  for (const entry of ["Removed link", "Removed class"]) await expect(key).toContainText(entry);
  await shot("removed-ghosts");

  // The Siblings switch is off until asked, then draws the focus's siblings from the draft.
  await canvas.getByRole("switch", { name: /^Siblings/ }).click();
  // An unchanged card is named by its own text, so a child count may follow the label.
  await expect(node(/^Party( \d+ (child|children))?$/)).toBeVisible();
  await shot("siblings");

  // A ghost opens from the base ref, in the graph and in the pane.
  await node(/^Late payment fee, removed/).click();
  await expect(graphOf("Late payment fee")).toBeVisible();
  await expect(detail.getByRole("group", { name: /^Entity removed/ })).toContainText("This draft removes the class");
  await expect.poll(() => detailReads.find(({ iri }) => iri.endsWith("LatePaymentFee"))?.branch).toBe("main");
  await expect(canvas.locator('[data-edge-change="removed"]')).toHaveText(["− subclass of"]);
  await shot("ghost-selected");
});

/** Serious and critical axe findings on the whole page; the dev-only overlay is not part of the product. */
async function seriousViolations(page: Page) {
  const { violations } = await new AxeBuilder({ page }).exclude("nextjs-portal").analyze();
  return violations
    .filter(({ impact }) => impact === "serious" || impact === "critical")
    .map(({ id, nodes }) => ({
      id,
      // A branch row holds its child rows, as the ARIA tree pattern asks, so its subtree text
      // always runs past its own name; axe's label-in-name rule misreads that nesting.
      targets: nodes.map((node) => node.target.join(" ")).filter((target) => id !== "label-content-name-mismatch" || !target.startsWith("#tree-item-")),
    }))
    .filter(({ targets }) => targets.length > 0)
    .map(({ id, targets }) => `${id}: ${targets.join(", ")}`);
}

/** Loading states pass through disabled and skeleton styles, so the check holds once the view settles. */
async function settled(page: Page, view: string) {
  await expect(async () => expect(await seriousViolations(page), view).toEqual([])).toPass({ timeout: 20_000 });
}

for (const scheme of ["light", "dark"] as const) {
  test(`has no serious accessibility violations in the editor, graph, and review views (${scheme})`, async ({ page, baseURL }, testInfo) => {
    test.skip(testInfo.project.name === "phone", "The desktop layout shows the tree, detail pane, and graph together.");
    await stubEditor(page, baseURL);
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });

    // Review off: the editor's tree and detail pane, then its Graph.
    await page.goto(`/projects/compare-demo/editor?${new URLSearchParams({ branch: "main", classIri: `${ns}Lease` })}`);
    await expect(page.getByRole("region", { name: "Review" })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Lease" }).first()).toBeVisible();
    await settled(page, "editor");
    await page.getByRole("button", { name: "Show relationship graph" }).click();
    await expect(page.getByRole("group", { name: "Graph of Lease" })).toBeVisible();
    await settled(page, "graph");

    // Review on: the changed-classes tree, then the review graph.
    await page.goto(reviewUrl());
    await expect(page.getByRole("tree", { name: "Changed classes" })).toBeVisible();
    await expect(page.getByTestId("review-progress")).toContainText("of 46 decided");
    await settled(page, "review tree");
    await page.goto(reviewUrl({ view: "graph" }));
    await expect(page.getByTestId("review-progress")).toContainText("of 46 decided");
    await expect(page.getByTestId("graph-pane")).toBeVisible();
    await settled(page, "review graph");
  });
}

test.describe("owner decisions of 2026-12-04", () => {
  test.use({ deviceScaleFactor: 2 });

  test("graph with filters on: every change stays drawn, and the ones outside the filters dim", async ({ page, baseURL }, testInfo) => {
    await stubEditor(page, baseURL);
    const scheme = process.env.REVIEW_COLOR_SCHEME === "dark" ? "dark" : "light";
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    await page.goto(reviewUrl({ view: "graph", language: "es", classIri: `${ns}Lease` }));
    await page.addStyleTag({ content: "nextjs-portal { display: none; }" });
    const bar = page.getByRole("region", { name: "Review" });
    await expect(bar.getByTestId("review-progress")).toContainText("0 of 46 decided");
    const canvas = page.getByTestId("graph-pane");
    const node = (name: RegExp) => canvas.getByRole("button", { name });
    await expect(canvas.getByRole("group", { name: "Graph of Lease" })).toBeVisible();

    // A class with some matching changes keeps its mark and counts only what the filters match.
    const lease = node(/^Lease, changed in this draft, 5 of 5 changes undecided, 1 of 5 changes match the filters, 1 to decide$/);
    await expect(lease).toBeVisible();
    await expect(lease).toContainText("1 to decide");
    await expect(lease).toHaveAttribute("title", "Lease: 1 of 5 changes match the filters, 1 to decide");
    // A class with none dims as a whole and says so in words, not by tone alone.
    const added = node(/^Rent escalation clause, added in this draft, 5 of 5 changes undecided, filtered out: all 5 of its changes sit outside filters$/);
    await expect(added).toBeVisible();
    await expect(added).toHaveAttribute("data-filtered", "out");
    await expect(added).toContainText("outside filters");
    // Its links stay on the canvas, dimmed, with their plus signs.
    await expect(canvas.locator('[data-edge-change="added"]')).toHaveText(["+ see also", "+ subclass of"]);
    await expect(canvas.locator('[data-edge-filtered="out"]')).toHaveText(["+ see also", "+ subclass of"]);
    await expect(canvas.getByRole("group", { name: "Key" })).toContainText("Dimmed: outside filters");
    await expect(canvas.getByRole("group", { name: "Graph of Lease" }))
      .toHaveAccessibleDescription(/Rent escalation clause subclass of Lease \(added in this draft, outside filters\)/);

    const dir = process.env.FILTERS_EXIT_SHOT_DIR;
    if (dir) {
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await page.screenshot({ path: join(dir, `graph-filters-${testInfo.project.name}-${scheme}.png`), animations: "disabled", style: "nextjs-portal { display: none; }" });
    }

    // Filters off: the same canvas at full strength, with no note.
    await page.goto(reviewUrl({ view: "graph", classIri: `${ns}Lease` }));
    await expect(node(/^Rent escalation clause, added in this draft, 5 of 5 changes undecided$/)).toBeVisible();
    await expect(canvas.locator('[data-edge-filtered="out"]')).toHaveCount(0);
    await expect(canvas.getByRole("group", { name: "Key" })).not.toContainText("Dimmed");
  });

  test("Exit from a copied link lands on the default branch, with the selector locked until then", async ({ page, baseURL }, testInfo) => {
    await stubEditor(page, baseURL);
    // A signed-in owner: the branch list honours the link's branch, and editing is theirs outside review.
    await page.route("**/api/auth/session", (route) => route.fulfill({ json: {
      user: { id: "fixture-owner", name: "Fixture Owner", email: "owner@example.test" },
      accessToken: "fixture-token", expires: "2099-01-01T00:00:00.000Z",
    } }));
    await page.route(`**${prefix}`, (route) => route.request().method() === "GET"
      ? route.fulfill({ json: { ...(reads[prefix] as object), user_role: "owner" } })
      : route.fallback());
    const preferenceWrites: string[] = [];
    await page.route(`**${prefix}/branch-preference**`, (route) => {
      preferenceWrites.push(new URL(route.request().url()).searchParams.get("branch") ?? "");
      return route.fulfill({ status: 204, body: "" });
    });

    // The link a reviewer copies from the address bar already names the draft as its branch.
    await page.goto(`/projects/compare-demo/editor?${new URLSearchParams({ branch: HEAD, review: "1", base: "main", head: HEAD })}`);
    await page.addStyleTag({ content: "nextjs-portal { display: none; }" });
    const bar = page.getByRole("region", { name: "Review" });
    await expect(bar.getByTestId("review-progress")).toContainText("0 of 46 decided");
    const phone = testInfo.project.name === "phone";
    // The branch selector is the button whose branch label reads the draft's name in full.
    const selector = page.getByRole("button").filter({ has: page.getByText(HEAD, { exact: true }) });
    if (!phone) {
      // In review the selector shows the draft and will not switch; it says why.
      await expect(selector).toHaveAttribute("aria-disabled", "true");
      await expect(selector).toHaveAttribute("title", "Exit review to switch branches");
      await selector.click({ force: true });
      await expect(page.getByPlaceholder(/branch name/i)).toHaveCount(0);
    }

    await bar.getByRole("button", { name: "Exit review" }).click();
    await expect(bar).toBeHidden();
    await expect(page).toHaveURL((url) => !url.searchParams.has("review") && !url.searchParams.has("head") && url.searchParams.get("branch") === "main");
    if (!phone) {
      const main = page.getByRole("button", { name: /^main/ });
      await expect(main).toBeVisible();
      await expect(main).not.toHaveAttribute("aria-disabled", "true");
    }
    // The draft never became the member's saved branch, in this tab or on the server.
    expect(await page.evaluate(() => window.sessionStorage.getItem("ontokit:branch:compare-demo"))).not.toBe(HEAD);
    expect(await page.evaluate(() => window.sessionStorage.getItem("ontokit:review:prior-branch:compare-demo"))).toBeNull();
    expect(preferenceWrites).not.toContain(HEAD);
    const dir = process.env.FILTERS_EXIT_SHOT_DIR;
    if (dir) await page.screenshot({ path: join(dir, `exit-default-branch-${testInfo.project.name}.png`), animations: "disabled", style: "nextjs-portal { display: none; }" });
  });
});
