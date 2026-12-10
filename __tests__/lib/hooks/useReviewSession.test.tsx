import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeCompareFilters, type CompareBackend, type CompareFilters, type CompareItem } from "@/lib/api/compare";
import { ApiError } from "@/lib/api/client";
import { createFixtureBackend, type FixtureBackend } from "@/lib/compare/fixtureBackend";
import { COMPARE_DEMO_BASE, COMPARE_DEMO_HEAD, buildDemoHierarchy, buildDemoItems } from "@/lib/compare/fixtures";
import { confirmationCopy } from "@/lib/compare/format";
import { mayHaveClosure, supersededBy, useReviewSession } from "@/lib/hooks/useReviewSession";

const refs = { base: COMPARE_DEMO_BASE, head: COMPARE_DEMO_HEAD };
let fixture: FixtureBackend;
let backend: CompareBackend;
let client: QueryClient;

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function session(filters: CompareFilters = {}, canReview = true) {
  const normalized = normalizeCompareFilters(filters);
  return renderHook(() => useReviewSession({
    projectId: "project-1", backend, viewer: "account:reviewer", ...refs, filters: normalized, canReview, trackRenewal: true,
  }), { wrapper });
}

async function ready(view: ReturnType<typeof session>) {
  await waitFor(() => expect(view.result.current.pair).toBeDefined());
  return view.result;
}

async function items() {
  return (await fixture.compare({ ...refs, limit: 500 })).items;
}
const pick = (all: CompareItem[], label: string, type: string, language?: string) =>
  all.find((item) => item.entity.label === label && item.change_type === type && (language === undefined || item.language === language))!;

function moveWithDependency() {
  const all = buildDemoItems();
  const move = pick(all, "Security deposit", "parent_added");
  const companion = pick(all, "Security deposit", "parent_removed");
  const dependency = pick(all, "Security deposit", "label_added", "es");
  const selected = { ...move, depends_on: dependency.change_id };
  fixture = createFixtureBackend({
    items: all.map((item) => item === move ? selected : item),
    hierarchy: buildDemoHierarchy(),
  });
  backend = { ...fixture };
  return { selected, companion, dependency };
}

/** Move the head as another editor would, without superseding anything. */
async function moveHead() {
  fixture.editHead(pick(await items(), "Statute", "definition_changed").change_id, "A law a legislature enacts.");
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  fixture = createFixtureBackend({ items: buildDemoItems(), hierarchy: buildDemoHierarchy() });
  backend = { ...fixture };
});

afterEach(() => client.clear());

describe("useReviewSession", () => {
  it("hands out the same session object across renders that change nothing it shows", async () => {
    const view = session();
    const result = await ready(view);
    await waitFor(() => expect(result.current.needsRenewalCount).toBe(0));
    const settled = result.current;
    view.rerender();
    view.rerender();
    expect(result.current).toBe(settled);
    expect(result.current.decide).toBe(settled.decide);
  });

  it("still acts on the latest state through its fixed action functions", async () => {
    const result = await ready(session());
    const decide = result.current.decide;
    const label = pick(await items(), "Tenant", "label_added", "es");
    await act(async () => { expect(await decide(label, "accepted")).toMatchObject({ status: "saved", updated: 1 }); });
    await waitFor(() => expect(result.current.counts?.accepted).toBe(1));
    expect(result.current.decide).toBe(decide);
  });

  it("loads whole-comparison counts and the changes matching the filters", async () => {
    const result = await ready(session({ language: ["es"] }));
    // The security deposit's move is one decision, so the count sits one under the item total.
    const total = (await items()).length - 1;
    expect(result.current.counts).toEqual({ accepted: 0, rejected: 0, undecided: total, decided: 0, total });
    expect(result.current.matching).toBe(11);
    await waitFor(() => expect(result.current.needsRenewalCount).toBe(0));
  });

  it("reads the renewal count from the summary and skips its own request when the API sends it", async () => {
    const compare = vi.spyOn(backend, "compare");
    const result = await ready(session());
    await waitFor(() => expect(result.current.needsRenewalCount).toBe(0));
    expect(compare.mock.calls.some(([query]) => query.decision?.includes("needs_renewal"))).toBe(false);
  });

  it("falls back to its own renewal request when the summary leaves the count out", async () => {
    const compare = vi.spyOn(backend, "compare").mockImplementation(async (query) => {
      const response = await fixture.compare(query);
      const { needs_renewal: _omitted, ...summary } = response.summary;
      return { ...response, summary };
    });
    const result = await ready(session());
    await waitFor(() => expect(result.current.needsRenewalCount).toBe(0));
    expect(compare.mock.calls.some(([query]) => query.decision?.includes("needs_renewal"))).toBe(true);
  });

  it("writes a single change with no closure straight away and announces it", async () => {
    const preview = vi.spyOn(backend, "previewDecisions");
    const result = await ready(session());
    const label = pick(await items(), "Tenant", "label_added", "es");
    expect(mayHaveClosure(label, "accepted")).toBe(false);
    await act(async () => { expect(await result.current.decide(label, "accepted")).toMatchObject({ status: "saved", updated: 1 }); });
    expect(preview).not.toHaveBeenCalled();
    expect(result.current.announcement).toBe("Accepted: Label added (Spanish) on Tenant.");
    await waitFor(() => expect(result.current.counts?.accepted).toBe(1));
  });

  it("undoes a decision by writing pending, and next returns that change again", async () => {
    const result = await ready(session());
    const first = (await fixture.next(refs)).change!;
    await act(async () => { await result.current.decide(first, "accepted"); });
    expect((await fixture.next(refs)).change!.change_id).not.toBe(first.change_id);
    const write = vi.spyOn(backend, "setDecisions");
    await waitFor(() => expect(result.current.undoLabel).toMatch(/^accepted/));
    await act(async () => { await result.current.undo(); });
    expect(write.mock.calls[0][1]).toMatchObject([{ change_id: first.change_id, decision: "pending" }]);
    let next: Awaited<ReturnType<typeof result.current.next>>;
    await act(async () => { next = await result.current.next("next"); });
    expect(next!.change!.change_id).toBe(first.change_id);
  });

  it("retries a single empty-closure write once with the new commits after the refs move", async () => {
    const result = await ready(session());
    const label = pick(await items(), "Tenant", "label_added", "es");
    const seen = result.current.pair!.head_sha;
    await moveHead();
    const write = vi.spyOn(backend, "setDecisions");
    await act(async () => { expect(await result.current.decide(label, "accepted")).toMatchObject({ status: "saved" }); });
    expect(write).toHaveBeenCalledTimes(2);
    expect(write.mock.calls[0][0].head_sha).toBe(seen);
    expect(write.mock.calls[1][0].head_sha).not.toBe(seen);
    expect(result.current.headMoved).toBe(true);
    expect((await fixture.compare({ ...refs, decision: ["accepted"] })).total).toBe(1);
  });

  it("previews again when a previously empty closure can grow on the new head", async () => {
    const result = await ready(session());
    const all = await items();
    const declaration = pick(all, "Rent escalation clause", "entity_added");
    const dependents = all.filter((item) => item.depends_on === declaration.change_id);
    // The initial preview finds the dependents already rejected.
    const snapshot = (await fixture.compare(refs));
    // Rejecting a class's own parent links strands it, so the setup names a policy as the API requires.
    await fixture.setDecisions(snapshot, dependents.map(({ change_id }) => ({ change_id, decision: "rejected" })), { orphan_policy: "leave_undecided" });
    const write = vi.spyOn(backend, "setDecisions").mockImplementationOnce(async (pair, marks) => {
      const changed = fixture.editHead(dependents.find(({ change_type }) => change_type === "definition_added")!.change_id, "Head changed the definition.");
      expect(changed.decision).toBeNull();
      return fixture.setDecisions(pair, marks);
    });
    await act(async () => { expect(await result.current.decide(declaration, "rejected")).toEqual({ status: "confirm" }); });
    expect(write).toHaveBeenCalledTimes(1);
    expect(result.current.confirmation).toMatchObject({ kind: "single", preview: { closure: expect.arrayContaining([expect.objectContaining({ current_decision: null })]) } });
    const latest = await fixture.compare({ ...refs, entity: [declaration.entity.iri] });
    expect(latest.items.find(({ change_id }) => change_id === declaration.change_id)?.decision).toBeNull();
  });

  it("surfaces an error when the retry also meets moved refs", async () => {
    const result = await ready(session());
    const label = pick(await items(), "Tenant", "label_added", "es");
    const moved = () => Promise.reject(new ApiError(409, "", JSON.stringify({ detail: { message: "moved", base_sha: "b".repeat(40), head_sha: "f".repeat(40) } })));
    const write = vi.spyOn(backend, "setDecisions").mockImplementation(moved);
    await act(async () => { expect(await result.current.decide(label, "accepted")).toEqual({ status: "error" }); });
    expect(write).toHaveBeenCalledTimes(2);
    expect(result.current.error).toMatch(/changed again/);
    expect((await fixture.compare({ ...refs, decision: ["accepted"] })).total).toBe(0);
  });

  it("asks before a single write that pulls in other changes, and writes nothing on cancel", async () => {
    const result = await ready(session());
    const all = await items();
    const added = pick(all, "Rent escalation clause", "entity_added");
    await act(async () => { expect(await result.current.decide(added, "rejected")).toEqual({ status: "confirm" }); });
    expect(result.current.confirmation).toMatchObject({ kind: "single", decision: "rejected", preview: { closure: expect.any(Array) } });
    expect(result.current.confirmation!.preview.closure).toHaveLength(4);
    act(() => result.current.cancel());
    expect((await fixture.compare({ ...refs, decision: ["rejected"] })).total).toBe(0);

    await act(async () => { await result.current.decide(added, "rejected"); });
    await act(async () => { expect(await result.current.confirm()).toMatchObject({ status: "saved", updated: 5, closureApplied: 4 }); });
    expect(result.current.confirmation).toBeUndefined();
    expect((await fixture.compare({ ...refs, decision: ["rejected"] })).total).toBe(5);
  });

  it("confirms a parent move as one change and saves both edges", async () => {
    const all = await items();
    const selected = pick(all, "Security deposit", "parent_removed");
    const companion = pick(all, "Security deposit", "parent_added");
    const preview = vi.spyOn(backend, "previewDecisions");
    const write = vi.spyOn(backend, "setDecisions");
    const result = await ready(session());

    await act(async () => { expect(await result.current.decide(selected, "accepted")).toEqual({ status: "confirm" }); });
    const confirmation = result.current.confirmation!;
    expect(preview).toHaveBeenCalledWith(result.current.pair, { decision: "accepted", change_ids: [selected.change_id] });
    expect(confirmation.preview).toBe(await preview.mock.results[0].value);
    expect(confirmation.preview).toMatchObject({ will_change: 2, closure: [{ change_id: companion.change_id }] });
    expect(write).not.toHaveBeenCalled();
    expect(confirmationCopy(confirmation)).toEqual({
      title: "Accept 1 change?", confirmLabel: "Accept 1 change", lines: [], total: 1,
    });

    await act(async () => { expect(await result.current.confirm()).toMatchObject({ status: "saved", updated: 2, closureApplied: 1 }); });
    expect(write).toHaveBeenCalledWith(result.current.pair, [
      { change_id: selected.change_id, decision: "accepted", comment: null, edited_value: null },
    ], undefined);
    const accepted = (await fixture.compare({ ...refs, decision: ["accepted"] })).items;
    expect(accepted.map(({ change_id }) => change_id).sort()).toEqual([selected.change_id, companion.change_id].sort());
  });

  it("counts a separate linked change on the moved entity", async () => {
    const { selected, companion, dependency } = moveWithDependency();
    const result = await ready(session());

    await act(async () => { expect(await result.current.decide(selected, "accepted")).toEqual({ status: "confirm" }); });
    const confirmation = result.current.confirmation!;
    expect(confirmation.preview.will_change).toBe(3);
    expect(confirmation.preview.closure.map(({ change_id }) => change_id).sort()).toEqual([companion.change_id, dependency.change_id].sort());
    expect(confirmationCopy(confirmation)).toEqual({
      title: "Accept 2 changes?", confirmLabel: "Accept 2 changes",
      lines: ["Also accepts 1 linked change on Security deposit."], total: 2,
    });

    await act(async () => { expect(await result.current.confirm()).toMatchObject({ status: "saved", updated: 3, closureApplied: 2 }); });
  });

  it("recounts the move and its linked changes after the head moves", async () => {
    const { selected, companion, dependency } = moveWithDependency();
    const preview = vi.spyOn(backend, "previewDecisions");
    const write = vi.spyOn(backend, "setDecisions");
    const result = await ready(session());
    const original = result.current.pair!;
    await act(async () => { expect(await result.current.decide(selected, "accepted")).toEqual({ status: "confirm" }); });
    expect(result.current.confirmation?.preview.will_change).toBe(3);

    await fixture.setDecisions(original, [{ change_id: dependency.change_id, decision: "accepted" }]);
    await moveHead();
    await act(async () => { expect(await result.current.confirm()).toEqual({ status: "confirm" }); });
    expect(write).toHaveBeenCalledTimes(1);
    expect(preview).toHaveBeenCalledTimes(2);
    const refreshed = result.current.confirmation!;
    expect(refreshed.preview).toBe(await preview.mock.results[1].value);
    expect(refreshed.preview).toMatchObject({ will_change: 2, closure: [{ change_id: companion.change_id }] });
    expect(result.current.pair?.head_sha).not.toBe(original.head_sha);
    expect(confirmationCopy(refreshed)).toEqual({
      title: "Accept 1 change?", confirmLabel: "Accept 1 change", total: 1,
      lines: ["The draft changed after you confirmed. Check the counts, then confirm again."],
    });

    await act(async () => { expect(await result.current.confirm()).toMatchObject({ status: "saved", updated: 2, closureApplied: 1 }); });
    expect(write.mock.calls[1][0].head_sha).toBe(preview.mock.calls[1][0].head_sha);
  });

  it("explains an unverified move count when the parent changes cannot be loaded", async () => {
    const selected = pick(await items(), "Security deposit", "parent_added");
    vi.spyOn(backend, "compare").mockImplementation((query) => {
      if (query.entity?.includes(selected.entity.iri)) return Promise.reject(new Error("Parent changes unavailable"));
      return fixture.compare(query);
    });
    const result = await ready(session());

    await act(async () => { expect(await result.current.decide(selected, "accepted")).toEqual({ status: "confirm" }); });
    expect(confirmationCopy(result.current.confirmation!)).toMatchObject({
      title: "Accept changes?", confirmLabel: "Accept changes",
      lines: ["Could not verify the number of changes in this parent move."],
    });
    await act(async () => { expect(await result.current.confirm()).toMatchObject({ status: "saved", updated: 2 }); });
  });

  it("reverses a rejected class only through the confirmation that names it", async () => {
    const result = await ready(session());
    const all = await items();
    const added = pick(all, "Rent escalation clause", "entity_added");
    await fixture.setDecisions(result.current.pair!, [{ change_id: added.change_id, decision: "rejected" }]);
    const label = pick(all, "Rent escalation clause", "label_added", "en");
    await act(async () => { await result.current.decide(label, "accepted"); });
    expect(result.current.confirmation!.preview.reverses_rejections).toMatchObject([{ change_id: added.change_id }]);
    const write = vi.spyOn(backend, "setDecisions");
    await act(async () => { await result.current.confirm(); });
    expect(write.mock.calls[0][2]).toEqual({ reverse_rejections: true });
    expect((await fixture.compare({ ...refs, decision: ["accepted"] })).total).toBe(2);
  });

  it("previews every bulk write, waits for confirmation, and never overwrites a rejection by default", async () => {
    const result = await ready(session({ language: ["es"] }));
    const tenant = pick(await items(), "Tenant", "label_added", "es");
    await fixture.setDecisions(result.current.pair!, [{ change_id: tenant.change_id, decision: "rejected" }]);
    const preview = vi.spyOn(backend, "previewDecisions");
    const write = vi.spyOn(backend, "setDecisionsByFilter");
    await act(async () => { expect(await result.current.bulk("accepted")).toEqual({ status: "confirm" }); });
    expect(preview).toHaveBeenCalledTimes(1);
    expect(write).not.toHaveBeenCalled();
    expect(result.current.confirmation).toMatchObject({ kind: "bulk", overwrite: false, scope: "Spanish", preview: { will_change: 10, will_overwrite: 0 } });
    await act(async () => { expect(await result.current.confirm()).toMatchObject({ status: "saved", updated: 10 }); });
    expect(write.mock.calls[0][3]).toEqual({});
    expect((await fixture.compare({ ...refs, decision: ["rejected"] })).total).toBe(1);
    expect(result.current.announcement).toBe("Accepted 10 changes.");
  });

  it("sends expected_count only with a confirmed overwrite", async () => {
    const result = await ready(session({ language: ["es"], decision: ["accepted", "rejected"] }));
    await fixture.setDecisionsByFilter(result.current.pair!, "accepted", { language: ["es"] });
    const write = vi.spyOn(backend, "setDecisionsByFilter");
    await act(async () => { await result.current.bulk("rejected", { overwrite: true }); });
    expect(result.current.confirmation).toMatchObject({ overwrite: true, preview: { will_overwrite: 11 } });
    await act(async () => { await result.current.confirm(); });
    expect(write.mock.calls[0][3]).toEqual({ overwrite: true, expected_count: 11 });
    expect((await fixture.compare({ ...refs, decision: ["rejected"] })).total).toBe(11);
  });

  it("previews again instead of writing twice when a bulk write meets moved refs", async () => {
    const result = await ready(session({ language: ["de"] }));
    await act(async () => { await result.current.bulk("accepted"); });
    expect(result.current.confirmation!.preview.will_change).toBe(11);
    // The head moves after the reviewer saw the counts.
    const landlord = pick(await items(), "Landlord", "annotation_added");
    fixture.editHead(landlord.change_id, "Lessor (owner)");
    const write = vi.spyOn(backend, "setDecisionsByFilter");
    const preview = vi.spyOn(backend, "previewDecisions");
    await act(async () => { expect(await result.current.confirm()).toEqual({ status: "confirm" }); });
    expect(write).toHaveBeenCalledTimes(1);
    expect(preview).toHaveBeenCalledTimes(1);
    expect(preview.mock.calls[0][0].head_sha).not.toBe(write.mock.calls[0][0].head_sha);
    expect(result.current.confirmation).toMatchObject({ again: "refs_moved" });
    expect((await fixture.compare({ ...refs, decision: ["accepted"] })).total).toBe(0);

    await act(async () => { expect(await result.current.confirm()).toMatchObject({ status: "saved", updated: 11 }); });
    expect(write).toHaveBeenCalledTimes(2);
  });

  it("counts a change that arrived on the moved head in the new preview", async () => {
    const extra: CompareItem = { ...pick(buildDemoItems(), "Tenant", "label_added", "de"), change_id: "e".repeat(32), entity: { iri: "https://folio.example/Landlord", type: "class", label: "Landlord" }, after: { kind: "literal", value: "Verpächter", language: "de", datatype: null } };
    const grown = createFixtureBackend({ items: [...buildDemoItems(), extra], hierarchy: buildDemoHierarchy() });
    const result = await ready(session({ language: ["de"] }));
    await act(async () => { await result.current.bulk("accepted"); });
    expect(result.current.confirmation!.preview.will_change).toBe(11);
    const movedSha = "f".repeat(40);
    const write = vi.spyOn(backend, "setDecisionsByFilter").mockRejectedValueOnce(
      new ApiError(409, "", JSON.stringify({ detail: { message: "moved", base_sha: "b".repeat(40), head_sha: movedSha } })));
    vi.spyOn(backend, "previewDecisions").mockImplementation((pair, request) => grown.previewDecisions({ ...pair, head_sha: (pair.head_sha === movedSha ? "a".repeat(39) + "1" : pair.head_sha) }, request));
    await act(async () => { await result.current.confirm(); });
    expect(write).toHaveBeenCalledTimes(1);
    expect(result.current.confirmation).toMatchObject({ again: "refs_moved", preview: { will_change: 12 } });
  });

  it("reports how many changes a failed bulk write decided and offers a retry", async () => {
    const result = await ready(session({ language: ["es"] }));
    await act(async () => { await result.current.bulk("accepted"); });
    const pair = result.current.pair!;
    // The write decides four changes, then fails.
    vi.spyOn(backend, "setDecisionsByFilter").mockImplementationOnce(async () => {
      const some = (await fixture.compare({ ...refs, language: ["es"], limit: 4 })).items;
      await fixture.setDecisions(pair, some.map(({ change_id }) => ({ change_id, decision: "accepted" as const })));
      throw new ApiError(503, "", JSON.stringify({ detail: "The decision store is unavailable." }));
    });
    await act(async () => { expect(await result.current.confirm()).toEqual({ status: "error" }); });
    expect(result.current.bulkFailure).toMatchObject({ decided: 4, remaining: 7, message: "The decision store is unavailable." });
    await act(async () => { expect(await result.current.retryBulk()).toEqual({ status: "confirm" }); });
    expect(result.current.confirmation!.preview.will_change).toBe(7);
    await act(async () => { await result.current.confirm(); });
    expect(result.current.bulkFailure).toBeUndefined();
    expect((await fixture.compare({ ...refs, decision: ["accepted"] })).total).toBe(11);
  });

  it("revises one proposal without raising the draft-changed banner", async () => {
    const result = await ready(session());
    const lease = pick(await items(), "Lease", "label_added", "es");
    await act(async () => { await result.current.decide(lease, "accepted"); });
    let revised: Awaited<ReturnType<typeof result.current.revise>>;
    await act(async () => { revised = await result.current.revise(lease.change_id); });
    expect(revised).toMatchObject({ supersedes: { change_id: lease.change_id, decision: "accepted" } });
    expect(result.current.headMoved).toBe(false);
    await waitFor(() => expect(result.current.needsRenewalCount).toBe(1));
    await waitFor(() => expect(result.current.pair!.head_sha).toBe(revised!.head_sha));
    const tenant = pick(await items(), "Tenant", "label_added", "es");
    await act(async () => { expect(await result.current.decide(tenant, "accepted")).toMatchObject({ status: "saved" }); });
  });

  it("does not claim an earlier decision when the revised proposal had none", async () => {
    const result = await ready(session());
    const lease = pick(await items(), "Lease", "label_added", "es");
    let revised: Awaited<ReturnType<typeof result.current.revise>>;
    await act(async () => { revised = await result.current.revise(lease.change_id); });
    // The contract always names the replaced change; `decision` says whether a mark fell.
    expect(revised!.supersedes).toEqual({ change_id: lease.change_id, decision: null });
    expect(result.current.announcement).toBe("AI revised the proposal. Decide the new proposal.");
  });

  it("keeps a change whose decision went stale in the total and counts it as open", async () => {
    // The API leaves stale marks out of `by_decision`; the total still holds the change.
    backend.compare = async (query) => {
      const response = await fixture.compare(query);
      const { undecided = 0, ...rest } = response.summary.by_decision;
      return { ...response, summary: { ...response.summary, by_decision: { ...rest, undecided: undecided - 2 } } };
    };
    const result = await ready(session());
    const total = (await items()).length - 1;
    await waitFor(() => expect(result.current.counts).toEqual({ accepted: 0, rejected: 0, undecided: total, decided: 0, total }));
  });

  it("reads the move counts again only after a decision that can change them", async () => {
    const moveReads = vi.fn();
    backend.compare = (query) => {
      if (query.change_type?.includes("parent_added") && query.change_type.includes("parent_removed")) moveReads();
      return fixture.compare(query);
    };
    const result = await ready(session());
    await waitFor(() => expect(moveReads).toHaveBeenCalledTimes(1));
    const all = await items();
    await act(async () => { await result.current.decide(pick(all, "Lease", "label_added", "es"), "accepted"); });
    await waitFor(() => expect(result.current.counts!.accepted).toBe(1));
    expect(moveReads).toHaveBeenCalledTimes(1);
    // A move's parent change does alter them.
    await act(async () => { await result.current.decide(pick(all, "Security deposit", "parent_added"), "accepted"); });
    await act(async () => { await result.current.confirm(); });
    await waitFor(() => expect(moveReads.mock.calls.length).toBeGreaterThan(1));
  });

  it("opens a pull request, then shows it as existing and updates it instead of opening a second", async () => {
    const result = await ready(session());
    const all = await items();
    await act(async () => { await result.current.decide(pick(all, "Tenant", "label_added", "es"), "accepted"); });
    await waitFor(() => expect(result.current.counts?.accepted).toBe(1));
    expect(result.current.existingPullRequest).toBeUndefined();
    await act(async () => { await result.current.createPullRequest("Title"); });
    expect(result.current.pullRequest).toMatchObject({ pull_request_number: 41, already_existed: false, left_out: { undecided: all.length - 1 } });
    expect(result.current.announcement).toBe("Opened pull request #41.");
    await waitFor(() => expect(result.current.summary?.pull_request).toMatchObject({ number: 41 }));
    await act(async () => { await result.current.createPullRequest("Title"); });
    expect(result.current.pullRequest).toMatchObject({ pull_request_number: 41, already_existed: true });
    expect(result.current.announcement).toBe("Updated pull request #41.");
  });

  it("blocks every write for a viewer", async () => {
    const result = await ready(session({}, false));
    const write = vi.spyOn(backend, "setDecisions");
    await act(async () => { expect(await result.current.decide((await items())[0], "accepted")).toEqual({ status: "blocked" }); });
    await act(async () => { expect(await result.current.bulk("accepted")).toEqual({ status: "blocked" }); });
    expect(write).not.toHaveBeenCalled();
    expect(result.current.counts?.total).toBeGreaterThan(0);
  });
});

describe("supersededBy", () => {
  it("reads the replacement a change_superseded refusal names", () => {
    const refusal = new ApiError(409, "", JSON.stringify({ detail: { code: "change_superseded", change_id: "a".repeat(32), superseded_by: "b".repeat(32) } }));
    expect(supersededBy(refusal)).toEqual({ changeId: "a".repeat(32), by: "b".repeat(32) });
  });

  it("ignores other refusals and a malformed replacement", () => {
    expect(supersededBy(new ApiError(409, "", JSON.stringify({ detail: { code: "count_mismatch", will_overwrite: 2 } })))).toBeUndefined();
    expect(supersededBy(new ApiError(409, "", JSON.stringify({ detail: { code: "change_superseded", superseded_by: "../x" } })))).toBeUndefined();
  });
});
