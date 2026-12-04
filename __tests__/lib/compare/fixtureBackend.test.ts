import { describe, expect, it } from "vitest";
import type { CompareItem, ComparePair, CompareResponse } from "@/lib/api/compare";
import { ApiError } from "@/lib/api/client";
import { changeId } from "@/lib/compare/changeId";
import { createFixtureBackend, demoBackend, isCompareDemoProject, type FixtureBackend } from "@/lib/compare/fixtureBackend";
import { COMPARE_DEMO_BASE, COMPARE_DEMO_HEAD, buildDemoHierarchy, buildDemoItems, buildLargeItems, type FixtureNode } from "@/lib/compare/fixtures";

const refs = { base: COMPARE_DEMO_BASE, head: COMPARE_DEMO_HEAD };
const pairOf = (response: CompareResponse): ComparePair => ({
  base: response.base, head: response.head, base_sha: response.base_sha, head_sha: response.head_sha,
});

function demo(): FixtureBackend {
  return createFixtureBackend({ items: buildDemoItems(), hierarchy: buildDemoHierarchy() });
}

const NS = "https://folio.example/";
const find = (items: CompareItem[], label: string, type: string, language?: string) =>
  items.find((item) => item.entity.label === label && item.change_type === type && (language === undefined || item.language === language))!;
async function all(backend: FixtureBackend) {
  const loaded = await backend.compare({ ...refs, limit: 500 });
  return { loaded, pair: pairOf(loaded), items: loaded.items };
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
    expect(result).toEqual({ updated: 1, closure_applied: 0 });
    expect((await backend.listDecisions(loaded)).items).toMatchObject([{ change_id: target.change_id, decision: "accepted", state: "current", orphaned: false }]);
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
    expect(edited[0]).toMatchObject({ change_id: target.change_id, after: target.after, decision: { decision: "accepted", edited_value: { ...target.after, value: "Nuevo" }, state: "current" }, origin: "ai" });
  });

  it("applies a bulk decision to every change matching the filter, not just the loaded page", async () => {
    const backend = demo();
    const loaded = await backend.compare({ ...refs, limit: 1 });
    const result = await backend.setDecisionsByFilter(pairOf(loaded), "accepted", { language: ["es"] });
    const spanish = await backend.compare({ ...refs, language: ["es"] });
    expect(result).toEqual({ updated: spanish.total, closure_applied: 0 });
    expect(spanish.items.every((item) => item.decision?.decision === "accepted")).toBe(true);
    const again = await backend.setDecisionsByFilter(pairOf(loaded), "accepted", { language: ["es"] });
    expect(again.updated).toBe(0);
  });

  it("accepts the added class a change needs in the same write", async () => {
    const backend = demo();
    const { pair, items } = await all(backend);
    const target = find(items, "Rent escalation clause", "label_added", "de");
    const added = find(items, "Rent escalation clause", "entity_added");
    expect(target.depends_on).toBe(added.change_id);
    expect(await backend.setDecisions(pair, [{ change_id: target.change_id, decision: "accepted" }])).toEqual({ updated: 2, closure_applied: 1 });
    expect(await backend.createPullRequest(pair, "Title")).toMatchObject({ applied: 2, already_existed: false });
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

  it("keeps an acceptance current when another change moves the head, and reuses the open pull request", async () => {
    const backend = demo();
    const { pair, items } = await all(backend);
    await backend.setDecisions(pair, [{ change_id: find(items, "Contract", "label_added", "es").change_id, decision: "accepted" }]);
    await backend.requestRevision(pair, [find(items, "Lease", "label_added", "es").change_id], "Refine");
    const next = await backend.compare(refs);
    expect(next.summary.pull_request).toBeNull();
    expect(await backend.createPullRequest(pairOf(next), "Title")).toMatchObject({ applied: 1, pull_request_number: 41, already_existed: false });
    expect((await backend.compare(refs)).summary.pull_request).toMatchObject({ number: 41, status: "open" });
    expect(await backend.createPullRequest(pairOf(next), "Title")).toMatchObject({ pull_request_number: 41, already_existed: true });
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

describe("fixture backend review contracts", () => {
  it("lists one pruned level with roll-up counts and hides unchanged branches (AE1)", async () => {
    const backend = demo();
    const roots = await backend.tree(refs);
    expect(roots.nodes.map((node) => node.label)).toEqual(["Legal concept"]);
    const level = await backend.tree({ ...refs, parent: `${NS}LegalConcept`, language: ["de"] });
    expect(level.nodes.map((node) => node.label)).toEqual(["Agreement", "Dispute resolution", "Legal source", "Party", "Property interest"]);
    expect(level.nodes.find((node) => node.label === "Party")!.counts).toEqual({ matching: 2, undecided: 2, accepted: 0, rejected: 0, ai: 2, self_matching: 0, self_undecided: 0, self_accepted: 0, self_rejected: 0, self_ai: 0, needs_parent: 0, self_needs_parent: 0 });
    expect(roots.unplaced).toEqual({ matching: 0, undecided: 0 });
    expect(level.unplaced).toBeUndefined();
    await expect(backend.tree({ ...refs, parent: `${NS}Nowhere` })).rejects.toMatchObject({ status: 404 });
  });

  it("counts a class with two parents once at the shared ancestor", async () => {
    const backend = demo();
    const { loaded } = await all(backend);
    const root = (await backend.tree(refs)).nodes[0];
    const classChanges = loaded.items.filter((item) => item.entity.type === "class").length;
    // The move's two parent changes count as one decision.
    expect(root.counts.matching).toBe(classChanges - 1);
    const level = await backend.tree({ ...refs, parent: `${NS}LegalConcept` });
    const agreement = level.nodes.find((node) => node.label === "Agreement")!;
    const property = level.nodes.find((node) => node.label === "Property interest")!;
    // Lease and its added child sit under both branches, so the branch counts overlap.
    expect(agreement.counts.matching + property.counts.matching).toBeGreaterThan(root.counts.matching - 20);
    const lease = (await backend.tree({ ...refs, parent: `${NS}PropertyInterest` })).nodes;
    expect(lease).toMatchObject([{ label: "Lease", status: "changed", has_children: true }]);
    expect(property.counts.matching).toBe(lease[0].counts.matching);
  });

  it("counts a move at its new parent, leaves a zero-count ghost at the old one, and a removal under its base parent (AE2)", async () => {
    const backend = demo();
    const payment = (await backend.tree({ ...refs, parent: `${NS}Payment` })).nodes;
    expect(payment).toMatchObject([
      { label: "Late payment fee", status: "removed", counts: { matching: 1 } },
      { label: "Security deposit", status: "moved_from", moved_to: [`${NS}Contract`], has_children: false, counts: { matching: 0, self_matching: 0 } },
    ]);
    const contract = (await backend.tree({ ...refs, parent: `${NS}Contract` })).nodes;
    const moved = contract.find((node) => node.label === "Security deposit")!;
    expect(moved).toMatchObject({ status: "moved", moved_from: [`${NS}Payment`] });
    expect(moved.counts).toMatchObject({ self_matching: 4, self_undecided: 4 });

    const old = await backend.compare({ ...refs, subtree: `${NS}Payment` });
    expect(old.items.map((item) => item.change_type).sort()).toEqual(["entity_removed", "parent_added", "parent_removed"]);
    // The contract: a move's parent changes match when the moved entity is in scope, as well as at the old parent.
    const fresh = await backend.compare({ ...refs, subtree: `${NS}SecurityDeposit` });
    expect([...new Set(fresh.items.map((item) => item.change_type))].sort()).toEqual(["label_added", "parent_added", "parent_removed"]);
    expect((await backend.compare({ ...refs, subtree: `${NS}Nowhere` })).total).toBe(0);
  });

  it("filters by entity and binds cursors to the subtree", async () => {
    const backend = demo();
    const two = await backend.compare({ ...refs, entity: [`${NS}Tenant`, `${NS}Landlord`] });
    expect(new Set(two.items.map((item) => item.entity.label))).toEqual(new Set(["Tenant", "Landlord"]));
    const first = await backend.compare({ ...refs, subtree: `${NS}Agreement`, limit: 2 });
    await expect(backend.compare({ ...refs, subtree: `${NS}Party`, cursor: first.next_cursor! })).rejects.toMatchObject({ status: 422 });
  });

  it("drops a branch's undecided count to zero once every change is decided", async () => {
    const backend = demo();
    const { pair } = await all(backend);
    await backend.setDecisionsByFilter(pair, "accepted", { subtree: `${NS}Party` });
    const party = (await backend.tree({ ...refs, parent: `${NS}LegalConcept` })).nodes.find((node) => node.label === "Party")!;
    expect(party.counts).toMatchObject({ matching: 8, undecided: 0 });
    expect((await backend.tree({ ...refs, parent: `${NS}LegalConcept`, decision: ["undecided"] })).nodes.some((node) => node.label === "Party")).toBe(false);
  });

  it("lists properties under their own kind and counts anonymous axioms as unplaced", async () => {
    const axiom: CompareItem = {
      ...buildDemoItems()[0], change_id: "a".repeat(32), change_type: "axiom_added", language: null,
      entity: { iri: "_:b0", type: null, label: "" },
    };
    const backend = createFixtureBackend({ items: [...buildDemoItems(), axiom], hierarchy: buildDemoHierarchy() });
    const properties = await backend.tree({ ...refs, kind: "property" });
    expect(properties.nodes).toMatchObject([{ label: "has party", status: "changed", counts: { matching: 2 } }]);
    expect(properties.unplaced).toEqual({ matching: 1, undecided: 1 });
  });

  it("locates every path to a class with two parents", async () => {
    const backend = demo();
    expect((await backend.locate({ ...refs, entity: `${NS}Lease` })).paths).toEqual([
      [`${NS}LegalConcept`, `${NS}Agreement`, `${NS}Contract`, `${NS}Lease`],
      [`${NS}LegalConcept`, `${NS}PropertyInterest`, `${NS}Lease`],
    ]);
    expect((await backend.locate({ ...refs, entity: `${NS}SecurityDeposit` })).paths).toHaveLength(2);
    await expect(backend.locate({ ...refs, entity: `${NS}Nowhere` })).rejects.toMatchObject({ status: 404 });
  });

  it("steps through undecided changes in tree order and treats pending as undecided", async () => {
    const backend = demo();
    const { pair } = await all(backend);
    const first = await backend.next(refs);
    expect(first.change?.entity.label).toBe("Contract");
    expect(first.path).toEqual([`${NS}LegalConcept`, `${NS}Agreement`, `${NS}Contract`]);
    expect((await backend.next({ ...refs, after: first.change!.change_id, direction: "prev" })).change).toBeNull();
    // The contract: an anchor the comparison does not hold finds nothing, in either direction.
    expect(await backend.next({ ...refs, after: "0".repeat(32) })).toEqual({ change: null, path: [] });
    expect(await backend.next({ ...refs, after: "0".repeat(32), direction: "prev" })).toEqual({ change: null, path: [] });

    await backend.setDecisions(pair, [{ change_id: first.change!.change_id, decision: "accepted" }]);
    const second = await backend.next(refs);
    expect(second.change!.change_id).not.toBe(first.change!.change_id);
    await backend.setDecisions(pair, [{ change_id: first.change!.change_id, decision: "pending" }]);
    expect((await backend.next(refs)).change!.change_id).toBe(first.change!.change_id);
    expect((await backend.compare({ ...refs, decision: ["undecided"] })).total).toBe((await backend.compare(refs)).total);

    const last = await backend.next({ ...refs, direction: "prev" });
    expect((await backend.next({ ...refs, after: last.change!.change_id })).change).toBeNull();
    expect((await backend.next({ ...refs, language: ["zz"] })).change).toBeNull();
  });

  it("previews the added class a filtered accept pulls in, then writes both (AE8)", async () => {
    const backend = demo();
    const { pair, items } = await all(backend);
    const preview = await backend.previewDecisions(pair, { decision: "accepted", filters: { language: ["de"] } });
    const added = find(items, "Rent escalation clause", "entity_added");
    // Ten German changes and the one added class they need: the API counts the closure in.
    expect(preview.will_change).toBe(11);
    expect(preview.closure).toEqual([{ change_id: added.change_id, iri: added.entity.iri, label: "Rent escalation clause", current_decision: null }]);
    expect(preview.multi_parent_entities).toBe(1);
    expect((await backend.compare(refs)).summary.by_decision.accepted).toBeUndefined();
    expect(await backend.setDecisionsByFilter(pair, "accepted", { language: ["de"] })).toEqual({ updated: 11, closure_applied: 1 });
    expect(await backend.createPullRequest(pair)).toMatchObject({ applied: 11 });
  });

  it("rejects an added class with its dependents, overriding an edited acceptance (AE4)", async () => {
    const backend = demo();
    const { pair, items } = await all(backend);
    const added = find(items, "Rent escalation clause", "entity_added");
    const label = find(items, "Rent escalation clause", "label_added", "de");
    await backend.setDecisions(pair, [{ change_id: label.change_id, decision: "accepted", edited_value: "Staffelmietklausel" }]);
    const preview = await backend.previewDecisions(pair, { decision: "rejected", change_ids: [added.change_id] });
    expect(preview.closure).toHaveLength(4);
    expect(preview.overrides_acceptances).toEqual([{ change_id: label.change_id, iri: added.entity.iri, current_decision: "accepted" }]);
    expect(await backend.setDecisions(pair, [{ change_id: added.change_id, decision: "rejected" }])).toEqual({ updated: 5, closure_applied: 4 });
    const after = await backend.compare({ ...refs, entity: [added.entity.iri] });
    expect(after.items.every((item) => item.decision?.decision === "rejected")).toBe(true);
  });

  it("refuses to flip a rejected class unless the caller reverses the rejection", async () => {
    const backend = demo();
    const { pair, items } = await all(backend);
    const added = find(items, "Rent escalation clause", "entity_added");
    const label = find(items, "Rent escalation clause", "label_added", "en");
    await backend.setDecisions(pair, [{ change_id: added.change_id, decision: "rejected" }]);
    const preview = await backend.previewDecisions(pair, { decision: "accepted", change_ids: [label.change_id] });
    expect(preview.reverses_rejections).toMatchObject([{ change_id: added.change_id, current_decision: "rejected" }]);
    await expect(backend.setDecisions(pair, [{ change_id: label.change_id, decision: "accepted" }])).rejects.toMatchObject({
      status: 409, detail: { code: "closure_rejected", reverses_rejections: [{ change_id: added.change_id }] },
    });
    expect((await backend.compare({ ...refs, decision: ["accepted"] })).total).toBe(0);
    await backend.setDecisions(pair, [{ change_id: label.change_id, decision: "accepted" }], { reverse_rejections: true });
    expect((await backend.compare({ ...refs, decision: ["accepted"] })).total).toBe(2);
  });

  it("decides both halves of a move together", async () => {
    const backend = demo();
    const { pair, items } = await all(backend);
    const removed = find(items, "Security deposit", "parent_removed");
    expect(await backend.setDecisions(pair, [{ change_id: removed.change_id, decision: "accepted" }])).toEqual({ updated: 2, closure_applied: 1 });
    const added = (await backend.compare({ ...refs, entity: [removed.entity.iri], change_type: ["parent_added"] })).items[0];
    expect(added.decision?.decision).toBe("accepted");
  });

  it("leaves earlier decisions alone unless a counted overwrite is confirmed", async () => {
    const backend = demo();
    const { pair, items } = await all(backend);
    const rejected = find(items, "Tenant", "label_added", "es");
    const edited = find(items, "Landlord", "label_added", "es");
    await backend.setDecisions(pair, [
      { change_id: rejected.change_id, decision: "rejected" },
      { change_id: edited.change_id, decision: "accepted", edited_value: "Propietario" },
    ]);
    const spanish = { language: ["es"] };
    expect(await backend.previewDecisions(pair, { decision: "accepted", filters: spanish })).toMatchObject({ will_change: 9, will_overwrite: 0 });
    expect((await backend.setDecisionsByFilter(pair, "accepted", spanish)).updated).toBe(9);
    const kept = await backend.compare({ ...refs, entity: [rejected.entity.iri, edited.entity.iri], language: ["es"] });
    expect(kept.items.map((item) => [item.decision?.decision, item.decision?.edited_value?.value ?? null]).sort()).toEqual([["accepted", "Propietario"], ["rejected", null]]);

    const decided = { ...spanish, decision: ["accepted", "rejected"] as const };
    await expect(backend.setDecisionsByFilter(pair, "rejected", spanish, { overwrite: true, expected_count: 11 })).rejects.toMatchObject({ status: 422 });
    const preview = await backend.previewDecisions(pair, { decision: "rejected", filters: decided, overwrite: true });
    expect(preview).toMatchObject({ will_change: 11, will_overwrite: 11 });
    await expect(backend.setDecisionsByFilter(pair, "rejected", decided, { overwrite: true, expected_count: 10 })).rejects.toMatchObject({
      status: 409, detail: { code: "count_mismatch", will_overwrite: 11 },
    });
    expect((await backend.compare({ ...refs, decision: ["rejected"] })).total).toBe(1);
    expect((await backend.setDecisionsByFilter(pair, "rejected", decided, { overwrite: true, expected_count: 11 })).updated).toBe(11);
  });

  it("marks only the revised proposal superseded and keeps every other decision current (AE7)", async () => {
    const backend = demo();
    const { pair, items } = await all(backend);
    await backend.setDecisionsByFilter(pair, "accepted", { language: ["es"] });
    const lease = find(items, "Lease", "label_added", "es");
    const result = await backend.revise(pair, lease.change_id);
    expect(result).toMatchObject({ supersedes: { change_id: lease.change_id, decision: "accepted" }, change: { origin: "ai", decision: null } });
    expect(result.head_sha).not.toBe(pair.head_sha);
    await expect(backend.revise(pair, result.change.change_id)).rejects.toMatchObject({ status: 409 });

    const next = await backend.compare({ ...refs, language: ["es"] });
    const replacement = next.items.find((item) => item.change_id === result.change.change_id)!;
    expect(replacement.supersedes).toMatchObject({ change_id: lease.change_id, decision: "accepted" });
    expect(next.items.filter((item) => item.decision?.state === "current")).toHaveLength(10);
    expect((await backend.listDecisions(refs)).items.find((mark) => mark.change_id === lease.change_id)).toMatchObject({ state: "superseded", superseded_by: replacement.change_id, orphaned: true });
    expect((await backend.compare({ ...refs, decision: ["needs_renewal"] })).items.map((item) => item.change_id)).toEqual([replacement.change_id]);
    expect(await backend.createPullRequest(pairOf(next))).toMatchObject({ applied: 10, left_out: { superseded: 1, stale: 0 } });
  });

  it("refuses to revise a human change or a structural change", async () => {
    const backend = demo();
    const { pair, items } = await all(backend);
    await expect(backend.revise(pair, find(items, "has party", "label_changed").change_id)).rejects.toMatchObject({ status: 422, detail: { code: "not_revisable" } });
    await expect(backend.revise(pair, find(items, "Rent escalation clause", "parent_added").change_id)).rejects.toMatchObject({ status: 422 });
    await expect(backend.revise(pair, "0".repeat(32))).rejects.toMatchObject({ status: 404 });
  });

  it("turns dependents stale when an added class changes on the head outside revise", async () => {
    const backend = demo();
    const { pair, items } = await all(backend);
    const parent = find(items, "Rent escalation clause", "parent_added");
    const label = find(items, "Rent escalation clause", "label_added", "en");
    await backend.setDecisions(pair, [
      { change_id: parent.change_id, decision: "accepted" },
      { change_id: find(items, "Contract", "label_added", "es").change_id, decision: "accepted" },
    ]);
    backend.editHead(label.change_id, "Rent review clause");
    const next = await backend.compare({ ...refs, limit: 500 });
    const states = Object.fromEntries(next.items.filter((item) => item.decision).map((item) => [`${item.entity.label}|${item.change_type}`, item.decision!.state]));
    expect(states).toEqual({ "Contract|label_added": "current", "Rent escalation clause|entity_added": "current", "Rent escalation clause|parent_added": "stale" });
    expect((await backend.compare({ ...refs, decision: ["needs_renewal"] })).total).toBe(1);
    expect(await backend.createPullRequest(pairOf(next))).toMatchObject({ applied: 2, left_out: { stale: 1 } });

    // A bulk accept under the needs-renewal filter renews the stale mark without an overwrite.
    expect((await backend.setDecisionsByFilter(pairOf(next), "accepted", { decision: ["needs_renewal"] })).updated).toBe(1);
    expect((await backend.compare({ ...refs, decision: ["needs_renewal"] })).total).toBe(0);
  });

  it("derives a hierarchy from parent changes when none is given, and survives a cycle", async () => {
    const cycle: FixtureNode[] = [
      { iri: `${NS}A`, label: "A", kind: "class", base: [`${NS}B`], head: [`${NS}B`] },
      { iri: `${NS}B`, label: "B", kind: "class", base: [`${NS}A`], head: [`${NS}A`] },
      { iri: `${NS}Top`, label: "Top", kind: "class", base: [], head: [] },
    ];
    const item = (local: string): CompareItem => ({ ...buildDemoItems()[0], change_id: local.padStart(32, "0"), entity: { iri: `${NS}${local}`, type: "class", label: local } });
    const looped = createFixtureBackend({ items: [item("A"), item("B")], hierarchy: cycle });
    expect((await looped.compare({ ...refs, subtree: `${NS}A` })).total).toBe(2);

    const derived = createFixtureBackend({ items: buildDemoItems() });
    const lease = (await derived.tree(refs)).nodes.find((node) => node.label === "Lease")!;
    expect(lease).toMatchObject({ has_children: true });
    expect((await derived.tree({ ...refs, parent: `${NS}Lease` })).nodes).toMatchObject([{ label: "Rent escalation clause", status: "added" }]);
  });
});

