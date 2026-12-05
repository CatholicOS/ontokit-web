import { describe, expect, it } from "vitest";
import type { Orphan } from "@/lib/api/compare";
import { ApiError } from "@/lib/api/client";
import {
  allowedPolicies,
  batchOverturns,
  cascadeOfError,
  cascadeRefused,
  overturnNote,
  readCascade,
  invalidOrphanParent,
  leftOutNeedsParent,
  needsParentLabel,
  orphanAnnouncement,
  orphanConfirmLabel,
  orphanLine,
  orphanTitle,
  policyWrites,
  policyDescription,
  orphanWriteCount,
  orphansNeedingDecision,
  parentChoices,
  recommendationReason,
  recommendedPolicy,
  rejectChildrenBlocked,
  rememberedApplies,
  sharedSuggestion,
} from "@/lib/compare/orphans";

const animal = { iri: "http://example.test/Animal", label: "Animal kingdom", reason: "parent of the rejected class" };
const thing = { iri: "http://example.test/Thing", label: "Thing", reason: "parent in the base ontology" };
const orphan = (label: string, extra: Partial<Orphan> = {}): Orphan => ({
  iri: `http://example.test/${label}`, label, change_ids: [`${label}-decl`, `${label}-label`, `${label}-link`],
  added_in_draft: true, descendant_count: 0, surviving_parents: [], suggested_parents: [animal], ...extra,
});
const gecko = orphan("Gecko");
const iguana = orphan("Iguana");
const existing = orphan("Lizard", { added_in_draft: false, suggested_parents: [thing] });
const error = (status: number, detail: unknown) => new ApiError(status, "", JSON.stringify({ detail }));

describe("orphan errors", () => {
  it("reads the orphans a 409 orphans_need_decision names", () => {
    expect(orphansNeedingDecision(error(409, { code: "orphans_need_decision", orphans: [gecko] }))).toEqual([gecko]);
    expect(orphansNeedingDecision(error(409, { code: "closure_rejected", reverses_rejections: [] }))).toBeUndefined();
    expect(orphansNeedingDecision(error(422, { code: "orphans_need_decision", orphans: [gecko] }))).toBeUndefined();
    expect(orphansNeedingDecision(new Error("offline"))).toBeUndefined();
  });

  it("reads an invalid_orphan_parent message and supplies one when the body has none", () => {
    expect(invalidOrphanParent(error(422, { code: "invalid_orphan_parent", message: "That would create a cycle." }))).toBe("That would create a cycle.");
    expect(invalidOrphanParent(error(422, { code: "invalid_orphan_parent" }))).toBe("That class cannot be the parent. Choose another.");
    expect(invalidOrphanParent(error(422, "The cursor is not valid."))).toBeUndefined();
  });
});

describe("policies", () => {
  it("recommends rejecting the children when the draft added every one of them", () => {
    expect(recommendedPolicy([gecko, iguana], "reject")).toBe("reject_descendants");
    expect(allowedPolicies([gecko, iguana], "reject")).toEqual(["reject_descendants", "reparent", "leave_undecided"]);
    expect(recommendationReason([gecko, iguana], "reject")).toBe("The draft added these classes under the one you are rejecting.");
    expect(rejectChildrenBlocked([gecko, iguana])).toBe("");
  });

  it("recommends a new parent, and withholds rejecting, when any orphan already exists", () => {
    expect(recommendedPolicy([gecko, existing], "reject")).toBe("reparent");
    expect(allowedPolicies([gecko, existing], "reject")).toEqual(["reparent", "leave_undecided"]);
    expect(recommendationReason([gecko, existing], "reject")).toBe("Lizard already exists in the ontology and needs a parent.");
    expect(rejectChildrenBlocked([gecko, existing])).toBe("Not available: Lizard already exists in the ontology, and a review cannot reject an existing class.");
  });

  it("offers only a move when an accept would strand the class", () => {
    expect(allowedPolicies([gecko], "accept")).toEqual(["reparent"]);
    expect(recommendedPolicy([gecko], "accept")).toBe("reparent");
  });

  it("applies a remembered policy only where the API would take it", () => {
    expect(rememberedApplies(undefined, [gecko], "reject")).toBe(false);
    expect(rememberedApplies("reject_descendants", [gecko], "reject")).toBe(true);
    expect(rememberedApplies("reject_descendants", [gecko, existing], "reject")).toBe(false);
    expect(rememberedApplies("leave_undecided", [gecko, existing], "reject")).toBe(true);
    expect(rememberedApplies("reparent", [gecko], "reject")).toBe(true);
    // No suggestion means the reviewer must name a parent.
    expect(rememberedApplies("reparent", [orphan("Skink", { suggested_parents: [] })], "reject")).toBe(false);
    // An accept always asks: it moves a class the reviewer named.
    expect(rememberedApplies("reparent", [gecko], "accept")).toBe(false);
  });
});

describe("parent choices", () => {
  it("lists each suggestion once, first suggestions first", () => {
    const mixed = orphan("Skink", { suggested_parents: [thing, animal] });
    expect(parentChoices([gecko, mixed]).map(({ label }) => label)).toEqual(["Animal kingdom", "Thing"]);
    expect(sharedSuggestion([gecko, iguana])).toEqual(animal);
    expect(sharedSuggestion([gecko, mixed])).toBeUndefined();
    expect(sharedSuggestion([])).toBeUndefined();
  });
});

describe("counts", () => {
  // The API's own preview for rejecting Reptile: six writes, five of them closure.
  const preview = { will_change: 6, closure: ["Basilisk-link", "Gecko-link", "Iguana-link", "Reptile-label", "Reptile-link"].map((change_id) => ({ change_id, iri: "", label: "", current_decision: null })) };

  it("adds the orphans' own changes once, never the link the closure already holds", () => {
    // The API reports updated: 10 for this write.
    expect(orphanWriteCount("reject_descendants", [gecko, iguana], preview, ["Reptile-decl"])).toEqual({ changes: 10, exact: true });
  });

  it("keeps the preview's count for the policies that keep the children", () => {
    expect(orphanWriteCount("leave_undecided", [gecko, iguana], preview)).toEqual({ changes: 6, exact: true });
    expect(orphanWriteCount("reparent", [gecko, iguana], preview)).toEqual({ changes: 6, exact: true });
  });

  it("does not claim an exact count when subclasses add changes the preview does not list", () => {
    expect(orphanWriteCount("reject_descendants", [orphan("Gecko", { descendant_count: 2 })], preview).exact).toBe(false);
    expect(orphanWriteCount("reject_descendants", [gecko], undefined)).toEqual({ changes: undefined, exact: false });
  });

  it("does not count a selected change twice in a bulk write", () => {
    expect(orphanWriteCount("reject_descendants", [gecko], preview, ["Gecko-label"]).changes).toBe(7);
  });
});

describe("copy", () => {
  it("titles the dialog by what the reviewer did", () => {
    const item = { entity: { iri: "http://example.test/Reptile", type: "class", label: "Reptile" }, change_type: "entity_added" as const };
    expect(orphanTitle({ guard: "reject", kind: "single", orphans: [gecko, iguana], item })).toBe("Rejecting Reptile leaves 2 classes without a parent");
    expect(orphanTitle({ guard: "reject", kind: "single", orphans: [gecko], item })).toBe("Rejecting Reptile leaves 1 class without a parent");
    expect(orphanTitle({ guard: "reject", kind: "bulk", orphans: [gecko, iguana] })).toBe("Rejecting these changes leaves 2 classes without a parent");
    expect(orphanTitle({ guard: "accept", kind: "single", orphans: [gecko], rejectedParents: ["Reptile"] })).toBe("Gecko’s parent, Reptile, was rejected");
    expect(orphanTitle({ guard: "accept", kind: "single", orphans: [gecko] })).toBe("Gecko’s only parent was rejected");
    expect(orphanTitle({ guard: "accept", kind: "bulk", orphans: [gecko, iguana] })).toBe("Parents of 2 classes were rejected");
  });

  it("titles a move the reviewer asked for by what it does", () => {
    expect(orphanTitle({ guard: "accept", kind: "single", orphans: [gecko], intent: "choose_parent" })).toBe("Choose a parent for Gecko");
  });

  it("states what each option writes, from the API's own counts", () => {
    // The API seed: rejecting Reptile plans 6 rejections (1 chosen, 5 dependent); the cascade adds 4.
    const closure = ["Basilisk", "Gecko", "Iguana", "Reptile", "Reptile"].map((label, index) => ({ change_id: `c${index}`, iri: label, label }));
    const preview = { will_change: 6, closure } as never;
    const subject = { kind: "single" as const, orphans: [gecko, iguana] };
    const shared = "Rejects 6 changes: this one and 5 that depend on it (on Basilisk, Gecko, Iguana, and 1 other).";
    expect(policyWrites("reject_descendants", subject, preview, { changes: 4, will_overwrite: { accepted: 0 } }))
      .toEqual([shared, "Also rejects 4 more changes on Gecko and Iguana: 10 changes in all."]);
    expect(policyWrites("reparent", subject, preview, { changes: 4 }))
      .toEqual([shared, "Accepts Gecko and Iguana with their new parent links, and decides nothing else on them."]);
    expect(policyWrites("leave_undecided", subject, preview, { changes: 4 }))
      .toEqual([shared, "Decides nothing else on Gecko and Iguana; any change you accepted on them goes back to undecided."]);
    // No cascade from an older API: no invented number.
    expect(policyWrites("reject_descendants", { kind: "single", orphans: [gecko] }, preview)[1]).toBe("Also rejects every change on Gecko.");
    expect(policyWrites("reparent", { kind: "bulk", orphans: [gecko] }, { will_change: 3, closure: [] } as never))
      .toEqual(["Rejects 3 changes.", "Accepts Gecko with its new parent link, and decides nothing else on it."]);
    expect(policyWrites("reparent", subject, undefined)).toEqual([]);
  });

  it("says a move leaves the kept classes' other changes undecided", () => {
    expect(policyDescription("reparent", [gecko, iguana])).toBe("Keeps these classes. Adds each new parent link to the draft and accepts it with its class. Their other changes stay undecided.");
    expect(policyDescription("reparent", [gecko])).toBe("Keeps this class. Adds the new parent link to the draft and accepts it with the class. Its other changes stay undecided.");
  });

  it("shows a descendant count only above zero", () => {
    expect(orphanLine(gecko)).toBe("Gecko");
    expect(orphanLine({ label: "Gecko", descendant_count: 1 })).toBe("Gecko, with 1 subclass");
    expect(orphanLine({ label: "Gecko", descendant_count: 3 })).toBe("Gecko, with 3 subclasses");
  });

  it("names the action and the count on the primary button", () => {
    expect(orphanConfirmLabel("reject_descendants", "reject", [gecko, iguana], { changes: 10, exact: true })).toBe("Reject 10 changes");
    expect(orphanConfirmLabel("reject_descendants", "reject", [gecko], { changes: 10, exact: false })).toBe("Reject 10 or more changes");
    expect(orphanConfirmLabel("reparent", "reject", [gecko, iguana], { changes: 6, exact: true })).toBe("Reject 6 changes, move 2 classes");
    expect(orphanConfirmLabel("reparent", "reject", [gecko], { changes: 6, exact: true })).toBe("Reject 6 changes, move 1 class");
    expect(orphanConfirmLabel("reparent", "reject", [gecko], { changes: undefined, exact: false })).toBe("Reject and move 1 class");
    expect(orphanConfirmLabel("leave_undecided", "reject", [gecko], { changes: 6, exact: true })).toBe("Reject 6 changes");
    expect(orphanConfirmLabel("leave_undecided", "reject", [gecko], { changes: undefined, exact: false })).toBe("Reject and decide later");
    expect(orphanConfirmLabel("reparent", "accept", [gecko], { changes: 1, exact: true })).toBe("Accept and move Gecko");
  });

  it("announces what the write did", () => {
    expect(orphanAnnouncement({ policy: "reject_descendants" }, "reject", [gecko, iguana], "rejected", 10)).toBe("Rejected 10 changes, including Gecko and Iguana.");
    expect(orphanAnnouncement({ policy: "reparent" }, "reject", [gecko, iguana], "rejected", 8)).toBe("Rejected 8 changes and moved Gecko and Iguana to a new parent.");
    expect(orphanAnnouncement({ policy: "leave_undecided" }, "reject", [gecko], "rejected", 6)).toBe("Rejected 6 changes. Gecko needs a parent before it reaches the pull request.");
    expect(orphanAnnouncement({ policy: "reparent" }, "accept", [gecko], "accepted", 2)).toBe("Accepted and moved Gecko. 2 changes decided.");
  });

  it("counts classes that need a parent in plain words", () => {
    expect(needsParentLabel(1)).toBe("1 class needs a parent");
    expect(needsParentLabel(2)).toBe("2 classes need a parent");
    expect(leftOutNeedsParent(1)).toBe("1 class was left out because it has no parent.");
    expect(leftOutNeedsParent(3)).toBe("3 classes were left out because they have no parent.");
  });
});

describe("cascade counts", () => {
  const preview = { will_change: 6, closure: [] };

  it("reads a well-formed cascade and treats anything else as not reported", () => {
    expect(readCascade({ changes: 4, will_overwrite: { accepted: 2, rejected: 0 } })).toEqual({ changes: 4, will_overwrite: { accepted: 2, rejected: 0 } });
    expect(readCascade({ changes: 4 })).toEqual({ changes: 4, will_overwrite: { accepted: 0, rejected: 0 } });
    expect(readCascade({ will_overwrite: { accepted: 2 } })).toBeUndefined();
    expect(readCascade("4")).toBeUndefined();
    expect(readCascade(undefined)).toBeUndefined();
  });

  it("reads the cascade a 409 orphans_need_decision carries, and nothing from an older API", () => {
    expect(cascadeOfError(error(409, { code: "orphans_need_decision", orphans: [gecko], cascade: { changes: 3, will_overwrite: { accepted: 1 } } })))
      .toEqual({ changes: 3, will_overwrite: { accepted: 1, rejected: 0 } });
    expect(cascadeOfError(error(409, { code: "orphans_need_decision", orphans: [gecko] }))).toBeUndefined();
    expect(cascadeOfError(error(409, { code: "count_mismatch", cascade: { changes: 3 } }))).toBeUndefined();
  });

  it("says how many accepted changes the cascade overturns, and nothing when none", () => {
    expect(overturnNote({ changes: 4, will_overwrite: { accepted: 1 } })).toBe("This also overturns 1 change you accepted.");
    expect(overturnNote({ changes: 4, will_overwrite: { accepted: 2 } })).toBe("This also overturns 2 changes you accepted.");
    expect(overturnNote({ changes: 4, will_overwrite: { accepted: 0 } })).toBe("");
    expect(overturnNote(undefined)).toBe("");
  });

  it("counts the write from the API's cascade when it reports one", () => {
    const deep = orphan("Lizard", { descendant_count: 3 });
    expect(orphanWriteCount("reject_descendants", [deep], preview, [], { changes: 9 })).toEqual({ changes: 15, exact: true });
    expect(orphanWriteCount("reparent", [deep], preview, [], { changes: 9 })).toEqual({ changes: 6, exact: true });
  });

  it("never applies a remembered reject silently when it would overturn an acceptance", () => {
    expect(rememberedApplies("reject_descendants", [gecko], "reject", { changes: 3, will_overwrite: { accepted: 1 } })).toBe(false);
    expect(rememberedApplies("reject_descendants", [gecko], "reject", { changes: 3, will_overwrite: { accepted: 0 } })).toBe(true);
    expect(rememberedApplies("reparent", [gecko], "reject", { changes: 3, will_overwrite: { accepted: 1 } })).toBe(true);
  });

  it("reads the cascade a count_mismatch refusal carries, only when it overturns an acceptance", () => {
    const cascade = { changes: 4, will_overwrite: { accepted: 2, rejected: 0 } };
    expect(cascadeRefused(error(409, { code: "count_mismatch", will_overwrite: 3, cascade }))).toEqual(cascade);
    // A bulk overwrite count that moved carries no cascade and keeps its own path.
    expect(cascadeRefused(error(409, { code: "count_mismatch", will_overwrite: 3 }))).toBeUndefined();
    expect(cascadeRefused(error(409, { code: "count_mismatch", cascade: { changes: 4, will_overwrite: { accepted: 0 } } }))).toBeUndefined();
    expect(cascadeRefused(error(422, { code: "count_mismatch", cascade }))).toBeUndefined();
  });

describe("a batch whose cascade would overturn acceptances", () => {
  const cascade = { changes: 4, will_overwrite: { accepted: 2, rejected: 0 } };

  it("counts the acceptances only for a batch that is not itself an overwrite", () => {
    expect(batchOverturns({ kind: "bulk", cascade, confirmation: { overwrite: false } })).toBe(2);
    expect(batchOverturns({ kind: "bulk", cascade })).toBe(2);
    expect(batchOverturns({ kind: "single", cascade })).toBe(0);
    expect(batchOverturns({ kind: "bulk", cascade, confirmation: { overwrite: true } })).toBe(0);
    expect(batchOverturns({ kind: "bulk", cascade: { changes: 4 } })).toBe(0);
  });

  it("withholds Reject children too, says why, and recommends the choice that overturns nothing", () => {
    expect(allowedPolicies([gecko, iguana], "reject", 2)).toEqual(["reparent", "leave_undecided"]);
    expect(recommendedPolicy([gecko, iguana], "reject", 2)).toBe("leave_undecided");
    expect(rejectChildrenBlocked([gecko, iguana], 2)).toBe("Not available for a batch: it would overturn 2 changes you accepted. Reject the parent class from its own row to confirm that.");
    expect(rejectChildrenBlocked([gecko], 1)).toContain("overturn 1 change you accepted");
    expect(rejectChildrenBlocked([gecko, iguana])).toBe("");
  });
});
});
