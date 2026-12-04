import { describe, expect, it } from "vitest";
import type { CompareItem } from "@/lib/api/compare";
import { moveAdjustment, unitCounts } from "@/lib/compare/decisionUnits";

let next = 0;
function item(entity: string, change_type: CompareItem["change_type"], decision?: "accepted" | "rejected"): CompareItem {
  next += 1;
  return {
    change_id: `c${next}`.padEnd(8, "0"),
    entity: { iri: entity, type: "class", label: entity },
    change_type,
    decision: decision ? { decision, state: "current" } : null,
  } as unknown as CompareItem;
}

describe("decision units", () => {
  it("counts a move's two parent changes as one decision", () => {
    const items = [item("Brief", "parent_added"), item("Brief", "parent_removed"), item("Brief", "label_added")];
    expect(unitCounts(items)).toEqual({ total: 2, accepted: 0, rejected: 0, undecided: 2 });
  });

  it("leaves a class that only gains a parent alone", () => {
    expect(unitCounts([item("Lease", "parent_added"), item("Lease", "label_added", "accepted")]))
      .toEqual({ total: 2, accepted: 1, rejected: 0, undecided: 1 });
  });

  it("calls a move decided only when every member carries the same decision", () => {
    expect(unitCounts([item("A", "parent_added", "accepted"), item("A", "parent_removed", "accepted")]))
      .toEqual({ total: 1, accepted: 1, rejected: 0, undecided: 0 });
    expect(unitCounts([item("A", "parent_added", "accepted"), item("A", "parent_removed")]))
      .toEqual({ total: 1, accepted: 0, rejected: 0, undecided: 1 });
    expect(unitCounts([item("A", "parent_added", "rejected"), item("A", "parent_removed", "rejected")]))
      .toEqual({ total: 1, accepted: 0, rejected: 1, undecided: 0 });
  });

  it("turns item counts into decision counts", () => {
    const moves = [
      item("A", "parent_added", "accepted"), item("A", "parent_removed", "accepted"),
      item("B", "parent_added"), item("B", "parent_removed"), item("B", "parent_removed"),
      item("C", "parent_added"),
    ];
    // A: two accepted items become one accepted decision. B: three undecided become one. C is no move.
    expect(moveAdjustment(moves)).toEqual({ total: -3, accepted: -1, rejected: 0, undecided: -2 });
  });

  it("keeps a filtered half of a move as one decision", () => {
    expect(moveAdjustment([item("A", "parent_added")])).toEqual({ total: 0, accepted: 0, rejected: 0, undecided: 0 });
  });
});
