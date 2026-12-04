import { describe, expect, it } from "vitest";
import { confirmationCopy, entityTypeLabel } from "@/lib/compare/format";

describe("entityTypeLabel", () => {
  it("renders API entity types as sentence-case words", () => {
    expect(entityTypeLabel("object_property")).toBe("Object property");
    expect(entityTypeLabel("class")).toBe("Class");
  });

  it("renders nothing for an untyped entity", () => {
    expect(entityTypeLabel(null)).toBe("");
  });
});

describe("confirmationCopy", () => {
  const preview = (will_change: number, closure: string[]) => ({
    will_change, will_overwrite: 0,
    closure: closure.map((label, index) => ({ change_id: `c${index}`, iri: `https://example.test/${label}`, label, current_decision: null })),
    reverses_rejections: [], overrides_acceptances: [], multi_parent_entities: 0,
  });

  it("counts the closure once: the API's will_change already includes it", () => {
    const copy = confirmationCopy({
      kind: "single", decision: "rejected", overwrite: false,
      item: { change_type: "entity_added" } as never,
      preview: preview(5, ["Dispute resolution", "Dispute resolution", "Arbitration", "Mediation"]),
    });
    expect(copy.title).toBe("Reject 5 changes?");
    expect(copy.confirmLabel).toBe("Reject 5 changes");
    expect(copy.lines).toContain("Also rejects 4 dependent changes on Dispute resolution, Arbitration, Mediation.");
  });

  it("counts a move in a bulk scope as one decision", () => {
    const copy = confirmationCopy({ kind: "bulk", decision: "accepted", overwrite: false, preview: preview(9, []), moveDelta: -1 });
    expect(copy.title).toBe("Accept 8 changes?");
    expect(copy.lines[0]).toBe("Covers 8 changes.");
  });
});
