import { test, expect } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { selectedEntityShareButton } from "../fixtures/share";
import { choosePreview, entity, filePath, installFixtures, ns, projectId } from "./ow4-fixtures";

const evidenceDir = process.env.OW4_UI_EVIDENCE_DIR || "docs/plans/evidence/ow-12";

test("entity preview follows selections, preserves source edits and captures light/dark page evidence", async ({ page, context }) => {
  const { writes, unexpected } = await installFixtures(context);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(`/projects/${projectId}/editor`);
  await entity(page, "Person").click();
  await expect(page.getByRole("tab", { name: "Detail", exact: true })).toHaveAttribute("aria-selected", "true");
  await choosePreview(page);
  const excerpts = page.getByLabel("Source excerpts");
  await expect(excerpts).toContainText(":Person a owl:Class");
  await expect(entity(page, "Person")).toBeVisible();

  await page.getByRole("button", { name: "Properties", exact: true }).click();
  await expect(page.getByText("Select an entity in the tree to inspect its source.")).toBeVisible();
  await entity(page, "hasGuide").click();
  await expect(excerpts).toContainText(`# File: ${filePath}, line 8`);
  await expect(excerpts).toContainText(":hasGuide a owl:ObjectProperty");
  await expect(excerpts).not.toContainText(":Person a owl:Class");
  await page.getByRole("button", { name: "Copy snippet", exact: true }).click();
  await expect(page.getByText("Snippet copied", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await excerpts.textContent());

  await page.getByRole("button", { name: "Individuals", exact: true }).click();
  await entity(page, "alice").click();
  await expect(excerpts).toContainText(":alice a owl:NamedIndividual, :Person");
  await expect(excerpts).not.toContainText(":hasGuide a owl:ObjectProperty");
  await expect(entity(page, "alice")).toBeVisible();
  await mkdir(evidenceDir, { recursive: true });
  await page.screenshot({ path: `${evidenceDir}/editor-entity-source-preview-acceptance.png`, fullPage: true, animations: "disabled" });
  await page.getByRole("group", { name: "Theme", exact: true }).getByRole("button", { name: "Dark", exact: true }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.screenshot({ path: `${evidenceDir}/editor-entity-source-preview-acceptance-dark.png`, fullPage: true, animations: "disabled" });

  await page.getByRole("button", { name: "Open full source", exact: true }).click();
  const editor = page.locator(".monaco-editor textarea").first();
  await expect(editor).toBeVisible();
  await page.locator(".monaco-editor .view-lines").first().click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText('\n:alice rdfs:comment "Unsaved source note" .\n');
  await page.getByRole("button", { name: "Tree", exact: true }).click();
  await expect(excerpts).toContainText('rdfs:comment "Unsaved source note"');
  await expect(page.getByRole("tab", { name: "Entity source", exact: true })).toHaveAttribute("aria-selected", "true");

  await page.setViewportSize({ width: 768, height: 900 });
  const panel = page.getByRole("region", { name: "Entity source preview" });
  const bounds = await panel.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(768);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await expect(page.getByRole("button", { name: "Open full source", exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 1000 });

  // Existing entry points still render their real surfaces.
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await expect(page.locator(".monaco-editor .view-lines")).toContainText("Unsaved source note");
  await page.getByRole("button", { name: "Tree", exact: true }).click();
  await page.getByRole("button", { name: "Classes", exact: true }).click();
  await entity(page, "Person").click();
  await page.getByRole("button", { name: "Graph", exact: true }).click();
  await expect(page.getByRole("heading", { name: "No connections yet", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Tree", exact: true }).click();
  await page.getByRole("group", { name: "Editor mode", exact: true }).getByRole("button", { name: "Standard", exact: true }).click();
  await expect(entity(page, "Person")).toBeVisible();
  expect(writes, "Preview and unsaved source navigation must not write to the API").toEqual([]);
  expect(unexpected, "Every API read has an explicit synthetic contract").toEqual([]);
});

test("the selected entity Share control copies its permalink", async ({ page, context }) => {
  await installFixtures(context);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(`/projects/${projectId}/editor`);
  await entity(page, "Person").click();
  const share = selectedEntityShareButton(page, "Person");
  await expect(share).toBeVisible();
  await share.click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(
    `${new URL(page.url()).origin}/projects/${projectId}?classIri=${encodeURIComponent(ns + "Person")}`,
  );
});

test("Graph announces a failed request and recovers on Retry", async ({ page, context }) => {
  await installFixtures(context);
  let releaseRequest!: () => void;
  const pending = new Promise<void>(resolve => { releaseRequest = resolve; });
  let graphRequests = 0;
  const person = { id: ns + "Person", iri: ns + "Person", label: "Person", node_type: "focus" };
  const child = { id: ns + "Visitor", iri: ns + "Visitor", label: "Visitor", node_type: "class" };

  await context.route(/\/ontology\/classes\/graph(?:\?|$)/, async route => {
    if (route.request().method() !== "GET") return route.fallback();
    const requestUrl = new URL(route.request().url());
    expect(requestUrl.searchParams.get("class_iri")).toBe(person.iri);
    const headers = { "Access-Control-Allow-Origin": "*" };
    graphRequests++;
    if (graphRequests === 1) {
      await pending;
      return route.fulfill({ status: 500, json: { detail: "Unavailable" }, headers });
    }
    return route.fulfill({ headers, json: {
      focus_iri: person.iri,
      focus_label: person.label,
      nodes: [person, child],
      edges: [{ id: "visitor", source: person.id, target: child.id, edge_type: "subClassOf" }],
    } });
  });

  await page.goto(`/projects/${projectId}/editor`);
  await entity(page, "Person").click();
  await page.getByRole("button", { name: "Graph", exact: true }).click();
  try {
    await expect(page.getByRole("status").filter({ hasText: "Loading graph…" })).toBeVisible();
  } finally {
    releaseRequest();
  }
  await expect(page.getByRole("alert").filter({ hasText: "Could not load the relationship graph." })).toBeVisible();
  await expect(page.getByText("0 nodes, 0 edges", { exact: true })).toHaveCount(0);
  const retry = page.getByRole("button", { name: "Retry", exact: true });
  await retry.focus();
  await expect(retry).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Visitor", exact: true })).toBeVisible();
  expect(graphRequests).toBe(2);
});
