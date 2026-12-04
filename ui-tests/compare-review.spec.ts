import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const DEMO = "/projects/compare-demo/compare";
const LARGE = "/projects/compare-demo-large/compare";

async function screenshot(page: Page, name: string) {
  const dir = process.env.COMPARE_SCREENSHOT_DIR;
  if (!dir) return;
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.screenshot({
    path: join(dir, `${name}.png`),
    fullPage: true,
    animations: "disabled",
    style: "nextjs-portal { display: none; }",
  });
}

/** The demo runs on the in-memory backend: any compare call to the API is a bug. */
async function guardApi(page: Page, baseURL: string | undefined) {
  const compareCalls: string[] = [];
  await page.route("**/*", async (route) => {
    if (new URL(route.request().url()).origin === baseURL) await route.continue();
    else await route.abort("blockedbyclient");
  });
  await page.route("**/api/v1/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    if (/^\/api\/v1\/projects\/[^/]+\/compare(\/|$)/.test(pathname)) compareCalls.push(pathname);
    return route.fulfill({ status: 404, json: { detail: "Not available in the compare demo." } });
  });
  return compareCalls;
}

async function axe(page: Page) {
  const { violations } = await new AxeBuilder({ page }).include("main").analyze();
  expect(violations.map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target.join(" ")).join(", ")}`)).toEqual([]);
}

function reviewCount(page: Page) {
  return page.getByTestId("review-count");
}

test("reviews an AI-enriched draft end to end", async ({ page, baseURL }, testInfo) => {
  const compareCalls = await guardApi(page, baseURL);
  const prefix = testInfo.project.name;

  await page.goto(DEMO);
  await expect(page.getByRole("heading", { name: "Compare and review", level: 1 })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByLabel("Base (original)")).toHaveValue("main");
  await expect(page.getByLabel("Head (draft)")).toHaveValue("ai-draft/enrichment-2026-12-04");
  await expect(page.getByRole("heading", { name: /changes across 12 entities/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Lease", level: 3, exact: true })).toBeVisible();
  await expect(reviewCount(page)).toContainText("0 accepted");
  await screenshot(page, `${prefix}-1-overview`);
  await axe(page);

  // Bulk-accept every Spanish label the AI added.
  await page.getByRole("group", { name: "Language" }).getByRole("button", { name: /Spanish \(es\)/ }).click();
  await page.getByRole("group", { name: "Change type" }).getByRole("button", { name: /Label added/ }).click();
  await expect(page).toHaveURL(/language=es/);
  await expect(page).toHaveURL(/change_type=label_added/);
  await page.getByRole("button", { name: "Accept matching (11)" }).click();
  await expect(page.getByRole("group", { name: "Confirm bulk decision" })).toContainText("Spanish, label added");
  await page.getByRole("button", { name: "Accept 11 changes" }).click();
  await expect(reviewCount(page)).toContainText("11 accepted");

  // Undo restores the marks; redo the bulk accept.
  await page.getByRole("button", { name: /^Undo: accepted 11 changes/ }).click();
  await expect(reviewCount(page)).toContainText("0 accepted");
  await page.getByRole("button", { name: "Accept matching (11)" }).click();
  await page.getByRole("button", { name: "Accept 11 changes" }).click();
  await expect(reviewCount(page)).toContainText("11 accepted");

  // Ask AI to revise two Spanish labels; revisions arrive as new, undecided proposals.
  await page.getByRole("checkbox", { name: /Label added, Spanish, rdfs:label on Lease/ }).check();
  await page.getByRole("checkbox", { name: /Label added, Spanish, rdfs:label on Security deposit/ }).check();
  await expect(page.getByRole("heading", { name: "Ask AI to revise 2 selected changes" })).toBeVisible();
  await page.getByLabel("Instruction").fill("Use the full legal term, not the short form.");
  await page.getByRole("button", { name: "Ask AI to revise" }).click();
  await expect(page.getByText("Contrato de arrendamiento")).toBeVisible();
  await expect(page.getByText("Depósito en garantía")).toBeVisible();
  await expect(page.locator("li[data-change-id]").filter({ hasText: "Batch revise-1" })).toHaveCount(2);
  await expect(reviewCount(page)).toContainText("9 accepted");
  await screenshot(page, `${prefix}-2-revisions`);

  // Accept the revisions from the keyboard.
  const revised = page.getByRole("listitem", { name: /Label added, Spanish, rdfs:label on Lease/ });
  await revised.focus();
  await page.keyboard.press("a");
  await expect(revised).toHaveAccessibleName(/Accepted\.$/);
  await page.keyboard.press("j");
  await expect(reviewCount(page)).toContainText("10 accepted");

  // Save and accept a German label in one step.
  await page.getByRole("button", { name: "Clear filters" }).first().click();
  await page.getByRole("group", { name: "Language" }).getByRole("button", { name: /German \(de\)/ }).click();
  await page.getByRole("button", { name: "Edit proposed value: Label added, German, rdfs:label on Tenant" }).click();
  await page.getByLabel("Proposed value (German)").fill("Mieterin oder Mieter");
  await page.getByRole("button", { name: "Save and accept" }).click();
  const tenant = page.getByRole("listitem", { name: /Label added, German, rdfs:label on Tenant/ });
  await expect(tenant.getByText("Mieterin oder Mieter")).toBeVisible();
  await expect(tenant.getByText("AI edited")).toBeVisible();
  await expect(tenant.getByRole("button", { name: /^Accept:/ })).toHaveAttribute("aria-pressed", "true");
  await expect(reviewCount(page)).toContainText("11 accepted");
  await screenshot(page, `${prefix}-3-edited`);

  // Long values use progressive disclosure.
  await page.getByRole("button", { name: "Clear filters" }).first().click();
  const fullValue = page.getByRole("button", { name: /Show full value/ }).first();
  await fullValue.click();
  await expect(page.getByText(/Courts read these clauses against the drafter/)).toBeVisible();

  // Edges show their triple through the shared diff component.
  await page.getByRole("button", { name: "Show triple" }).first().click();
  await expect(page.getByText("rdfs:seeAlso").first()).toBeVisible();

  // Reaffirm Spanish labels against the new head and accept the entity they depend on.
  await page.getByRole("group", { name: "Language" }).getByRole("button", { name: /Spanish \(es\)/ }).click();
  await page.getByRole("group", { name: "Change type" }).getByRole("button", { name: /Label added/ }).click();
  await page.getByRole("button", { name: "Accept matching (11)" }).click();
  await page.getByRole("button", { name: "Accept 11 changes" }).click();
  await expect(reviewCount(page)).toContainText("12 accepted");
  await page.getByRole("button", { name: "Clear filters" }).first().click();
  await page.getByRole("button", { name: /^Accept: Entity added/ }).click();
  await expect(reviewCount(page)).toContainText("13 accepted");

  // Build the pull request from accepted changes only.
  await page.getByRole("button", { name: /Create pull request from accepted \(13\)/ }).click();
  await page.getByRole("button", { name: "Create with 13 changes" }).click();
  await expect(page.getByRole("link", { name: "Open pull request #41" })).toHaveAttribute("href", "/projects/compare-demo/pull-requests/41");
  await axe(page);
  await screenshot(page, `${prefix}-4-pull-request`);

  expect(compareCalls).toEqual([]);
});

test("pages through 50,000 changes without rendering them all", async ({ page, baseURL }, testInfo) => {
  await guardApi(page, baseURL);
  await page.goto(LARGE);
  await expect(page.getByRole("heading", { name: "50,000 changes across 10,000 entities" })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("1–100 of 50,000 matching changes")).toBeVisible();
  await expect(page.locator("li[data-change-id]")).toHaveCount(100);
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.getByText("101–200 of 50,000 matching changes")).toBeVisible();
  await expect(page.getByText("Page 2 of 500")).toBeVisible();
  await page.getByRole("group", { name: "Language" }).getByRole("button", { name: /Spanish \(es\)/ }).click();
  await expect(page.getByText(/^1–100 of [\d,]+ matching changes$/)).toBeVisible();
  await expect(page.getByText("Page 1 of", { exact: false })).toBeVisible();
  if (testInfo.project.name === "desktop") await screenshot(page, "desktop-5-large");
});

test("starts dark mode with readable contrast", async ({ page, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "One dark pass covers the shared styles.");
  await guardApi(page, baseURL);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.addInitScript(() => {
    try { localStorage.setItem("theme", "dark"); } catch { /* storage may be unavailable */ }
  });
  await page.goto(DEMO);
  await expect(page.getByRole("heading", { name: /changes across 12 entities/ })).toBeVisible({ timeout: 60_000 });
  await axe(page);
  await screenshot(page, "desktop-6-dark");
});
