import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

const HEAD = "ai-draft/enrichment-2026-12-04";
const prefix = "/api/v1/projects/compare-demo";
const ns = "https://folio.example/";
const classes = [
  { iri: `${ns}Contract`, label: "Contract", child_count: 0 },
  { iri: `${ns}Lease`, label: "Lease", child_count: 0 },
  { iri: `${ns}Tenant`, label: "Tenant", child_count: 0 },
];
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
  [`${prefix}/ontology/tree`]: { nodes: classes, total_classes: classes.length },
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
    if (route.request().method() === "GET" && entity) {
      const iri = decodeURIComponent(entity[1]);
      detailReads.push({ iri, branch: new URL(route.request().url()).searchParams.get("branch") });
      return route.fulfill({
        json: {
          iri, labels: [{ value: iri.slice(ns.length), lang: "en" }], comments: [],
          parent_iris: [], parent_labels: {}, equivalent_iris: [], disjoint_iris: [],
          child_count: 0, instance_count: 0, deprecated: false, is_defined: true, annotations: [],
        },
      });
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
  await expect(bar.getByTestId("review-progress")).toContainText("0 of 47 decided");
  await expect(bar.getByTestId("review-shown")).toHaveText("All 47 changes shown");
  // Entering review points the editor at the draft.
  await expect(page).toHaveURL((url) => url.searchParams.get("branch") === HEAD);
  await screenshot(page, `review-bar-${testInfo.project.name}`);

  // J moves to the next undecided change; A accepts it.
  await page.keyboard.press("j");
  await expect(page).toHaveURL((url) => url.searchParams.has("change"));
  await page.keyboard.press("a");
  await expect(bar.getByTestId("review-progress")).not.toContainText("0 of 47 decided");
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
  await expect(bar.getByTestId("review-shown")).toContainText("of 47 changes shown");
  scope = await openActions();
  await scope.getByRole("button", { name: /Accept shown/ }).click();
  const confirm = page.getByRole("dialog").last();
  await expect(confirm).toBeVisible();
  await screenshot(page, `review-confirm-${testInfo.project.name}`);
  await confirm.getByRole("button", { name: /^Accept/ }).click();
  await expect(bar.getByTestId("review-progress")).not.toContainText("0 of 47 decided");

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
  await expect(row(/^Legal concept, 43 changes undecided in this branch$/)).toBeVisible();
  await expect(tree.getByRole("treeitem")).toHaveCount(1);
  await expect(page.getByRole("switch", { name: "Show recent changes" })).toHaveCount(0);

  // Arrow keys open the branch one level at a time.
  await tree.focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  await expect(row(/^Payment, 3 changes undecided in this branch$/)).toBeVisible();
  // Open every level; each loads from the review backend as its row opens.
  const closed = tree.locator('[role="treeitem"][aria-expanded="false"]');
  await expect.poll(async () => {
    if (await closed.count()) await closed.first().getByTestId("toggle-chevron").click();
    return (await closed.count()) + (await tree.locator(".animate-pulse").count());
  }, { timeout: 30_000 }).toBe(0);
  await expect(tree.getByRole("treeitem")).toHaveCount(21);

  // Marks say what changed in words, not by colour alone.
  await expect(row(/^Rent escalation clause, added, AI proposal, 5 changes undecided$/).first()).toBeVisible();
  await expect(row(/^Security deposit, moved from Payment, AI proposal, 3 changes undecided$/)).toBeVisible();
  await expect(row(/^Security deposit, no longer here, moved to Contract, AI proposal, 2 changes undecided$/)).toBeVisible();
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
  await expect(row(/^Dispute resolution, all 8 changes decided in this branch$/)).toBeVisible();
  await expect(row(/^Legal concept, 35 changes undecided in this branch$/)).toBeVisible();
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
    await expect(row(/^Contract, changed, AI proposal, 16 changes undecided in this branch$/)).toHaveAttribute("aria-selected", "true");
    await shot("next-opens-path");
  }
});
