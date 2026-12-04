import { describe, expect, it } from "vitest";
import type { CompareBackend, ComparePair, CompareResponse } from "@/lib/api/compare";
import { ApiError } from "@/lib/api/client";
import { changeId } from "@/lib/compare/changeId";
import { createFixtureBackend, demoBackend, isCompareDemoProject } from "@/lib/compare/fixtureBackend";
import { COMPARE_DEMO_BASE, COMPARE_DEMO_HEAD, buildDemoItems, buildLargeItems } from "@/lib/compare/fixtures";

const refs = { base: COMPARE_DEMO_BASE, head: COMPARE_DEMO_HEAD };
const pairOf = (response: CompareResponse): ComparePair => ({
  base: response.base, head: response.head, base_sha: response.base_sha, head_sha: response.head_sha,
});

function demo(): CompareBackend {
  return createFixtureBackend({ items: buildDemoItems() });
}

describe("changeId", () => {
  it("is stable for the same inputs and differs when any part changes", () => {
    const id = changeId("https://folio.example/Lease", "label_added", "rdfs:label", "es", "Arrendamiento");
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(changeId("https://folio.example/Lease", "label_added", "rdfs:label", "es", "Arrendamiento")).toBe(id);
    expect(changeId("https://folio.example/Lease", "label_added", "rdfs:label", "fr", "Arrendamiento")).not.toBe(id);
  });
});

describe("demo fixture", () => {
  it("covers translations in three languages, added edges, and new entities", () => {
    const items = buildDemoItems();
    const languages = new Set(items.filter((item) => item.change_type === "label_added").map((item) => item.language));
    expect([...languages]).toEqual(expect.arrayContaining(["es", "fr", "de"]));
    expect(items.some((item) => item.change_type === "edge_added")).toBe(true);
    expect(items.some((item) => item.change_type === "entity_added")).toBe(true);
    expect(items.some((item) => item.origin === "human")).toBe(true);
    expect(new Set(items.map((item) => item.change_id)).size).toBe(items.length);
  });

  it("serves the demo only outside production builds", () => {
    expect(isCompareDemoProject("compare-demo")).toBe(true);
    expect(isCompareDemoProject("project-1")).toBe(false);
    expect(demoBackend("compare-demo")).toBe(demoBackend("compare-demo"));
  });
});

describe("fixture backend", () => {
  it("pages with an opaque cursor and keeps change IDs stable across calls", async () => {
    const backend = demo();
    const first = await backend.compare({ ...refs, limit: 10 });
    const again = await backend.compare({ ...refs, limit: 10 });
    expect(first.items.map((item) => item.change_id)).toEqual(again.items.map((item) => item.change_id));
    expect(first.next_cursor).toBeTruthy();
    await expect(backend.compare({ ...refs, cursor: first.next_cursor!, language: ["es"] })).rejects.toMatchObject({ status: 422 });
    const second = await backend.compare({ ...refs, limit: 10, cursor: first.next_cursor! });
    expect(second.items[0].change_id).not.toBe(first.items[0].change_id);
    expect(first.total).toBe(first.summary.total_changes);
  });

  it("expires a decision-filtered cursor when membership shifts, while preserving an unfiltered cursor", async () => {
    const backend = demo();
    const query = { ...refs, limit: 1, decision: ["undecided" as const] };
    const first = await backend.compare(query);
    const unfiltered = await backend.compare({ ...refs, limit: 1 });
    await backend.setDecisions(pairOf(first), [{ change_id: first.items[0].change_id, decision: "accepted" }]);
    await expect(backend.compare({ ...query, cursor: first.next_cursor! })).rejects.toMatchObject({
      status: 409, detail: "The matching changes shifted since the first page; restart from the first page.",
    });
    const next = await backend.compare({ ...refs, limit: 1, cursor: unfiltered.next_cursor! });
    expect(next.items[0].change_id).not.toBe(unfiltered.items[0].change_id);
  });

  it("filters by language, change type, origin, and decision while the summary covers the whole compare", async () => {
    const backend = demo();
    const spanish = await backend.compare({ ...refs, language: ["es"], change_type: ["label_added"] });
    expect(spanish.items.every((item) => item.language === "es" && item.change_type === "label_added")).toBe(true);
    expect(spanish.total).toBe(spanish.items.length);
    expect(spanish.summary.total_changes).toBeGreaterThan(spanish.total);
    const human = await backend.compare({ ...refs, origin: ["human"] });
    expect(human.items.every((item) => item.origin === "human")).toBe(true);
  });

  it("records a decision, lists stored marks and restores them to pending", async () => {
    const backend = demo();
    const loaded = await backend.compare(refs);
    const target = loaded.items[0];
    const result = await backend.setDecisions(pairOf(loaded), [{ change_id: target.change_id, decision: "accepted", edited_value: null }]);
    expect(result).toEqual({ updated: 1 });
    expect((await backend.listDecisions(loaded)).items).toMatchObject([{ change_id: target.change_id, decision: "accepted", stale: false, orphaned: false }]);
    const accepted = await backend.compare({ ...refs, decision: ["accepted"] });
    expect(accepted.items.map((item) => item.change_id)).toEqual([target.change_id]);

    await backend.setDecisions(pairOf(loaded), [{ change_id: target.change_id, decision: "pending" }]);
    expect((await backend.compare(refs)).summary.by_decision).toMatchObject({ pending: 1 });
    expect((await backend.compare({ ...refs, decision: ["accepted"] })).total).toBe(0);
  });

  it("pages decision marks using the last change ID as the exclusive cursor", async () => {
    const backend = demo();
    const first = await backend.compare(refs);
    await backend.setDecisions(pairOf(first), first.items.slice(0, 3).map(({ change_id }) => ({ change_id, decision: "accepted" })));
    const ordered = first.items.slice(0, 3).map(({ change_id }) => change_id).sort();
    const marks = await backend.listDecisions({ ...refs, limit: 2 });
    expect(marks.items.map(({ change_id }) => change_id)).toEqual(ordered.slice(0, 2));
    expect(marks.next_cursor).toBe(ordered[1]);
    const tail = await backend.listDecisions({ ...refs, limit: 2, cursor: marks.next_cursor! });
    expect(tail.items.map(({ change_id }) => change_id)).toEqual(ordered.slice(2));
    expect(tail.next_cursor).toBeNull();
  });

  it("stores an accepted literal edit separately without changing statement origin", async () => {
    const backend = demo();
    const loaded = await backend.compare({ ...refs, origin: ["ai"], change_type: ["label_added"] });
    const target = loaded.items[0];
    await expect(backend.setDecisions(pairOf(loaded), [{ change_id: target.change_id, decision: "rejected", edited_value: "Nuevo" }])).rejects.toMatchObject({ status: 422 });
    await backend.setDecisions(pairOf(loaded), [{ change_id: target.change_id, decision: "accepted", edited_value: "Nuevo" }]);
    const edited = (await backend.compare({ ...refs, decision: ["accepted"] })).items;
    expect(edited).toHaveLength(1);
    expect(edited[0]).toMatchObject({ change_id: target.change_id, after: target.after, decision: { decision: "accepted", edited_value: { ...target.after, value: "Nuevo" }, stale: false }, origin: "ai" });
  });

  it("applies a bulk decision to every change matching the filter, not just the loaded page", async () => {
    const backend = demo();
    const loaded = await backend.compare({ ...refs, limit: 1 });
    const result = await backend.setDecisionsByFilter(pairOf(loaded), "accepted", { language: ["es"] });
    const spanish = await backend.compare({ ...refs, language: ["es"] });
    expect(result).toEqual({ updated: spanish.total });
    expect(spanish.items.every((item) => item.decision?.decision === "accepted")).toBe(true);
    const again = await backend.setDecisionsByFilter(pairOf(loaded), "accepted", { language: ["es"] });
    expect(again.updated).toBe(spanish.total);
  });

  it("rejects apply when an accepted change needs a new entity that was not accepted", async () => {
    const backend = demo();
    const loaded = await backend.compare(refs);
    const target = loaded.items.find((item) => item.entity.label === "Rent escalation clause" && item.language === "es")!;
    const added = loaded.items.find((item) => item.entity.iri === target.entity.iri && item.change_type === "entity_added")!;
    expect(target.depends_on).toBe(added.change_id);
    await backend.setDecisions(pairOf(loaded), [{ change_id: target.change_id, decision: "accepted" }]);
    await expect(backend.createPullRequest(pairOf(loaded), "Title")).rejects.toMatchObject({
      status: 422, detail: { missing_entity_changes: [added.change_id] },
    });
  });

  it("refuses decisions against a head that moved", async () => {
    const backend = demo();
    const loaded = await backend.compare(refs);
    const stale = { ...pairOf(loaded), head_sha: "0".repeat(40) };
    await expect(backend.setDecisions(stale, [{ change_id: loaded.items[0].change_id, decision: "pending" }])).rejects.toMatchObject({ status: 409 });
    await expect(backend.setDecisions(pairOf(loaded), [{ change_id: "deadbeef", decision: "accepted", edited_value: null }]))
      .rejects.toBeInstanceOf(ApiError);
  });

  it("returns AI revisions as new undecided proposals in a new batch and moves the head", async () => {
    const backend = demo();
    const loaded = await backend.compare({ ...refs, language: ["es"], change_type: ["label_added"] });
    const lease = loaded.items.find((item) => item.entity.label === "Lease")!;
    await backend.setDecisions(pairOf(loaded), [{ change_id: lease.change_id, decision: "rejected", edited_value: null }]);
    const result = await backend.requestRevision!(pairOf(loaded), [lease.change_id], "Use the full legal term.");
    expect(result.batch_id).toBe("revise-1");
    expect(result.replaced_change_ids).toEqual([lease.change_id]);
    expect(result.items[0]).toMatchObject({ after: { kind: "literal", value: "Contrato de arrendamiento", language: "es", datatype: null }, origin: "ai", batch_id: "revise-1", decision: null });
    expect(result.head_sha).not.toBe(loaded.head_sha);

    const after = await backend.compare(refs);
    expect(after.items.some((item) => item.change_id === lease.change_id)).toBe(false);
    expect(after.items.some((item) => item.change_id === result.items[0].change_id)).toBe(true);
    expect(after.summary.total_changes).toBe(loaded.summary.total_changes);
    await expect(backend.setDecisions(pairOf(loaded), [{ change_id: lease.change_id, decision: "pending" }])).rejects.toMatchObject({ status: 409 });
  });

  it("creates a pull request only when changes are accepted", async () => {
    const backend = demo();
    const loaded = await backend.compare(refs);
    await expect(backend.createPullRequest(pairOf(loaded), "Title")).rejects.toMatchObject({ status: 422 });
    await backend.setDecisionsByFilter(pairOf(loaded), "accepted", { language: ["fr"] });
    const pr = await backend.createPullRequest(pairOf(loaded), "Title");
    expect(pr.applied).toBe((await backend.compare({ ...refs, language: ["fr"] })).total);
    expect(pr).toMatchObject({ pull_request_number: 41, pull_request_id: expect.any(String), commit_sha: expect.stringMatching(/^[0-9a-f]{40}$/) });
  });

  it("rejects apply if the current marks contain an acceptance from a previous snapshot", async () => {
    const backend = demo();
    const first = await backend.compare(refs);
    const accepted = first.items.find((item) => item.entity.label === "Contract" && item.language === "es")!;
    const target = first.items.find((item) => item.entity.label === "Lease" && item.language === "es")!;
    await backend.setDecisions(first, [{ change_id: accepted.change_id, decision: "accepted" }]);
    await backend.requestRevision!(first, [target.change_id], "Refine");
    const next = await backend.compare(refs);
    await expect(backend.createPullRequest(pairOf(next), "Title")).rejects.toMatchObject({
      status: 409, detail: "The compared refs moved since some changes were accepted. Review those changes again.",
    });
  });

  it("holds 50,000 changes and pages them without loading the whole set", async () => {
    const items = buildLargeItems();
    expect(items).toHaveLength(50_000);
    const backend = createFixtureBackend({ items, base: "main", head: "draft" });
    const started = performance.now();
    const first = await backend.compare({ base: "main", head: "draft", limit: 100 });
    const filtered = await backend.compare({ base: "main", head: "draft", language: ["es"], limit: 100 });
    // Two full scans of 50,000 in-memory rows; generous for slow CI machines.
    expect(performance.now() - started).toBeLessThan(5_000);
    expect(first.items).toHaveLength(100);
    expect(first.summary.total_changes).toBe(50_000);
    expect(first.summary.entities_changed).toBe(10_000);
    expect(filtered.total).toBeGreaterThan(0);
    expect(filtered.total).toBeLessThan(50_000);
  });
});
