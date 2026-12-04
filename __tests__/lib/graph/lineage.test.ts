import { describe, expect, it } from "vitest";
import { buildGraphView, describeGraphView, edgeLabel, type SiblingEntry } from "@/lib/graph/lineage";
import type { GraphData, OntologyGraphEdge, OntologyGraphNode } from "@/lib/graph/types";

const node = (id: string, extra: Partial<OntologyGraphNode> = {}): OntologyGraphNode => ({
  id, label: id, nodeType: "class", ...extra,
});
const sub = (child: string, parent: string): OntologyGraphEdge => ({
  id: `sub:${child}:${parent}`, source: child, target: parent, edgeType: "subClassOf",
});
const rel = (source: string, target: string, edgeType: OntologyGraphEdge["edgeType"] = "seeAlso", label?: string): OntologyGraphEdge => ({
  id: `${edgeType}:${source}:${target}`, source, target, edgeType, ...(label && { label }),
});

// Root ← Animal ← Mammal ← Dog; Root ← Pet ← Dog; Dog ← Puppy, WorkingDog ← Sheepdog.
// Cat is a see-also neighbour of Dog and a Mammal; Vet is reached by an object property.
const data: GraphData = {
  nodes: [
    node("Dog", { nodeType: "focus", childCount: 2 }), node("Root", { nodeType: "root" }), node("Animal"),
    node("Mammal"), node("Pet"), node("Puppy"), node("WorkingDog"), node("Sheepdog"), node("Cat"),
    node("Vet"), node("Feline"), node("AnimalDoc", { nodeType: "external" }),
  ],
  edges: [
    sub("Animal", "Root"), sub("Mammal", "Animal"), sub("Pet", "Root"), sub("Dog", "Mammal"), sub("Dog", "Pet"),
    sub("Puppy", "Dog"), sub("WorkingDog", "Dog"), sub("Sheepdog", "WorkingDog"),
    sub("Cat", "Mammal"), sub("Cat", "Feline"), rel("Dog", "Cat"), rel("Cat", "Dog", "disjointWith"),
    rel("Dog", "Vet", "relation", "treated by"), rel("Animal", "AnimalDoc"),
  ],
};
const siblings: SiblingEntry[] = [
  { id: "Dog", label: "Dog", parentId: "Mammal" },
  { id: "Cat", label: "Cat", parentId: "Mammal" },
  { id: "Whale", label: "Whale", parentId: "Mammal", childCount: 3 },
  { id: "Hamster", label: "Hamster", parentId: "Pet" },
  { id: "Whale", label: "Whale", parentId: "Pet" },
];
const defaults = { siblings: false, children: true };
const roleOf = (view: ReturnType<typeof buildGraphView>, id: string) => view.nodes.find(n => n.id === id);

describe("buildGraphView", () => {
  it("layers ancestors above the focus by their longest path and descendants below", () => {
    const view = buildGraphView(data, "Dog", siblings, defaults);
    expect(roleOf(view, "Dog")).toMatchObject({ role: "focus", layer: 0 });
    expect(roleOf(view, "Mammal")).toMatchObject({ role: "ancestor", layer: -1 });
    expect(roleOf(view, "Pet")).toMatchObject({ role: "ancestor", layer: -1 });
    expect(roleOf(view, "Animal")).toMatchObject({ role: "ancestor", layer: -2 });
    // Root is one step from Pet but two from Mammal: the longest path wins.
    expect(roleOf(view, "Root")).toMatchObject({ role: "ancestor", layer: -3 });
    expect(roleOf(view, "Puppy")).toMatchObject({ role: "descendant", layer: 1 });
    expect(roleOf(view, "Sheepdog")).toMatchObject({ role: "descendant", layer: 2 });
  });

  it("keeps the focus's non-hierarchical neighbours out of the lineage layers", () => {
    const view = buildGraphView(data, "Dog", siblings, defaults);
    expect(roleOf(view, "Cat")).toMatchObject({ role: "related", layer: 0 });
    expect(roleOf(view, "Vet")).toMatchObject({ role: "related", layer: 0 });
    // No hierarchy edge reaches a related node, so none can cut through a layer.
    expect(view.edges.filter(e => e.edgeType === "subClassOf" && (e.source === "Cat" || e.target === "Cat"))).toEqual([]);
    expect(view.edges.map(e => e.id)).toEqual(expect.arrayContaining(["seeAlso:Dog:Cat", "disjointWith:Cat:Dog", "relation:Dog:Vet"]));
  });

  it("drops a neighbour's own ancestry and an ancestor's cross-references", () => {
    const view = buildGraphView(data, "Dog", siblings, defaults);
    expect(roleOf(view, "Feline")).toBeUndefined();
    expect(roleOf(view, "AnimalDoc")).toBeUndefined();
    expect(view.edges.every(e => view.nodes.some(n => n.id === e.source) && view.nodes.some(n => n.id === e.target))).toBe(true);
  });

  it("hides siblings by default and counts each one once", () => {
    const view = buildGraphView(data, "Dog", siblings, defaults);
    expect(view.nodes.some(n => n.role === "sibling")).toBe(false);
    expect(view.counts).toEqual({ siblings: 3, children: 2, hiddenSiblings: 0 });
  });

  it("adds siblings on the focus layer with an edge to each shared parent", () => {
    const view = buildGraphView(data, "Dog", siblings, { siblings: true, children: true });
    expect(view.nodes.filter(n => n.role === "sibling").map(n => n.id).sort()).toEqual(["Cat", "Hamster", "Whale"]);
    expect(roleOf(view, "Whale")).toMatchObject({ role: "sibling", layer: 0, childCount: 3, nodeType: "class" });
    const whaleParents = view.edges.filter(e => e.source === "Whale" && e.edgeType === "subClassOf").map(e => e.target).sort();
    expect(whaleParents).toEqual(["Mammal", "Pet"]);
    // Cat is a sibling now, and keeps its see-also edge to the focus.
    expect(roleOf(view, "Cat")?.role).toBe("sibling");
    expect(view.edges.some(e => e.id === "seeAlso:Dog:Cat")).toBe(true);
    expect(view.edges.some(e => e.source === "Cat" && e.target === "Feline")).toBe(false);
  });

  it("caps a long sibling list and reports how many it left out", () => {
    const many: SiblingEntry[] = Array.from({ length: 30 }, (_, i) => ({ id: `S${String(i).padStart(2, "0")}`, label: `S${String(i).padStart(2, "0")}`, parentId: "Mammal" }));
    const view = buildGraphView(data, "Dog", many, { siblings: true, children: true });
    // Cat comes from the graph itself (a Mammal child), the rest from the list.
    expect(view.counts.siblings).toBe(31);
    expect(view.nodes.filter(n => n.role === "sibling")).toHaveLength(12);
    expect(view.counts.hiddenSiblings).toBe(19);
    // A sibling the focus points at survives the cap.
    expect(roleOf(view, "Cat")?.role).toBe("sibling");
  });

  it("removes every descendant when children are off, and still counts them", () => {
    const view = buildGraphView(data, "Dog", siblings, { siblings: false, children: false });
    expect(view.nodes.some(n => n.role === "descendant")).toBe(false);
    expect(view.edges.some(e => e.target === "Dog" && e.edgeType === "subClassOf")).toBe(false);
    expect(view.counts.children).toBe(2);
  });

  it("uses the API's child count when the graph draws fewer children", () => {
    const more = { ...data, nodes: data.nodes.map(n => n.id === "Dog" ? { ...n, childCount: 40 } : n) };
    expect(buildGraphView(more, "Dog", [], defaults).counts.children).toBe(40);
  });

  it("survives a subclass cycle", () => {
    const cyclic: GraphData = { nodes: [node("A", { nodeType: "focus" }), node("B")], edges: [sub("A", "B"), sub("B", "A")] };
    const view = buildGraphView(cyclic, "A", [], defaults);
    expect(view.nodes.map(n => n.id).sort()).toEqual(["A", "B"]);
    expect(roleOf(view, "B")?.role).toBe("ancestor");
  });

  it("returns the lone focus when the data has no node for it", () => {
    expect(buildGraphView({ nodes: [], edges: [] }, "X", [], defaults).nodes).toEqual([]);
  });
});

describe("edgeLabel", () => {
  it("names each relationship in plain words", () => {
    expect(edgeLabel(sub("a", "b"))).toBe("subclass of");
    expect(edgeLabel(rel("a", "b"))).toBe("see also");
    expect(edgeLabel(rel("a", "b", "equivalentClass"))).toBe("equivalent to");
    expect(edgeLabel(rel("a", "b", "disjointWith"))).toBe("disjoint with");
  });

  it("uses an object property's own name", () => {
    expect(edgeLabel(rel("a", "b", "relation", "treated by"))).toBe("treated by");
    expect(edgeLabel(rel("a", "b", "relation"))).toBe("related to");
  });
});

describe("describeGraphView", () => {
  it("spells out every relationship with its label for assistive technology", () => {
    const text = describeGraphView(buildGraphView(data, "Dog", siblings, defaults));
    expect(text).toContain("Dog");
    expect(text).toContain("Dog subclass of Mammal");
    expect(text).toContain("Dog see also Cat");
    expect(text).toContain("Dog treated by Vet");
    expect(text).toContain("Puppy subclass of Dog");
  });
});
