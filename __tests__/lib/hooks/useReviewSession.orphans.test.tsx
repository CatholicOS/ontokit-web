import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeCompareFilters, type CompareBackend, type CompareFilters, type CompareItem } from "@/lib/api/compare";
import { ApiError } from "@/lib/api/client";
import { createFixtureBackend, type FixtureBackend } from "@/lib/compare/fixtureBackend";
import { COMPARE_DEMO_BASE, COMPARE_DEMO_HEAD, buildOrphanDemoHierarchy, buildOrphanDemoItems } from "@/lib/compare/fixtures";
import { useReviewSession } from "@/lib/hooks/useReviewSession";

const refs = { base: COMPARE_DEMO_BASE, head: COMPARE_DEMO_HEAD };
const ns = "https://folio.example/";
let fixture: FixtureBackend;
let backend: CompareBackend;
let client: QueryClient;
const announced: string[] = [];

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function session(filters: CompareFilters = {}) {
  const normalized = normalizeCompareFilters(filters);
  return renderHook(() => useReviewSession({
    projectId: "project-1", backend, viewer: "account:reviewer", ...refs, filters: normalized, canReview: true, trackRenewal: true,
    onAnnounce: (message) => announced.push(message),
  }), { wrapper });
}

async function ready(view: ReturnType<typeof session>) {
  await waitFor(() => expect(view.result.current.pair).toBeDefined());
  return view.result;
}
const items = async () => (await fixture.compare({ ...refs, limit: 500 })).items;
const pick = (all: CompareItem[], label: string, type: string, parent?: string) =>
  all.find((item) => item.entity.label === label && item.change_type === type && (parent === undefined || item.after?.value === `${ns}${parent}`))!;
const rejectedCount = async () => (await items()).filter((item) => item.decision?.decision === "rejected").length;
const apiError = (status: number, detail: unknown) => new ApiError(status, "", JSON.stringify({ detail }));

beforeEach(() => {
  announced.length = 0;
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  fixture = createFixtureBackend({ items: buildOrphanDemoItems(), hierarchy: buildOrphanDemoHierarchy() });
  backend = { ...fixture };
});

afterEach(() => client.clear());

describe("useReviewSession: classes left without a parent", () => {
  it("asks before the write, and Cancel leaves every decision as it was", async () => {
    const result = await ready(session());
    const write = vi.spyOn(backend, "setDecisions");
    const sublease = pick(await items(), "Sublease", "entity_added");
    await act(async () => { expect((await result.current.decide(sublease, "rejected")).status).toBe("confirm"); });
    expect(write).not.toHaveBeenCalled();
    // One dialog: the orphan question replaces the closure confirmation and carries its counts.
    expect(result.current.confirmation).toBeUndefined();
    expect(result.current.orphanPrompt).toMatchObject({ guard: "reject", kind: "single", decision: "rejected" });
    expect(result.current.orphanPrompt!.orphans.map(({ label }) => label)).toEqual(["Commercial sublease", "Residential sublease"]);
    expect(result.current.orphanPrompt!.confirmation!.preview.will_change).toBe(6);
    act(() => result.current.cancelOrphans());
    expect(result.current.orphanPrompt).toBeUndefined();
    expect(await rejectedCount()).toBe(0);
  });

  it("rejects the children too, with the count the preview promised", async () => {
    const result = await ready(session());
    const write = vi.spyOn(backend, "setDecisions");
    await act(async () => { await result.current.decide(pick(await items(), "Sublease", "entity_added"), "rejected"); });
    await act(async () => { expect(await result.current.resolveOrphans({ policy: "reject_descendants" })).toMatchObject({ status: "saved", updated: 10 }); });
    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.calls[0][2]).toEqual({ orphan_policy: "reject_descendants" });
    expect(result.current.orphanPrompt).toBeUndefined();
    expect(await rejectedCount()).toBe(10);
    expect(announced.at(-1)).toBe("Rejected 10 changes, including Commercial sublease and Residential sublease.");
    // A cascade is not a one-step undo.
    expect(result.current.undoLabel).toBeUndefined();
  });

  it("uses the reparent write's new head for every later call, without a draft-changed banner", async () => {
    const result = await ready(session());
    const before = result.current.pair!.head_sha;
    await act(async () => { await result.current.decide(pick(await items(), "Sublease", "entity_added"), "rejected"); });
    const write = vi.spyOn(backend, "setDecisions");
    await act(async () => { expect((await result.current.resolveOrphans({ policy: "reparent", parent: `${ns}Contract` })).status).toBe("saved"); });
    expect(write.mock.calls[0][2]).toEqual({ orphan_policy: "reparent", orphan_parent: `${ns}Contract` });
    const head = (await fixture.compare({ ...refs, limit: 1 })).head_sha;
    expect(head).not.toBe(before);
    await waitFor(() => expect(result.current.pair!.head_sha).toBe(head));
    expect(result.current.headMoved).toBe(false);
    expect(result.current.error).toBeUndefined();

    // The next write goes out against the new head and lands first time.
    write.mockClear();
    const tenant = pick(await items(), "Tenant", "annotation_added");
    await act(async () => { expect((await result.current.decide(tenant, "accepted")).status).toBe("saved"); });
    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.calls[0][0].head_sha).toBe(head);
    expect(result.current.headMoved).toBe(false);
  });

  it("omits orphan_parent when the reviewer keeps each class's suggested parent", async () => {
    const result = await ready(session());
    await act(async () => { await result.current.decide(pick(await items(), "Sublease", "entity_added"), "rejected"); });
    const write = vi.spyOn(backend, "setDecisions");
    await act(async () => { await result.current.resolveOrphans({ policy: "reparent" }); });
    expect(write.mock.calls[0][2]).toEqual({ orphan_policy: "reparent" });
    expect(pick(await items(), "Residential sublease", "parent_added", "Lease").decision?.decision).toBe("accepted");
  });

  it("decides later: flags the classes and counts them", async () => {
    const result = await ready(session());
    await act(async () => { await result.current.decide(pick(await items(), "Sublease", "entity_added"), "rejected"); });
    await act(async () => { await result.current.resolveOrphans({ policy: "leave_undecided" }); });
    await waitFor(() => expect(result.current.needsParentCount).toBe(2));
    expect(await result.current.firstNeedsParent()).toBe(`${ns}CommercialSublease`);
    expect(announced.at(-1)).toContain("need a parent before they reach the pull request");
  });

  it("remembers a choice for the session, applies it without asking, and forgets it on request", async () => {
    const result = await ready(session());
    await act(async () => { await result.current.decide(pick(await items(), "Sublease", "entity_added"), "rejected"); });
    await act(async () => { await result.current.resolveOrphans({ policy: "reject_descendants", remember: true }); });
    expect(result.current.rememberedOrphanPolicy).toBe("reject_descendants");

    // Clear the rejection, then reject again: no dialog this time.
    await act(async () => { await result.current.bulk(null, { filters: { subtree: `${ns}Sublease` }, preconfirmed: true }); });
    expect(await rejectedCount()).toBe(0);
    const write = vi.spyOn(backend, "setDecisions");
    await act(async () => { expect((await result.current.decide(pick(await items(), "Sublease", "entity_added"), "rejected")).status).toBe("saved"); });
    expect(result.current.orphanPrompt).toBeUndefined();
    expect(write.mock.calls[0][2]).toEqual({ orphan_policy: "reject_descendants" });
    expect(announced.at(-1)).toContain("Your saved choice for classes without a parent applied; 10 changes decided.");

    act(() => result.current.forgetOrphanPolicy());
    expect(result.current.rememberedOrphanPolicy).toBeUndefined();
  });

  it("does not remember a choice the reviewer did not ask to keep", async () => {
    const result = await ready(session());
    await act(async () => { await result.current.decide(pick(await items(), "Sublease", "entity_added"), "rejected"); });
    await act(async () => { await result.current.resolveOrphans({ policy: "leave_undecided" }); });
    expect(result.current.rememberedOrphanPolicy).toBeUndefined();
  });

  it("asks once for a whole bulk reject, with the batch's totals", async () => {
    const result = await ready(session());
    const write = vi.spyOn(backend, "setDecisionsByFilter");
    await act(async () => { expect((await result.current.bulk("rejected", { filters: { entity: [`${ns}Sublease`] } })).status).toBe("confirm"); });
    expect(write).not.toHaveBeenCalled();
    expect(result.current.confirmation).toBeUndefined();
    expect(result.current.orphanPrompt).toMatchObject({ kind: "bulk", guard: "reject" });
    expect(result.current.orphanPrompt!.orphans).toHaveLength(2);
    // Three changes on the class, three child links in the closure.
    expect(result.current.orphanPrompt!.confirmation!.preview.will_change).toBe(6);
    await act(async () => { expect((await result.current.resolveOrphans({ policy: "reject_descendants" })).status).toBe("saved"); });
    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.calls[0][3]).toMatchObject({ orphan_policy: "reject_descendants" });
    expect(await rejectedCount()).toBe(10);
  });

  it("opens the dialog from the 409 when no preview ran first", async () => {
    const result = await ready(session());
    const real = backend.previewDecisions;
    // An older preview that reports no orphans: the write's refusal is the fallback.
    const preview = vi.spyOn(backend, "previewDecisions").mockImplementationOnce(async (pair, request) => ({ ...(await real(pair, request)), orphans: [], closure: [] }));
    await act(async () => { expect((await result.current.decide(pick(await items(), "Sublease", "entity_added"), "rejected")).status).toBe("confirm"); });
    expect(preview).toHaveBeenCalledTimes(2);
    expect(result.current.orphanPrompt!.orphans).toHaveLength(2);
    expect(await rejectedCount()).toBe(0);
  });

  it("guards the reverse: accepting a class whose parent was rejected offers a move", async () => {
    const result = await ready(session());
    await act(async () => { await result.current.decide(pick(await items(), "Sublease", "entity_added"), "rejected"); });
    await act(async () => { await result.current.resolveOrphans({ policy: "leave_undecided" }); });
    const child = pick(await items(), "Residential sublease", "entity_added");
    await act(async () => { expect((await result.current.decide(child, "accepted")).status).toBe("confirm"); });
    expect(result.current.orphanPrompt).toMatchObject({ guard: "accept", kind: "single", rejectedParents: ["Sublease"] });
    expect(child.needs_parent).toBe(true);
    await act(async () => { expect((await result.current.resolveOrphans({ policy: "reparent" })).status).toBe("saved"); });
    expect(announced.at(-1)).toBe("Accepted and moved Residential sublease. 2 changes decided.");
    await waitFor(() => expect(result.current.needsParentCount).toBe(1));
  });

  it("opens the same move from a Needs parent row", async () => {
    const result = await ready(session());
    await act(async () => { await result.current.decide(pick(await items(), "Sublease", "entity_added"), "rejected"); });
    await act(async () => { await result.current.resolveOrphans({ policy: "leave_undecided" }); });
    const write = vi.spyOn(backend, "setDecisions");
    await act(async () => { expect((await result.current.chooseParent(pick(await items(), "Commercial sublease", "entity_added"))).status).toBe("confirm"); });
    expect(write).not.toHaveBeenCalled();
    expect(result.current.orphanPrompt).toMatchObject({ guard: "accept" });
    expect(result.current.orphanPrompt!.orphans[0].label).toBe("Commercial sublease");
  });

  it("shows an invalid parent at the picker and keeps the dialog open", async () => {
    const result = await ready(session());
    await act(async () => { await result.current.decide(pick(await items(), "Sublease", "entity_added"), "rejected"); });
    await act(async () => { expect((await result.current.resolveOrphans({ policy: "reparent", parent: `${ns}Sublease` })).status).toBe("confirm"); });
    expect(result.current.orphanPrompt!.problem).toEqual({ kind: "parent", message: "The parent must be a class that stays in the ontology." });
    expect(result.current.error).toBeUndefined();
    expect(await rejectedCount()).toBe(0);
    // A valid parent then lands.
    await act(async () => { expect((await result.current.resolveOrphans({ policy: "reparent", parent: `${ns}Contract` })).status).toBe("saved"); });
    expect(result.current.orphanPrompt).toBeUndefined();
  });

  it("offers a retry when the draft cannot take the new link, and the retry lands", async () => {
    const result = await ready(session());
    await act(async () => { await result.current.decide(pick(await items(), "Sublease", "entity_added"), "rejected"); });
    fixture.failNextReparent();
    await act(async () => { expect((await result.current.resolveOrphans({ policy: "reparent" })).status).toBe("confirm"); });
    expect(result.current.orphanPrompt!.problem).toEqual({ kind: "retry", message: "The draft could not take the new parent link. Nothing was saved. Try again." });
    expect(await rejectedCount()).toBe(0);
    await act(async () => { expect((await result.current.resolveOrphans({ policy: "reparent" })).status).toBe("saved"); });
  });

  it("asks again instead of writing when the draft moves under the open dialog", async () => {
    const result = await ready(session());
    await act(async () => { await result.current.decide(pick(await items(), "Sublease", "entity_added"), "rejected"); });
    fixture.editHead(pick(await items(), "Statute", "definition_changed").change_id, "A law a legislature enacts.");
    await act(async () => { expect((await result.current.resolveOrphans({ policy: "reject_descendants" })).status).toBe("confirm"); });
    expect(result.current.orphanPrompt).toMatchObject({ again: "refs_moved" });
    expect(result.current.headMoved).toBe(true);
    expect(await rejectedCount()).toBe(0);
    await act(async () => { expect((await result.current.resolveOrphans({ policy: "reject_descendants" })).status).toBe("saved"); });
  });

  it("asks again when the API refuses the chosen policy", async () => {
    const result = await ready(session());
    const all = await items();
    const orphans = (await fixture.previewDecisions(result.current.pair!, { decision: "rejected", change_ids: [pick(all, "Sublease", "entity_added").change_id] })).orphans!;
    await act(async () => { await result.current.decide(pick(all, "Sublease", "entity_added"), "rejected"); });
    vi.spyOn(backend, "setDecisions").mockRejectedValueOnce(apiError(409, { code: "orphans_need_decision", orphans: [{ ...orphans[0], added_in_draft: false }] }));
    await act(async () => { expect((await result.current.resolveOrphans({ policy: "reject_descendants" })).status).toBe("confirm"); });
    expect(result.current.orphanPrompt).toMatchObject({ again: "policy_refused" });
    expect(result.current.orphanPrompt!.orphans).toHaveLength(1);
  });

  it("reports classes the pull request left out for lacking a parent", async () => {
    const result = await ready(session());
    const all = await items();
    await act(async () => { await result.current.decide(pick(all, "Sublease", "entity_added"), "rejected"); });
    await act(async () => { await result.current.resolveOrphans({ policy: "leave_undecided" }); });
    await act(async () => { await result.current.createPullRequest(); });
    expect(result.current.pullRequestError).toBe("No pull request yet: every accepted change sits on a class without a parent.");
    expect(result.current.leftOutNeedsParent).toBe(2);
    await act(async () => { await result.current.decide(pick(await items(), "Tenant", "annotation_added"), "accepted"); });
    await act(async () => { await result.current.createPullRequest(); });
    expect(result.current.pullRequest?.left_out?.needs_parent).toBe(2);
    expect(result.current.leftOutNeedsParent).toBe(2);
  });

  it("shows what the cascade overturns and sends overwrite on confirm", async () => {
    const result = await ready(session());
    const all = await items();
    const sublease = pick(all, "Sublease", "entity_added");
    await fixture.setDecisions(result.current.pair!, [{ change_id: pick(all, "Commercial sublease", "label_added").change_id, decision: "accepted" }]);
    const write = vi.spyOn(backend, "setDecisions");
    await act(async () => { await result.current.decide(sublease, "rejected"); });
    expect(write).not.toHaveBeenCalled();
    expect(result.current.orphanPrompt!.cascade).toEqual({ changes: 4, will_overwrite: { accepted: 2, rejected: 0 } });
    await act(async () => {
      expect(await result.current.resolveOrphans({ policy: "reject_descendants", overwrite: true })).toMatchObject({ status: "saved", updated: 10 });
    });
    expect(write.mock.calls[0][2]).toEqual({ orphan_policy: "reject_descendants", overwrite: true });
    expect(pick(await items(), "Commercial sublease", "label_added").decision?.decision).toBe("rejected");
  });

  it("asks again, with the count, when an acceptance lands between the preview and the write", async () => {
    const result = await ready(session());
    const all = await items();
    await act(async () => { await result.current.decide(pick(all, "Sublease", "entity_added"), "rejected"); });
    expect(result.current.orphanPrompt!.cascade?.will_overwrite?.accepted).toBe(0);
    // Another reviewer's acceptance arrives while the dialog is open.
    await fixture.setDecisions(result.current.pair!, [{ change_id: pick(all, "Commercial sublease", "label_added").change_id, decision: "accepted" }]);
    const write = vi.spyOn(backend, "setDecisions");
    await act(async () => { expect((await result.current.resolveOrphans({ policy: "reject_descendants" })).status).toBe("confirm"); });
    expect(result.current.orphanPrompt).toMatchObject({ again: "overturns", cascade: { will_overwrite: { accepted: 2 } } });
    expect(await rejectedCount()).toBe(0);
    await act(async () => { expect(await result.current.resolveOrphans({ policy: "reject_descendants", overwrite: true })).toMatchObject({ status: "saved", updated: 10 }); });
    expect(write.mock.calls.at(-1)![2]).toEqual({ orphan_policy: "reject_descendants", overwrite: true });
  });

  it("shows the question closing on Cancel and keeps the action wrappers fixed", async () => {
    const result = await ready(session());
    const all = await items();
    const { resolveOrphans, chooseParent, firstNeedsParent } = result.current;
    await act(async () => { await result.current.decide(pick(all, "Sublease", "entity_added"), "rejected"); });
    expect(result.current.orphanPrompt).toBeTruthy();
    // Cancel changes nothing but the prompt: the memoized session must still publish it.
    act(() => result.current.cancelOrphans());
    expect(result.current.orphanPrompt).toBeUndefined();
    expect(result.current.resolveOrphans).toBe(resolveOrphans);
    expect(result.current.chooseParent).toBe(chooseParent);
    expect(result.current.firstNeedsParent).toBe(firstNeedsParent);
    expect(await rejectedCount()).toBe(0);
  });

  it("writes once when the answer is submitted twice", async () => {
    const result = await ready(session());
    const all = await items();
    await act(async () => { await result.current.decide(pick(all, "Sublease", "entity_added"), "rejected"); });
    const write = vi.spyOn(backend, "setDecisions");
    await act(async () => {
      const [first, second] = await Promise.all([
        result.current.resolveOrphans({ policy: "leave_undecided" }),
        result.current.resolveOrphans({ policy: "leave_undecided" }),
      ]);
      expect(first.status).toBe("saved");
      expect(second.status).toBe("blocked");
    });
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("marks a move the reviewer asked for, so the dialog can say it also accepts the class", async () => {
    const result = await ready(session());
    const all = await items();
    await act(async () => { await result.current.decide(pick(all, "Sublease", "entity_added"), "rejected"); });
    await act(async () => { await result.current.resolveOrphans({ policy: "leave_undecided" }); });
    const flagged = pick(await items(), "Commercial sublease", "entity_added");
    expect(flagged.needs_parent).toBe(true);
    await act(async () => { expect((await result.current.chooseParent(flagged)).status).toBe("confirm"); });
    expect(result.current.orphanPrompt).toMatchObject({ guard: "accept", intent: "choose_parent" });
    await act(async () => { await result.current.resolveOrphans({ policy: "reparent" }); });
    const after = await items();
    expect(pick(after, "Commercial sublease", "entity_added").decision?.decision).toBe("accepted");
    // The move decides the class and its link only; its label waits for the reviewer.
    expect(pick(after, "Commercial sublease", "label_added").decision ?? null).toBeNull();
  });

  it("never sends a bare overwrite on a batch: the API reads it as a decided-filter overwrite and refuses", async () => {
    const result = await ready(session());
    const all = await items();
    await fixture.setDecisions(result.current.pair!, [{ change_id: pick(all, "Commercial sublease", "label_added").change_id, decision: "accepted" }]);
    await act(async () => { expect((await result.current.bulk("rejected", { filters: { entity: [`${ns}Sublease`] } })).status).toBe("confirm"); });
    expect(result.current.orphanPrompt).toMatchObject({ kind: "bulk", cascade: { will_overwrite: { accepted: 2 } } });
    const write = vi.spyOn(backend, "setDecisionsByFilter");
    // Even if a caller asks for it, the batch body carries no cascade overwrite; the refusal re-asks and stores nothing.
    await act(async () => { expect((await result.current.resolveOrphans({ policy: "reject_descendants", overwrite: true })).status).toBe("confirm"); });
    expect(write.mock.calls[0][3]).not.toHaveProperty("overwrite");
    expect(result.current.orphanPrompt).toBeTruthy();
    expect(await rejectedCount()).toBe(0);
    // The choice that overturns nothing goes through.
    await act(async () => { expect((await result.current.resolveOrphans({ policy: "leave_undecided" })).status).toBe("saved"); });
  });
});
