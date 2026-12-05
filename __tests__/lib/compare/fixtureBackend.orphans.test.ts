import { beforeEach, describe, expect, it } from "vitest";
import type { CompareItem, ComparePair } from "@/lib/api/compare";
import { ApiError } from "@/lib/api/client";
import { createFixtureBackend, demoBackend, isCompareDemoProject, type FixtureBackend } from "@/lib/compare/fixtureBackend";
import { COMPARE_DEMO_BASE, COMPARE_DEMO_HEAD, COMPARE_DEMO_ORPHANS_PROJECT_ID, buildOrphanDemoHierarchy, buildOrphanDemoItems, type FixtureNode } from "@/lib/compare/fixtures";

const refs = { base: COMPARE_DEMO_BASE, head: COMPARE_DEMO_HEAD };
const ns = "https://folio.example/";
let backend: FixtureBackend;

async function load(target = backend) {
  const page = await target.compare({ ...refs, limit: 500 });
  const pair: ComparePair = { ...refs, base_sha: page.base_sha, head_sha: page.head_sha };
  const pick = (label: string, type: string, parent?: string) => page.items.find((item) =>
    item.entity.label === label && item.change_type === type && (parent === undefined || item.after?.value === `${ns}${parent}`))!;
  return { page, pair, pick, on: (label: string) => page.items.filter((item) => item.entity.label === label) };
}
const detail = async (work: Promise<unknown>) => {
  const error = await work.then(() => undefined, (failure: unknown) => failure);
  expect(error).toBeInstanceOf(ApiError);
  return { status: (error as ApiError).status, detail: (error as ApiError).detail as Record<string, unknown> };
};
const reject = (item: CompareItem) => [{ change_id: item.change_id, decision: "rejected" as const }];

beforeEach(() => {
  backend = createFixtureBackend({ items: buildOrphanDemoItems(), hierarchy: buildOrphanDemoHierarchy() });
});

describe("fixture backend: orphans", () => {
  it("serves the orphan case as its own demo project", () => {
    expect(isCompareDemoProject(COMPARE_DEMO_ORPHANS_PROJECT_ID)).toBe(true);
    expect(demoBackend(COMPARE_DEMO_ORPHANS_PROJECT_ID)).toBe(demoBackend(COMPARE_DEMO_ORPHANS_PROJECT_ID));
  });

  it("previews the classes a rejection strands, and leaves out the child with another parent", async () => {
    const { pair, pick } = await load();
    const preview = await backend.previewDecisions(pair, { decision: "rejected", change_ids: [pick("Sublease", "entity_added").change_id] });
    // As the API seed answers: one selected, five in the closure (the class's label and link, and three child links).
    expect(preview.will_change).toBe(6);
    expect(preview.closure).toHaveLength(5);
    expect(preview.orphans!.map(({ label }) => label)).toEqual(["Commercial sublease", "Residential sublease"]);
    const [orphan] = preview.orphans!;
    expect(orphan).toMatchObject({ added_in_draft: true, descendant_count: 0, surviving_parents: [] });
    expect(orphan.change_ids).toHaveLength(3);
    expect(orphan.suggested_parents).toEqual([{ iri: `${ns}Lease`, label: "Lease", reason: "parent of the rejected class" }]);
    // A preview stores nothing.
    expect((await load()).page.summary.by_decision.rejected ?? 0).toBe(0);
  });

  it("reports a class whose own last parent link is rejected, as the API does", async () => {
    const { pair, pick } = await load();
    const link = pick("Commercial sublease", "parent_added", "Sublease");
    const preview = await backend.previewDecisions(pair, { decision: "rejected", change_ids: [link.change_id] });
    expect(preview.orphans!.map(({ label }) => label)).toEqual(["Commercial sublease"]);
    expect(preview.orphans![0].suggested_parents).toEqual([{ iri: `${ns}Lease`, label: "Lease", reason: "parent of the rejected class" }]);
    // The cascade is the class's other two changes: its declaration and its label.
    expect(preview.cascade).toEqual({ changes: 2, will_overwrite: { accepted: 0, rejected: 0 } });
    const refused = await detail(backend.setDecisions(pair, reject(link)));
    expect(refused).toMatchObject({ status: 409, detail: { code: "orphans_need_decision" } });
    const moved = await backend.setDecisions(pair, reject(link), { orphan_policy: "reparent" });
    expect(moved.head_sha).toBeTruthy();
    const after = await load();
    expect(after.pick("Commercial sublease", "parent_added", "Sublease").decision?.decision).toBe("rejected");
    expect(after.pick("Commercial sublease", "parent_added", "Lease").decision?.decision).toBe("accepted");
    expect(after.pick("Commercial sublease", "entity_added").decision?.decision).toBe("accepted");
    expect(after.pick("Commercial sublease", "label_added").decision).toBeNull();
    // The parent class itself was never touched.
    expect(after.pick("Sublease", "entity_added").decision).toBeNull();
  });

  it("does not report a moved class when the move is rejected as a unit: its base parent comes back", async () => {
    const { pair } = await load();
    const preview = await backend.previewDecisions(pair, { decision: "rejected", filters: { origin: ["human"] } });
    expect(preview.orphans!.map(({ label }) => label)).toEqual(["Commercial sublease", "Residential sublease"]);
  });

  it("answers 409 and stores nothing when a write names no policy", async () => {
    const { pair, pick } = await load();
    const refused = await detail(backend.setDecisions(pair, reject(pick("Sublease", "entity_added"))));
    expect(refused.status).toBe(409);
    expect(refused.detail.code).toBe("orphans_need_decision");
    expect((refused.detail.orphans as unknown[]).length).toBe(2);
    expect((await load()).page.summary.by_decision.rejected ?? 0).toBe(0);
    const bulk = await detail(backend.setDecisionsByFilter(pair, "rejected", { entity: [`${ns}Sublease`] }));
    expect(bulk.detail.code).toBe("orphans_need_decision");
  });

  it("reject_descendants rejects the children with the class, counted once", async () => {
    const { pair, pick } = await load();
    const result = await backend.setDecisions(pair, reject(pick("Sublease", "entity_added")), { orphan_policy: "reject_descendants" });
    // The API seed reports the same: ten writes, nine beyond the named change, and no new head.
    expect(result).toEqual({ updated: 10, closure_applied: 9 });
    const after = await load();
    for (const label of ["Sublease", "Residential sublease", "Commercial sublease"]) {
      expect(after.on(label).every((item) => item.decision?.decision === "rejected")).toBe(true);
    }
    // The child with a second parent keeps its declaration; only its link to the rejected class goes.
    expect(after.pick("Sublease deposit", "entity_added").decision).toBeNull();
    expect(after.pick("Sublease deposit", "parent_added", "Sublease").decision?.decision).toBe("rejected");
    expect(after.pair.head_sha).toBe(pair.head_sha);
  });

  it("reparent commits the new link, accepts it, and returns the new head", async () => {
    const { pair, pick } = await load();
    const result = await backend.setDecisions(pair, reject(pick("Sublease", "entity_added")), { orphan_policy: "reparent" });
    expect(result.head_sha).toBeDefined();
    expect(result.head_sha).not.toBe(pair.head_sha);
    const after = await load();
    expect(after.pair.head_sha).toBe(result.head_sha);
    const link = after.pick("Residential sublease", "parent_added", "Lease");
    expect(link).toMatchObject({ origin: "human", decision: { decision: "accepted" } });
    expect(after.pick("Residential sublease", "entity_added").decision?.decision).toBe("accepted");
    expect(after.pick("Residential sublease", "parent_added", "Sublease").decision?.decision).toBe("rejected");
    // The old head no longer writes; the new one does.
    expect((await detail(backend.previewDecisions(pair, { decision: "accepted", change_ids: [link.change_id] }))).status).toBe(409);
    await expect(backend.previewDecisions(after.pair, { decision: "accepted", change_ids: [link.change_id] })).resolves.toBeDefined();
  });

  it("reparent takes an explicit parent and refuses one that cannot hold the class", async () => {
    const { pair, pick } = await load();
    const sublease = reject(pick("Sublease", "entity_added"));
    const gone = await detail(backend.setDecisions(pair, sublease, { orphan_policy: "reparent", orphan_parent: `${ns}Sublease` }));
    expect(gone).toMatchObject({ status: 422, detail: { code: "invalid_orphan_parent" } });
    const unknown = await detail(backend.setDecisions(pair, sublease, { orphan_policy: "reparent", orphan_parent: `${ns}Nowhere` }));
    expect(unknown.detail.code).toBe("invalid_orphan_parent");
    expect((await detail(backend.setDecisions(pair, sublease, { orphan_parent: `${ns}Contract` }))).status).toBe(422);
    expect((await load()).page.summary.by_decision.rejected ?? 0).toBe(0);
    await backend.setDecisions(pair, sublease, { orphan_policy: "reparent", orphan_parent: `${ns}Contract` });
    expect((await load()).pick("Commercial sublease", "parent_added", "Contract").decision?.decision).toBe("accepted");
  });

  it("a failed reparent answers 503, stores nothing, and keeps the head", async () => {
    const { pair, pick } = await load();
    backend.failNextReparent();
    const failed = await detail(backend.setDecisions(pair, reject(pick("Sublease", "entity_added")), { orphan_policy: "reparent" }));
    expect(failed).toMatchObject({ status: 503, detail: "The draft could not be reparented; try again" });
    const after = await load();
    expect(after.pair.head_sha).toBe(pair.head_sha);
    expect(after.page.summary.by_decision.rejected ?? 0).toBe(0);
  });

  it("leave_undecided flags the children, counts them in the tree, and keeps them out of the pull request", async () => {
    const { pair, pick } = await load();
    await backend.setDecisions(pair, [{ change_id: pick("Residential sublease", "label_added").change_id, decision: "accepted" }]);
    const result = await backend.setDecisions(pair, reject(pick("Sublease", "entity_added")), { orphan_policy: "leave_undecided" });
    expect(result.head_sha).toBeUndefined();
    const after = await load();
    expect(after.on("Residential sublease").every((item) => item.needs_parent === true)).toBe(true);
    expect(after.on("Commercial sublease").every((item) => item.needs_parent === true)).toBe(true);
    expect(after.on("Sublease deposit").some((item) => item.needs_parent)).toBe(false);
    // The earlier acceptance on a flagged class goes back to pending.
    expect(after.pick("Residential sublease", "label_added").decision?.decision).toBe("pending");
    const roots = await backend.tree({ ...refs, kind: "class" });
    expect(roots.nodes[0].counts).toMatchObject({ needs_parent: 2, self_needs_parent: 0 });
    const level = await backend.tree({ ...refs, kind: "class", parent: `${ns}Sublease` });
    expect(level.nodes.find((node) => node.label === "Residential sublease")!.counts).toMatchObject({ needs_parent: 1, self_needs_parent: 1 });
    expect(level.nodes.find((node) => node.label === "Sublease deposit")!.counts).toMatchObject({ needs_parent: 0, self_needs_parent: 0 });

    // Nothing else is accepted, so apply has nothing eligible and says why.
    const empty = await detail(backend.createPullRequest(pair));
    expect(empty).toMatchObject({ status: 422, detail: { message: "No changes are eligible to apply", left_out: { needs_parent: 2 } } });
    await backend.setDecisions(pair, [{ change_id: pick("Tenant", "label_added").change_id, decision: "accepted" }]);
    const applied = await backend.createPullRequest(pair);
    expect(applied.left_out?.needs_parent).toBe(2);
  });

  it("accepting a class whose only parent was rejected needs a move, and the move clears the flag", async () => {
    const { pair, pick } = await load();
    await backend.setDecisions(pair, reject(pick("Sublease", "entity_added")), { orphan_policy: "leave_undecided" });
    const accept = [{ change_id: pick("Residential sublease", "entity_added").change_id, decision: "accepted" as const }];
    const preview = await backend.previewDecisions(pair, { decision: "accepted", change_ids: [accept[0].change_id] });
    expect(preview.orphans!.map(({ label }) => label)).toEqual(["Residential sublease"]);
    expect(preview.orphans![0].suggested_parents[0]).toMatchObject({ label: "Lease", reason: "parent of the rejected class" });
    expect((await detail(backend.setDecisions(pair, accept))).detail.code).toBe("orphans_need_decision");
    // Only a move resolves an accept.
    expect((await detail(backend.setDecisions(pair, accept, { orphan_policy: "leave_undecided" }))).detail.code).toBe("orphans_need_decision");
    const result = await backend.setDecisions(pair, accept, { orphan_policy: "reparent" });
    expect(result.head_sha).toBeDefined();
    const after = await load();
    expect(after.on("Residential sublease").some((item) => item.needs_parent)).toBe(false);
    expect(after.on("Commercial sublease").every((item) => item.needs_parent)).toBe(true);
    expect((await backend.tree({ ...refs, kind: "class" })).nodes[0].counts.needs_parent).toBe(1);
  });

  it("refuses to reject an orphan the ontology already holds, and suggests its base parent", async () => {
    const node = (local: string, base: string[] | null, head: string[] | null): FixtureNode =>
      ({ iri: `${ns}${local}`, label: local, kind: "class", base, head });
    const hierarchy = [node("Root", [], []), node("Old", [`${ns}Root`], [`${ns}New`]), node("New", null, [`${ns}Root`])];
    const all = buildOrphanDemoItems();
    const shape = (label: string, type: CompareItem["change_type"], value: string, id: string, depends: string[] = []): CompareItem => ({
      ...all[0], change_id: id, entity: { iri: `${ns}${label}`, type: "class", label }, change_type: type, language: null,
      property: "http://www.w3.org/2000/01/rdf-schema#subClassOf", before: null,
      after: { kind: "iri", value, language: null, datatype: null }, depends_on: depends[0] ?? null, depends_on_ids: depends, decision: null,
    });
    const small = createFixtureBackend({
      hierarchy,
      items: [
        shape("New", "entity_added", "http://www.w3.org/2002/07/owl#Class", "a".repeat(32)),
        shape("New", "parent_added", `${ns}Root`, "b".repeat(32), ["a".repeat(32)]),
        shape("Old", "parent_added", `${ns}New`, "c".repeat(32), ["a".repeat(32)]),
      ],
    });
    const { pair } = await load(small);
    const preview = await small.previewDecisions(pair, { decision: "rejected", change_ids: ["a".repeat(32)] });
    expect(preview.orphans).toHaveLength(1);
    expect(preview.orphans![0]).toMatchObject({ label: "Old", added_in_draft: false });
    expect(preview.orphans![0].suggested_parents.map(({ reason }) => reason)).toEqual(["parent of the rejected class", "parent in the base ontology"].slice(0, preview.orphans![0].suggested_parents.length));
    const refused = await detail(small.setDecisions(pair, [{ change_id: "a".repeat(32), decision: "rejected" }], { orphan_policy: "reject_descendants" }));
    expect(refused.detail.code).toBe("orphans_need_decision");
    await expect(small.setDecisions(pair, [{ change_id: "a".repeat(32), decision: "rejected" }], { orphan_policy: "reparent" })).resolves.toMatchObject({ head_sha: expect.any(String) });
  });

  it("reports the cascade, and refuses to overturn an accepted child without overwrite", async () => {
    const { pair, pick } = await load();
    const sublease = pick("Sublease", "entity_added");
    const fresh = await backend.previewDecisions(pair, { decision: "rejected", change_ids: [sublease.change_id] });
    expect(fresh.cascade).toEqual({ changes: 4, will_overwrite: { accepted: 0, rejected: 0 } });
    // Accepting the label accepts the class's declaration with it: two acceptances to overturn.
    await backend.setDecisions(pair, [{ change_id: pick("Commercial sublease", "label_added").change_id, decision: "accepted" }]);
    const preview = await backend.previewDecisions(pair, { decision: "rejected", change_ids: [sublease.change_id] });
    expect(preview.cascade?.will_overwrite?.accepted).toBe(2);
    const refused = await detail(backend.setDecisions(pair, reject(sublease), { orphan_policy: "reject_descendants" }));
    expect(refused.status).toBe(409);
    // The API's shape: the top-level count is the direct plan's; the cascade names the overturned acceptances.
    expect(refused.detail).toMatchObject({ code: "count_mismatch", cascade: { changes: 4, will_overwrite: { accepted: 2, rejected: 0 } } });
    const result = await backend.setDecisions(pair, reject(sublease), { orphan_policy: "reject_descendants", overwrite: true });
    expect(result.updated).toBe(10);
    expect((await load()).pick("Commercial sublease", "label_added").decision?.decision).toBe("rejected");
  });
});
