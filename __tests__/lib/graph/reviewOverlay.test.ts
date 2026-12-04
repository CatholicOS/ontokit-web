import { describe, expect, it } from "vitest";
import { applyReviewOverlay, reviewStatuses } from "@/lib/graph/reviewOverlay";
import { buildGraphView, describeGraphView, edgeLabel } from "@/lib/graph/lineage";
import { createDemoEditor } from "@/lib/compare/fixtureEditor";
import { buildDemoItems } from "@/lib/compare/fixtures";
import type { GraphData } from "@/lib/graph/types";

const ns = "https://folio.example/";
const demo = createDemoEditor();
const items = buildDemoItems();

/** The demo graph route's answer, in the client's shape (subclass edges point child to parent). */
function graph(local: string, side: "base" | "head"): GraphData | null {
  const answer = demo.graph(`${ns}${local}`, side);
  if (!answer) return null;
  return {
    nodes: answer.nodes.map((node) => ({ id: node.id, label: node.label, nodeType: node.node_type })),
    edges: answer.edges.map((edge) => edge.edge_type === "subClassOf"
      ? { id: edge.id, source: edge.target, target: edge.source, edgeType: "subClassOf" as const }
      : { id: edge.id, source: edge.source, target: edge.target, edgeType: edge.edge_type === "seeAlso" ? "seeAlso" as const : "relation" as const, label: edge.label ?? undefined }),
  };
}
const overlay = (local: string) => applyReviewOverlay({ head: graph(local, "head"), base: graph(local, "base"), items, focusId: `${ns}${local}` })!;
const node = (data: GraphData, local: string) => data.nodes.find(({ id }) => id === `${ns}${local}`);
const edge = (data: GraphData, child: string, parent: string) =>
  data.edges.find(({ source, target, edgeType }) => edgeType === "subClassOf" && source === `${ns}${child}` && target === `${ns}${parent}`);

describe("review statuses", () => {
  it("names each class by what the draft does to it and counts what is left to decide", () => {
    const statuses = reviewStatuses(items);
    expect(statuses.get(`${ns}RentEscalationClause`)).toEqual({ change: "added", total: 5, undecided: 5 });
    expect(statuses.get(`${ns}LatePaymentFee`)?.change).toBe("removed");
    expect(statuses.get(`${ns}SecurityDeposit`)?.change).toBe("moved");
    expect(statuses.get(`${ns}Statute`)).toEqual({ change: "changed", total: 4, undecided: 4 });
    expect(statuses.has(`${ns}Agreement`)).toBe(false);
  });

  it("counts a current decision as decided and a stale one as still open", () => {
    const [first, second, ...rest] = items.filter(({ entity }) => entity.iri === `${ns}Statute`);
    const mark = { decision: "accepted" as const, state: "current" as const };
    const decided = [
      { ...first, decision: { ...mark } },
      { ...second, decision: { ...mark, state: "stale" as const } },
      ...rest,
    ] as typeof items;
    expect(reviewStatuses(decided).get(`${ns}Statute`)).toEqual({ change: "changed", total: 4, undecided: 3 });
  });
});

describe("review overlay", () => {
  it("marks an added child and its added edge", () => {
    const data = overlay("Lease");
    expect(node(data, "RentEscalationClause")?.review?.change).toBe("added");
    expect(edge(data, "RentEscalationClause", "Lease")?.change).toBe("added");
    expect(edge(data, "Lease", "Contract")?.change).toBeUndefined();
    expect(data.edges.find(({ edgeType, target }) => edgeType === "seeAlso" && target === `${ns}SecurityDeposit`)?.change).toBe("added");
  });

  it("draws a removed child and a moved-away child as ghosts from the base side", () => {
    const data = overlay("Payment");
    expect(node(data, "LatePaymentFee")?.review?.change).toBe("removed");
    expect(edge(data, "LatePaymentFee", "Payment")?.change).toBe("removed");
    expect(node(data, "SecurityDeposit")?.review?.change).toBe("moved");
    expect(edge(data, "SecurityDeposit", "Payment")?.change).toBe("removed");
    const view = buildGraphView(data, `${ns}Payment`, [], { siblings: false, children: true });
    expect(view.nodes.filter(({ role }) => role === "descendant").map(({ label }) => label).sort()).toEqual(["Late payment fee", "Security deposit"]);
  });

  it("shows both parents of a moved class: the new one added, the old one a ghost edge", () => {
    const data = overlay("SecurityDeposit");
    expect(edge(data, "SecurityDeposit", "Contract")?.change).toBe("added");
    expect(edge(data, "SecurityDeposit", "Payment")?.change).toBe("removed");
    expect(node(data, "Payment")).toBeDefined();
  });

  it("marks a class with only label changes as changed and leaves its edges alone", () => {
    const data = overlay("Tenant");
    expect(node(data, "Tenant")?.review?.change).toBe("changed");
    expect(data.edges.every(({ change }) => change === undefined)).toBe(true);
  });

  it("draws a removed class from the base side alone", () => {
    const data = overlay("LatePaymentFee");
    expect(node(data, "LatePaymentFee")?.review?.change).toBe("removed");
    expect(edge(data, "LatePaymentFee", "Payment")?.change).toBe("removed");
  });

  it("adds a ghost edge from a removal the loaded graphs do not hold", () => {
    const head = graph("SecurityDeposit", "head");
    const data = applyReviewOverlay({ head, base: null, items, focusId: `${ns}SecurityDeposit` })!;
    expect(edge(data, "SecurityDeposit", "Payment")?.change).toBe("removed");
    expect(node(data, "Payment")?.label).toBe("Payment");
  });

  it("returns the head graph untouched when nothing changed", () => {
    const head = graph("Agreement", "head")!;
    const data = applyReviewOverlay({ head, base: head, items: [], focusId: `${ns}Agreement` })!;
    expect(data.nodes.every(({ review }) => review === undefined)).toBe(true);
    expect(data.edges.every(({ change }) => change === undefined)).toBe(true);
  });

  it("says added and removed in words on edges and in the description", () => {
    expect(edgeLabel({ edgeType: "subClassOf", change: "added" })).toBe("+ subclass of");
    expect(edgeLabel({ edgeType: "subClassOf", change: "removed" })).toBe("− subclass of");
    const view = buildGraphView(overlay("Payment"), `${ns}Payment`, [], { siblings: false, children: true });
    const description = describeGraphView(view);
    expect(description).toContain("Late payment fee subclass of Payment (removed in this draft)");
    expect(description).toContain("Late payment fee: removed in this draft");
    expect(description).toContain("Security deposit: moved in this draft");
  });
});
