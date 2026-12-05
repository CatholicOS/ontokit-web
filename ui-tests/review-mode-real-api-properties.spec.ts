import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";

/**
 * Review mode for properties and individuals, against a running ontokit-api.
 * Companion to review-mode-real-api.spec.ts (classes); the same smoke server
 * and sign-in apply. The project comes from
 * ui-tests/real-api/seed_review_properties_project.py, and the counts below
 * follow that draft: 54 changes, 52 decisions (each of the two sub-property
 * moves is one decision); 39 sit on properties and 15 on individuals.
 *
 * The tests run in order against one project and build on each other's
 * decisions, ending in a pull request whose branch is read back through the
 * API and, when GIT_REPOS_BASE_PATH is set, from the repository itself.
 */

const API = process.env.REVIEW_API_URL || "http://127.0.0.1:8731";
const project = () => process.env.REVIEW_PROPERTIES_PROJECT_ID!;
const NS = "http://example.test/law/";
const RDFS = "http://www.w3.org/2000/01/rdf-schema#";
const pair = { base: "main", head: "draft" };

// Screenshots are kept at twice the CSS size.
test.use({ deviceScaleFactor: 2 });

interface Item {
  change_id: string;
  entity: { iri: string; type: string };
  change_type: string;
  property: string | null;
  language: string | null;
  origin: string;
  after: { value: string } | null;
  before: { value: string } | null;
  decision: { decision: string; edited_value?: { value: string } | null } | null;
}

async function signIn(page: Page) {
  await page.route("**/api/auth/session", (route) => route.fulfill({
    json: { user: { id: "smoke-editor", name: "smoke-editor" }, accessToken: "smoke", expires: "2099-01-01T00:00:00Z" },
  }));
  await page.route(`${API}/**`, (route) => route.continue({ headers: { ...route.request().headers(), "x-smoke-user": "smoke-editor" } }));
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
  return await response.json() as { total: number; items: Item[]; summary: { pull_request: { number: number; branch: string } | null; by_decision: Record<string, number> } };
}

const reviewUrl = (extra: Record<string, string> = {}) =>
  `/projects/${project()}/editor?${new URLSearchParams({ review: "1", ...pair, ...extra })}`;

async function shot(page: Page, name: string) {
  const dir = process.env.REVIEW_SCREENSHOT_DIR;
  if (!dir) return;
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.screenshot({ path: join(dir, `${name}.png`), animations: "disabled" });
}

const bar = (page: Page) => page.getByRole("region", { name: "Review" });
const progress = (page: Page) => bar(page).getByTestId("review-progress");
const shown = (page: Page) => page.getByTestId("review-shown");
const properties = (page: Page) => page.getByRole("tree", { name: "Changed properties" });
const individuals = (page: Page) => page.getByRole("tree", { name: "Changed individuals" });
const change = (page: Page, name: RegExp) => page.getByRole("group", { name });
const tab = (page: Page, name: "Classes" | "Properties" | "Individuals") => page.getByRole("button", { name, exact: true });

async function openEveryBranch(tree: Locator) {
  const closed = tree.locator('[role="treeitem"][aria-expanded="false"]');
  await expect(tree.getByRole("treeitem").first()).toBeVisible();
  await expect.poll(async () => {
    if (await closed.count()) await closed.first().getByTestId("toggle-chevron").click();
    return (await closed.count()) + (await tree.locator(".animate-pulse").count());
  }, { timeout: 45_000 }).toBe(0);
}

async function open(page: Page, tree: Locator, row: RegExp, heading: string) {
  await tree.getByRole("treeitem", { name: row }).first().click();
  await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
}

/** Every change row states its values in short names; none prints a full IRI. */
async function expectReadable(page: Page) {
  const rows = page.locator("[data-change-id]");
  await expect(rows.first()).toBeVisible();
  for (const text of await rows.allInnerTexts()) expect(text, text).not.toMatch(/https?:\/\//);
}

const accept = (row: Locator) => row.getByRole("button", { name: /^Accept for/ }).click();
const reject = (row: Locator) => row.getByRole("button", { name: /^Reject for/ }).click();

let failures: string[] = [];
test.beforeEach(({ page }) => {
  failures = [];
  page.on("pageerror", (error) => failures.push(error.message));
});
test.afterEach(() => { expect(failures, "uncaught page errors").toEqual([]); });

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  expect(process.env.REVIEW_PROPERTIES_PROJECT_ID, "REVIEW_PROPERTIES_PROJECT_ID").toBeTruthy();
  const fresh = await compare(request, {});
  expect(fresh.total, "the seeded draft").toBe(54);
  expect(fresh.summary.by_decision.undecided, "run against a freshly seeded project").toBe(54);
  expect((await compare(request, { entity_type: "individual" })).total).toBe(15);
});

test("the Properties tab lists changed object, data, and annotation properties with counts", async ({ page }) => {
  await signIn(page);
  await page.goto(reviewUrl());
  await expect(progress(page)).toContainText("0 of 52 decided");
  // The draft touches no class, and the Classes tab says so.
  await expect(page.getByText("This draft changes no classes.")).toBeVisible();

  await tab(page, "Properties").click();
  const tree = properties(page);
  await openEveryBranch(tree);
  for (const name of [
    /^assigned to, added, 4 changes undecided$/,
    /^citation, changed, AI proposal, 1 change undecided$/,
    /^docket number, changed, 2 changes undecided$/,
    /^filed in, changed, 2 changes undecided$/,
    /^governs, changed, AI proposal, 6 changes undecided$/,
    /^has date, 7 changes undecided in this branch$/,
    /^effective date, changed, AI proposal, .*7 changes undecided in this branch$/,
    /^signed on, moved from has date, 1 change undecided$/,
    /^signed on, no longer here, moved to effective date$/,
    /^has participant, 1 change undecided in this branch$/,
    /^has signatory, moved from has party, 1 change undecided$/,
    // has party holds only the old place of has signatory, and says "property", not "class".
    /^has party, no changes here; a property moved out of this branch$/,
    /^has signatory, no longer here, moved to has participant$/,
    /^page count, removed in this draft, 3 changes undecided$/,
    /^related to, changed, 1 change undecided$/,
    /^represents, changed, 1 change undecided$/,
    /^review note, added, 2 changes undecided$/,
    /^supersedes, removed in this draft, 3 changes undecided$/,
    /^termination date, added, 4 changes undecided$/,
  ]) await expect(tree.getByRole("treeitem", { name }).first(), String(name)).toBeVisible();
  // An unchanged property with no changed descendant stays out.
  await expect(tree.getByRole("treeitem", { name: /^represented by/ })).toHaveCount(0);
});

test("an object property shows its changes in words and takes accept, reject, and edit", async ({ page }) => {
  await signIn(page);
  await page.goto(reviewUrl());
  await tab(page, "Properties").click();
  await open(page, properties(page), /^governs,/, "governs");

  // Domain Contract -> Agreement reads as two rows under Domain, in short names.
  const domainAdded = change(page, /^Edge added, rdfs:domain on governs$/);
  const domainRemoved = change(page, /^Edge removed, rdfs:domain on governs$/);
  await expect(domainAdded).toContainText("rdfs:domain");
  await expect(domainAdded).toContainText("Agreement");
  await expect(domainAdded).toContainText("AI");
  await expect(domainRemoved).toContainText("Contract");
  const citation = change(page, /^Annotation added, citation on governs$/);
  await expect(citation).toContainText("UCC § 2-201");
  await expectReadable(page);
  await shot(page, "property-tree-and-detail");

  const german = change(page, /^Label added, German.* on governs$/);
  await accept(german);
  await expect(german).toContainText("Accepted");
  const spanish = change(page, /^Label added, Spanish.* on governs$/);
  await reject(spanish);
  await expect(spanish).toContainText("Rejected");
  const french = change(page, /^Label added, French.* on governs$/);
  await french.getByRole("button", { name: /^Edit / }).click();
  await french.getByRole("textbox", { name: /Proposed value/ }).fill("gouverne");
  await french.getByRole("button", { name: "Save and accept" }).click();
  await expect(french).toContainText("Accepted with edit");
  await accept(domainAdded);
  await expect(domainAdded).toContainText("Accepted");
  await accept(domainRemoved);
  await expect(domainRemoved).toContainText("Accepted");
  // An IRI-valued statement is accept-or-reject only.
  await expect(domainAdded.getByRole("button", { name: /^Edit / })).toHaveCount(0);
  await accept(citation);
  await expect(citation).toContainText("Accepted");
  await expect(progress(page)).toContainText("6 of 52 decided");
  await expect(properties(page).getByRole("treeitem", { name: /^governs, changed, AI proposal, all 6 changes decided: 5 accepted, 1 rejected$/ })).toBeVisible();

  const stored = (await compare(page.request, { entity: `${NS}governs` })).items;
  const label = (language: string) => stored.find((item) => item.language === language)?.decision;
  expect(label("de")?.decision).toBe("accepted");
  expect(label("es")?.decision).toBe("rejected");
  expect(label("fr")?.edited_value?.value).toBe("gouverne");
  expect(stored.filter((item) => item.property === `${RDFS}domain`).map((item) => item.decision?.decision)).toEqual(["accepted", "accepted"]);
});

test("data and annotation properties: range, characteristics, a sub-property move, an addition, and a removal", async ({ page }) => {
  await signIn(page);
  await page.goto(reviewUrl());
  await tab(page, "Properties").click();
  const tree = properties(page);
  await openEveryBranch(tree);

  await open(page, tree, /^effective date,/, "effective date");
  const rangeAdded = change(page, /^Edge added, rdfs:range on effective date$/);
  const rangeRemoved = change(page, /^Edge removed, rdfs:range on effective date$/);
  await expect(rangeAdded).toContainText("xsd:dateTime");
  await expect(rangeRemoved).toContainText("xsd:date");
  const functional = change(page, /^Edge added, rdf:type on effective date$/);
  await expect(functional).toContainText("owl:FunctionalProperty");
  await expectReadable(page);
  await accept(rangeAdded);
  await expect(rangeAdded).toContainText("Accepted");
  await accept(rangeRemoved);
  await expect(rangeRemoved).toContainText("Accepted");
  await reject(functional);
  await expect(functional).toContainText("Rejected");
  await expect(progress(page)).toContainText("9 of 52 decided");

  // A sub-property move is one decision, as a class move is.
  await open(page, tree, /^has signatory, moved from has party/, "has signatory");
  const move = change(page, /^Parent move on has signatory$/);
  await expect(move).toContainText("hasParty");
  await expect(move).toContainText("hasParticipant");
  await accept(move);
  // The API pairs the two parent statements, so the reviewer confirms both together.
  const paired = page.getByRole("dialog").last();
  await expect(paired).toContainText("Also accepts 1 linked change on has signatory.");
  await paired.getByRole("button", { name: /^Accept \d changes?$/ }).click();
  await expect(move).toContainText("Accepted");
  await expect(progress(page)).toContainText("10 of 52 decided");
  await expect(tree.getByRole("treeitem", { name: /^has signatory, moved from has party, all 1 change decided: 1 accepted, 0 rejected$/ })).toBeVisible();

  // Inverse and characteristic changes on object properties.
  await open(page, tree, /^represents,/, "represents");
  const inverse = change(page, /^Edge added, owl:inverseOf on represents$/);
  await expect(inverse).toContainText("representedBy");
  await accept(inverse);
  await expect(inverse).toContainText("Accepted");
  await open(page, tree, /^related to,/, "related to");
  await expect(change(page, /^Edge added, rdf:type on related to$/)).toContainText("owl:SymmetricProperty");

  // An annotation property: a translated label, and a new property.
  await open(page, tree, /^citation,/, "citation");
  const cita = change(page, /^Label added, Spanish.* on citation$/);
  await expect(cita).toContainText("cita");
  await accept(cita);
  await expect(cita).toContainText("Accepted");
  await open(page, tree, /^review note, added/, "review note");
  await expect(change(page, /^Entity added/)).toContainText("New property in this draft");

  // A removed data property.
  await open(page, tree, /^page count, removed in this draft/, "page count");
  const removed = change(page, /^Entity removed/);
  await expect(removed).toContainText("This draft removes the property");
  await expect(progress(page)).toContainText("12 of 52 decided");
});

// Open defect, not specific to properties (a class move says the same): the bar and the tree count a
// move as one decision, and the confirmation for that one decision says "Accept 2 changes?".
// See docs/handoffs/2026-12-04-review-mode-real-api-properties.md, "Open".
test.fixme("accepting one move asks to accept one change, the number the tree and the bar count", async ({ page }) => {
  await signIn(page);
  await page.goto(reviewUrl());
  await tab(page, "Properties").click();
  const tree = properties(page);
  await openEveryBranch(tree);
  await open(page, tree, /^signed on, moved from has date/, "signed on");
  await accept(change(page, /^Parent move on signed on$/));
  await expect(page.getByRole("dialog").last()).toContainText("Accept 1 change?");
});

test("an added property and a removed property take their dependent changes after a counted confirmation", async ({ page }) => {
  await signIn(page);
  await page.goto(reviewUrl());
  await tab(page, "Properties").click();
  const tree = properties(page);
  await openEveryBranch(tree);

  await open(page, tree, /^termination date, added/, "termination date");
  const added = change(page, /^Entity added/);
  await expect(added).toContainText("New property in this draft");
  await expect(change(page, /^Edge added, rdfs:range on termination date$/)).toContainText("xsd:date");
  await reject(added);
  const rejectAll = page.getByRole("dialog").last();
  // The property's own label, domain, and range go with it.
  await expect(rejectAll).toContainText("Reject 4 changes?");
  await expect(rejectAll).toContainText("Also rejects 3 dependent changes on termination date.");
  await rejectAll.getByRole("button", { name: /^Reject 4 changes$/ }).click();
  await expect(tree.getByRole("treeitem", { name: /^termination date, added, all 4 changes decided: 0 accepted, 4 rejected$/ })).toBeVisible();
  await expect(progress(page)).toContainText("16 of 52 decided");

  await open(page, tree, /^page count, removed in this draft/, "page count");
  // Accepting the removal covers the declaration alone; its label and range are separate decisions (see the fixme below).
  for (const name of [/^Entity removed/, /^Label removed, .* on page count$/, /^Edge removed, rdfs:range on page count$/]) {
    await accept(change(page, name));
    await expect(change(page, name)).toContainText("Accepted");
  }
  await expect(tree.getByRole("treeitem", { name: /^page count, removed in this draft, all 3 changes decided: 3 accepted, 0 rejected$/ })).toBeVisible();
  await expect(progress(page)).toContainText("19 of 52 decided");
});

// Open gap in the API's closure, the same for classes: rejecting an added entity takes its own
// statements with it, and accepting a removed entity does not. A pull request made after accepting
// only the removal drops the declaration and keeps the label and range of a property that is gone.
// See docs/handoffs/2026-12-04-review-mode-real-api-properties.md, "Open".
test.fixme("accepting a removed property asks to accept the removal of its remaining statements", async ({ page }) => {
  await signIn(page);
  await page.goto(reviewUrl());
  await tab(page, "Properties").click();
  await open(page, properties(page), /^supersedes, removed in this draft/, "supersedes");
  await accept(change(page, /^Entity removed/));
  const confirm = page.getByRole("dialog").last();
  await expect(confirm).toContainText("Accept 3 changes?");
  await expect(confirm).toContainText("Also accepts 2 dependent changes on supersedes.");
});

test("Previous and Next (J and K) walk property changes on Properties and individual changes on Individuals", async ({ page }) => {
  await signIn(page);
  await page.goto(reviewUrl());
  await tab(page, "Properties").click();
  const tree = properties(page);
  await expect(tree.getByRole("treeitem").first()).toBeVisible();
  const selected = (within: Locator) => within.locator('[role="treeitem"][aria-selected="true"]');
  const current = () => new URL(page.url()).searchParams.get("change");
  const kindOf = async (id: string | null) => (await compare(page.request, {})).items.find((item) => item.change_id === id)?.entity.type;

  // The first undecided change in tree order is on the added object property.
  await page.keyboard.press("j");
  await expect(selected(tree)).toHaveAccessibleName(/^assigned to, added/);
  await expect(page.getByRole("heading", { name: "assigned to", exact: true })).toBeVisible();
  await expect(page).toHaveURL((url) => url.searchParams.has("change"));
  const first = current();
  expect(await kindOf(first)).toBe("object_property");
  await expect(page.locator(`[data-change-id="${first}"]`)).toBeFocused();
  await page.keyboard.press("j");
  await expect(page).toHaveURL((url) => ![null, first].includes(url.searchParams.get("change")));
  // The step has landed once its row holds focus.
  await expect(page.locator(`[data-change-id="${current()}"]`)).toBeFocused();
  await page.keyboard.press("k");
  await expect(page).toHaveURL((url) => url.searchParams.get("change") === first);

  // On Individuals the walk stays among individuals, in the order the list shows them.
  await tab(page, "Individuals").click();
  const list = individuals(page);
  await expect(list.getByRole("treeitem")).toHaveCount(5);
  await page.keyboard.press("j");
  await expect(selected(list)).toHaveAccessibleName(/^Acme Corp, changed/);
  await expect(page.getByRole("heading", { name: "Acme Corp", exact: true })).toBeVisible();
  await expect(page).toHaveURL((url) => url.searchParams.get("change") !== first);
  const person = current();
  expect(await kindOf(person)).toBe("individual");
  await expect(page.locator(`[data-change-id="${person}"]`)).toBeFocused();
  // Acme Corp has three changes; the fourth step lands on Acme lease.
  for (let step = 0; step < 3; step += 1) {
    const before = current();
    await bar(page).getByRole("button", { name: "Next" }).click();
    await expect(page).toHaveURL((url) => url.searchParams.get("change") !== before);
    await expect(page.locator(`[data-change-id="${current()}"]`)).toBeFocused();
  }
  await expect(selected(list)).toHaveAccessibleName(/^Acme lease, changed/);
  expect(await kindOf(current())).toBe("individual");
  await page.keyboard.press("k");
  await expect(selected(list)).toHaveAccessibleName(/^Acme Corp, changed/);
});

test("the Individuals tab lists changed individuals; type and property assertions accept, reject, and edit", async ({ page }) => {
  await signIn(page);
  await page.goto(reviewUrl());
  await tab(page, "Individuals").click();
  const list = individuals(page);
  for (const name of [
    /^Acme Corp, changed, AI proposal, 3 changes undecided$/,
    /^Acme lease, changed, AI proposal, 4 changes undecided$/,
    /^Beta LLC, added, 3 changes undecided$/,
    /^Jane Doe, changed, 2 changes undecided$/,
    /^Old docket, removed in this draft, 3 changes undecided$/,
  ]) await expect(list.getByRole("treeitem", { name }), String(name)).toBeVisible();
  await expect(list.getByRole("treeitem")).toHaveCount(5);

  // Property assertions and annotations on an individual.
  await open(page, list, /^Acme lease,/, "Acme lease");
  const governs = change(page, /^Edge added, governs on Acme lease$/);
  const party = change(page, /^Edge added, hasParty on Acme lease$/);
  const note = change(page, /^Annotation added, English, reviewNote on Acme lease$/);
  const date = change(page, /^Annotation removed, effectiveDate on Acme lease$/);
  await expect(governs).toContainText("SmithVJones");
  await expect(governs).toContainText("AI");
  await expect(party).toContainText("BetaLLC");
  await expect(note).toContainText("Confirm the lease term.");
  await expect(date).toContainText("2024-01-01");
  await expect(date).toContainText("xsd:date");
  await expectReadable(page);
  await shot(page, "individual-tree-and-detail");
  await accept(governs);
  await expect(governs).toContainText("Accepted");
  await reject(party);
  await expect(party).toContainText("Rejected");
  await note.getByRole("button", { name: /^Edit / }).click();
  await note.getByRole("textbox", { name: /Proposed value/ }).fill("Confirm the lease term and renewal.");
  await note.getByRole("button", { name: "Save and accept" }).click();
  // The note uses an annotation property this draft adds, so its declaration comes along.
  const linked = page.getByRole("dialog").last();
  await expect(linked).toContainText("Accept 2 changes?");
  await expect(linked).toContainText("Also accepts 1 linked change on review note.");
  await linked.getByRole("button", { name: /^Accept 2 changes$/ }).click();
  await expect(note).toContainText("Accepted with edit");
  await expect(note).toContainText("Confirm the lease term and renewal.");
  await accept(date);
  await expect(date).toContainText("Accepted");
  await expect(list.getByRole("treeitem", { name: /^Acme lease, changed, AI proposal, all 4 changes decided: 3 accepted, 1 rejected$/ })).toBeVisible();
  await expect(progress(page)).toContainText("24 of 52 decided");

  // A type assertion changed: Person -> Lawyer.
  await open(page, list, /^Jane Doe,/, "Jane Doe");
  const typeAdded = change(page, /^Edge added, rdf:type on Jane Doe$/);
  const typeRemoved = change(page, /^Edge removed, rdf:type on Jane Doe$/);
  await expect(typeAdded).toContainText("Lawyer");
  await expect(typeRemoved).toContainText("Person");
  await expectReadable(page);
  await accept(typeAdded);
  await expect(typeAdded).toContainText("Accepted");
  await accept(typeRemoved);
  await expect(typeRemoved).toContainText("Accepted");

  // Translated labels.
  await open(page, list, /^Acme Corp,/, "Acme Corp");
  const spanish = change(page, /^Label added, Spanish.* on Acme Corp$/);
  await expect(spanish).toContainText("Corporación Acme");
  await accept(spanish);
  await expect(spanish).toContainText("Accepted");
  const french = change(page, /^Label added, French.* on Acme Corp$/);
  await reject(french);
  await expect(french).toContainText("Rejected");
  await expect(progress(page)).toContainText("28 of 52 decided");

  // A removed individual and an added one.
  await open(page, list, /^Old docket, removed in this draft/, "Old docket");
  await expect(change(page, /^Entity removed/)).toContainText("This draft removes the individual");
  for (const name of [/^Entity removed/, /^Label removed, .* on Old docket$/, /^Edge removed, rdf:type on Old docket$/]) {
    await accept(change(page, name));
    await expect(change(page, name)).toContainText("Accepted");
  }
  await expect(list.getByRole("treeitem", { name: /^Old docket, removed in this draft, all 3 changes decided: 3 accepted, 0 rejected$/ })).toBeVisible();
  await open(page, list, /^Beta LLC, added/, "Beta LLC");
  await expect(change(page, /^Entity added/)).toContainText("New individual in this draft");
  await expect(change(page, /^Edge added, rdf:type on Beta LLC$/)).toContainText("Organization");
  await expect(progress(page)).toContainText("31 of 52 decided");

  const stored = (await compare(page.request, { entity_type: "individual" })).items;
  const state = (iri: string, type: string, value?: string) =>
    stored.find((item) => item.entity.iri === NS + iri && item.change_type === type && (!value || (item.after ?? item.before)?.value === value))?.decision;
  expect(state("AcmeLease", "edge_added", `${NS}SmithVJones`)?.decision).toBe("accepted");
  expect(state("AcmeLease", "edge_added", `${NS}BetaLLC`)?.decision).toBe("rejected");
  expect(state("AcmeLease", "annotation_added")?.edited_value?.value).toBe("Confirm the lease term and renewal.");
  expect(state("JaneDoe", "edge_added")?.decision).toBe("accepted");
  expect(state("JaneDoe", "edge_removed")?.decision).toBe("accepted");
  expect(state("OldDocket", "entity_removed")?.decision).toBe("accepted");
  expect(state("BetaLLC", "entity_added")?.decision ?? "undecided").toBe("undecided");
  const declared = (await compare(page.request, { entity: `${NS}reviewNote` })).items.find((item) => item.change_type === "entity_added");
  expect(declared?.decision?.decision).toBe("accepted");
});

test("filters by entity type, language, origin, and change type narrow both tabs", async ({ page }) => {
  await signIn(page);
  await page.goto(reviewUrl());
  await expect(progress(page)).toContainText("31 of 52 decided");
  const filters = page.getByRole("dialog", { name: "Filters" });
  const pick = async (group: string, name: RegExp) => {
    await bar(page).getByRole("button", { name: /^Filters/ }).click();
    await filters.getByRole("group", { name: group }).getByRole("button", { name }).click();
    await page.keyboard.press("Escape");
  };
  const clear = () => bar(page).getByRole("button", { name: "Clear filters" }).click();

  // Entity type: individuals only.
  await pick("Entity type", /^Individuals/);
  await expect(shown(page)).toHaveText("15 of 52 changes shown");
  await tab(page, "Properties").click();
  await expect(page.getByText(/^No changed properties match /)).toBeVisible();
  await tab(page, "Individuals").click();
  await expect(individuals(page).getByRole("treeitem")).toHaveCount(5);
  await clear();
  await expect(shown(page)).toHaveText("All 52 changes shown");

  // Language: German labels sit on one object property, one data property, and one individual.
  await pick("Language", /German|^de\b/i);
  await expect(shown(page)).toHaveText("3 of 52 changes shown");
  await expect(individuals(page).getByRole("treeitem")).toHaveCount(1);
  await expect(individuals(page).getByRole("treeitem", { name: /^Acme Corp, changed, 1 change undecided$/ })).toBeVisible();
  await tab(page, "Properties").click();
  await openEveryBranch(properties(page));
  await expect(properties(page).getByRole("treeitem", { name: /^governs, changed, all 1 change decided: 1 accepted, 0 rejected$/ })).toBeVisible();
  await expect(properties(page).getByRole("treeitem", { name: /^effective date, changed, AI proposal, 1 change undecided$/ })).toBeVisible();
  await expect(properties(page).getByRole("treeitem", { name: /^filed in/ })).toHaveCount(0);

  // Origin on top: the German AI proposal is the data property's.
  await pick("Origin", /^AI \d+$/);
  await expect(page).toHaveURL((url) => url.searchParams.get("language") === "de" && url.searchParams.get("origin") === "ai");
  await expect(shown(page)).toHaveText("1 of 52 changes shown");
  await expect(properties(page).getByRole("treeitem", { name: /^governs/ })).toHaveCount(0);
  await tab(page, "Individuals").click();
  await expect(page.getByText(/^No changed individuals match /)).toBeVisible();
  await clear();

  // Change type: removed entities are two properties and one individual.
  await pick("Change type", /^Entity removed/);
  await expect(shown(page)).toHaveText("3 of 52 changes shown");
  await expect(individuals(page).getByRole("treeitem")).toHaveCount(1);
  await expect(individuals(page).getByRole("treeitem", { name: /^Old docket, removed in this draft/ })).toBeVisible();
  await tab(page, "Properties").click();
  await expect(properties(page).getByRole("treeitem")).toHaveCount(2);
  await expect(properties(page).getByRole("treeitem", { name: /^supersedes, removed in this draft, 1 change undecided$/ })).toBeVisible();
  await clear();
  await expect(shown(page)).toHaveText("All 52 changes shown");
});

test("the graph says it draws classes when a property or an individual is selected, and shows that entity's changes", async ({ page }) => {
  await signIn(page);
  await page.goto(reviewUrl({ view: "graph" }));
  await expect(progress(page)).toContainText("31 of 52 decided");
  const canvas = page.getByTestId("graph-pane");
  const detail = page.getByTestId("review-graph-detail");

  await tab(page, "Properties").click();
  await expect(canvas.getByRole("heading", { name: "Graph draws classes" })).toBeVisible();
  await expect(canvas).toContainText("Select a property in the list to see its changes here, or open Classes to draw a class.");
  await properties(page).getByRole("treeitem", { name: /^governs,/ }).click();
  await expect(canvas).toContainText("governs is a property, so it has no class graph. Its changes show beside this pane.");
  await expect(canvas).not.toContainText(/failed|error/i);
  await expect(page.getByRole("region", { name: "Changes on governs" })).toBeVisible();
  await expect(detail.getByRole("heading", { name: "governs", exact: true })).toBeVisible();
  const spanish = detail.getByRole("group", { name: /^Label added, Spanish.* on governs$/ });
  await expect(spanish).toContainText("Rejected");
  // A decision made beside the graph lands as it does in Tree.
  await accept(spanish);
  await expect(spanish).toContainText("Accepted");
  await reject(spanish);
  await expect(spanish).toContainText("Rejected");
  await shot(page, "graph-focused-on-property");

  await tab(page, "Individuals").click();
  await individuals(page).getByRole("treeitem", { name: /^Acme lease,/ }).click();
  await expect(canvas.getByRole("heading", { name: "Graph draws classes" })).toBeVisible();
  await expect(canvas).toContainText("AcmeLease is an individual, so it has no class graph.");
  await expect(detail.getByRole("heading", { name: "Acme lease", exact: true })).toBeVisible();
  await expect(detail.getByRole("group", { name: /^Edge added, governs on Acme lease$/ })).toContainText("Accepted");
  await shot(page, "graph-focused-on-individual");

  // Classes keeps its own prompt.
  await tab(page, "Classes").click();
  await expect(canvas.getByRole("heading", { name: "Pick a class" })).toBeVisible();
});

test("Create pull request yields a branch that differs from base by exactly the accepted property and individual changes", async ({ page }) => {
  await signIn(page);
  await page.goto(reviewUrl());
  await expect(progress(page)).toContainText("31 of 52 decided");
  const accepted = (await compare(page.request, { decision: "accepted" })).items;
  const kinds = new Set(accepted.map((item) => item.entity.type));
  for (const kind of ["object_property", "datatype_property", "annotation_property", "individual"]) expect(kinds, kind).toContain(kind);

  await bar(page).getByRole("button", { name: "Create pull request" }).click();
  const confirm = page.getByRole("dialog", { name: "Create pull request?" });
  await expect(confirm).toContainText(/The pull request holds \d+ accepted changes\./);
  await confirm.getByRole("button", { name: "Create pull request" }).click();
  await expect(bar(page).getByRole("link", { name: /^Pull request #\d+ opened$/ })).toBeVisible();

  // Through the API: the review branch against base holds the accepted changes and nothing else.
  const pullRequest = (await compare(page.request, {})).summary.pull_request;
  expect(pullRequest?.branch).toBeTruthy();
  const applied = (await compare(page.request, { head: pullRequest!.branch })).items;
  const key = (item: Item, value = item.after?.value ?? item.before?.value ?? "") =>
    [item.entity.iri, item.change_type, item.property, item.language, value].join(" | ");
  const expected = accepted.map((item) => key(item, item.decision?.edited_value?.value ?? undefined)).sort();
  expect(applied.map((item) => key(item)).sort()).toEqual(expected);
  expect(expected).toContain(`${NS}governs | label_added | ${RDFS}label | fr | gouverne`);
  expect(expected).toContain(`${NS}governs | edge_added | ${RDFS}domain |  | ${NS}Agreement`);
  expect(expected).toContain(`${NS}AcmeLease | edge_added | ${NS}governs |  | ${NS}SmithVJones`);
  expect(expected).toContain(`${NS}OldDocket | entity_removed | http://www.w3.org/1999/02/22-rdf-syntax-ns#type |  | http://www.w3.org/2002/07/owl#NamedIndividual`);

  // From the repository itself, when this run can reach it: parse nothing, read the statements.
  const repos = process.env.GIT_REPOS_BASE_PATH;
  test.info().annotations.push({ type: "git check", description: repos ? "ran" : "GIT_REPOS_BASE_PATH is not set; the API check above stands alone" });
  if (!repos) return;
  const read = (ref: string) => execFileSync("git", ["-C", join(repos, `${project()}.git`), "show", `${ref}:ontology.ttl`], { encoding: "utf8" });
  const base = read("main");
  const branch = read(pullRequest!.branch);
  // Accepted: the edited French label, the German label, the new domain, the type change, the assertion.
  for (const text of ['"gouverne"@fr', '"regelt"@de', '"cita"@es', '"Corporación Acme"@es', '"Confirm the lease term and renewal."@en', "owl:inverseOf", "xsd:dateTime"]) {
    expect(branch, text).toContain(text);
    expect(base, text).not.toContain(text);
  }
  // Rejected or undecided: none of it reaches the branch.
  for (const text of ['"rige"@es', '"Société Acme"@fr', "terminationDate", "BetaLLC", "FunctionalProperty", "assignedTo", '"Confirm the lease term."@en']) expect(branch, text).not.toContain(text);
  // Removed with acceptance: gone from the branch, present on base.
  for (const text of ["pageCount", "OldDocket"]) {
    expect(base, text).toContain(text);
    expect(branch, text).not.toContain(text);
  }
});
