import { describe, expect, it } from "vitest";
import type { CompareItem } from "@/lib/api/compare";
import { individualRows, orderIndividualChanges, stepIndividualChange } from "@/lib/compare/individualWalk";

function change(id: string, label: string, decision?: "accepted" | "rejected" | "pending"): CompareItem {
  return {
    change_id: id,
    entity: { iri: `http://example.test/${label.replaceAll(" ", "")}`, type: "individual", label },
    change_type: "label_added",
    decision: decision ? { decision, state: "current" } : null,
  } as unknown as CompareItem;
}

// The API's order is by IRI; the tab lists by label.
const items = [change("b1", "Beta LLC"), change("a1", "Acme Corp"), change("a2", "Acme Corp", "accepted"), change("j1", "Jane Doe", "pending")];

describe("stepIndividualChange", () => {
  it("orders changes as the Individuals tab lists them", () => {
    expect(orderIndividualChanges(items).map(({ change_id }) => change_id)).toEqual(["a1", "a2", "b1", "j1"]);
  });

  it("walks undecided changes forward and back, skipping decided ones", () => {
    expect(stepIndividualChange(items, "next", undefined, false)?.change_id).toBe("a1");
    expect(stepIndividualChange(items, "next", "a1", false)?.change_id).toBe("b1");
    expect(stepIndividualChange(items, "next", "b1", false)?.change_id).toBe("j1");
    expect(stepIndividualChange(items, "next", "j1", false)).toBeNull();
    expect(stepIndividualChange(items, "prev", "b1", false)?.change_id).toBe("a1");
    expect(stepIndividualChange(items, "prev", undefined, false)?.change_id).toBe("j1");
  });

  it("starts at the edge when the anchor is a change from another tab", () => {
    expect(stepIndividualChange(items, "next", "a-property-change", false)?.change_id).toBe("a1");
    expect(stepIndividualChange(items, "prev", "a-property-change", false)?.change_id).toBe("j1");
  });

  it("walks every change the filters returned when they name a decision", () => {
    expect(stepIndividualChange(items, "next", "a1", true)?.change_id).toBe("a2");
  });
});

describe("individualRows", () => {
  it("counts each individual's decisions, split into accepted and rejected like a class row", () => {
    const rows = individualRows([...items, change("a3", "Acme Corp", "rejected")]);
    expect(rows.map(({ label }) => label)).toEqual(["Acme Corp", "Beta LLC", "Jane Doe"]);
    expect(rows[0].review).toMatchObject({ matching: 3, undecided: 1, accepted: 1, rejected: 1 });
    // A pending mark is still undecided.
    expect(rows[2].review).toMatchObject({ matching: 1, undecided: 1, accepted: 0, rejected: 0 });
  });
});
