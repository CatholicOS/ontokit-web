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

/** Review runs on the in-memory backend; the editor's own reads get synthetic answers. */
async function stubEditor(page: Page, baseURL: string | undefined) {
  const compareCalls: string[] = [];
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
