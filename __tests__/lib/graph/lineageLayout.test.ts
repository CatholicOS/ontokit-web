import { describe, expect, it } from "vitest";
import { buildGraphView, type SiblingEntry } from "@/lib/graph/lineage";
import { fitViewport, focusViewport, layoutLineage, type Rect } from "@/lib/graph/lineageLayout";
import type { GraphData, OntologyGraphEdge, OntologyGraphNode } from "@/lib/graph/types";

const node = (id: string, extra: Partial<OntologyGraphNode> = {}): OntologyGraphNode => ({ id, label: id, nodeType: "class", ...extra });
const sub = (child: string, parent: string): OntologyGraphEdge => ({ id: `sub:${child}:${parent}`, source: child, target: parent, edgeType: "subClassOf" });
const rel = (source: string, target: string, edgeType: OntologyGraphEdge["edgeType"] = "seeAlso", label?: string): OntologyGraphEdge => ({ id: `${edgeType}:${source}:${target}`, source, target, edgeType, ...(label && { label }) });

const data: GraphData = {
  nodes: [
    node("Dog", { nodeType: "focus" }), node("Root", { nodeType: "root" }), node("Animal"), node("Mammal"), node("Pet"),
    node("Puppy"), node("WorkingDog"), node("Sheepdog"), node("Cat"), node("Vet"), node("Kennel"),
  ],
  edges: [
    sub("Animal", "Root"), sub("Mammal", "Animal"), sub("Pet", "Root"), sub("Dog", "Mammal"), sub("Dog", "Pet"),
    sub("Puppy", "Dog"), sub("WorkingDog", "Dog"), sub("Sheepdog", "WorkingDog"), sub("Cat", "Mammal"),
    rel("Dog", "Cat"), rel("Cat", "Dog", "disjointWith"), rel("Dog", "Vet", "relation", "treated by"), rel("Dog", "Kennel", "relation", "housed in"),
  ],
};
const siblings: SiblingEntry[] = ["Cat", "Whale", "Seal", "Otter"].map(id => ({ id, label: id, parentId: "Mammal" }));
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const centerX = (r: Rect) => r.x + r.width / 2;
const lay = (options = { siblings: false, children: true }, direction: "TB" | "LR" = "TB") =>
  layoutLineage(buildGraphView(data, "Dog", siblings, options), direction);

describe("layoutLineage", () => {
  it("stacks strict lineage layers: every parent sits wholly above its child", () => {
    const { nodes } = lay({ siblings: true, children: true });
    for (const [child, parent] of [["Dog", "Mammal"], ["Dog", "Pet"], ["Mammal", "Animal"], ["Animal", "Root"], ["Pet", "Root"], ["Puppy", "Dog"], ["Sheepdog", "WorkingDog"], ["Whale", "Mammal"]]) {
      const p = nodes.get(parent)!, c = nodes.get(child)!;
      expect(p.y + p.height, `${parent} above ${child}`).toBeLessThan(c.y);
    }
  });

  it("never overlaps two node cards", () => {
    for (const direction of ["TB", "LR"] as const) {
      const rects = [...lay({ siblings: true, children: true }, direction).nodes.values()];
      for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
        expect(overlaps(rects[i], rects[j])).toBe(false);
      }
    }
  });

  it("puts related neighbours beside the focus, clear of every lineage layer", () => {
    const { nodes } = lay();
    const focus = nodes.get("Dog")!;
    for (const id of ["Cat", "Vet", "Kennel"]) {
      const r = nodes.get(id)!;
      expect(r.x, `${id} right of the focus`).toBeGreaterThan(focus.x + focus.width);
      // Inside the focus band: below the parents' row and above the children's.
      expect(r.y).toBeGreaterThan(nodes.get("Mammal")!.y + nodes.get("Mammal")!.height);
      expect(r.y + r.height).toBeLessThan(nodes.get("Puppy")!.y);
    }
  });

  it("puts siblings on the focus row, on the side away from related neighbours", () => {
    const { nodes } = lay({ siblings: true, children: true });
    const focus = nodes.get("Dog")!;
    for (const id of ["Whale", "Seal", "Otter", "Cat"]) {
      const s = nodes.get(id)!;
      expect(s.x + s.width).toBeLessThan(focus.x);
      expect(s.y + s.height / 2).toBeCloseTo(focus.y + focus.height / 2);
    }
    // The sibling the focus points at sits next to it, so its edge crosses no card.
    expect(nodes.get("Cat")!.x).toBeGreaterThan(nodes.get("Whale")!.x);
  });

  it("keeps the parents centred above the focus when siblings join the row", () => {
    const { nodes } = lay({ siblings: true, children: true });
    expect((centerX(nodes.get("Mammal")!) + centerX(nodes.get("Pet")!)) / 2).toBeCloseTo(centerX(nodes.get("Dog")!));
  });

  it("centres the focus's parents above it and its children below", () => {
    const { nodes } = lay();
    const focus = centerX(nodes.get("Dog")!);
    expect((centerX(nodes.get("Mammal")!) + centerX(nodes.get("Pet")!)) / 2).toBeCloseTo(focus);
    expect((centerX(nodes.get("Puppy")!) + centerX(nodes.get("WorkingDog")!)) / 2).toBeCloseTo(focus);
  });

  it("routes an edge that skips a layer around the cards in between", () => {
    // Pet → Root spans the layer that holds Animal.
    const layout = lay();
    const geometry = layout.edges.get("sub:Pet:Root")!;
    expect(geometry.points.length).toBeGreaterThan(2);
    const animal = layout.nodes.get("Animal")!;
    for (const point of geometry.points.slice(1, -1)) {
      expect(point.x < animal.x || point.x > animal.x + animal.width).toBe(true);
    }
  });

  it("gives every edge a label box that touches no card and no other label", () => {
    for (const options of [{ siblings: false, children: true }, { siblings: true, children: true }]) {
      const layout = lay(options);
      const labels = [...layout.edges.values()].map(e => e.label);
      expect(labels.length).toBe(layout.edges.size);
      for (const label of labels) {
        for (const rect of layout.nodes.values()) expect(overlaps(label, rect)).toBe(false);
      }
      for (let i = 0; i < labels.length; i++) for (let j = i + 1; j < labels.length; j++) {
        expect(overlaps(labels[i], labels[j]), `${labels[i].text} / ${labels[j].text}`).toBe(false);
      }
    }
  });

  it("separates two relationships between the same pair", () => {
    const layout = lay();
    const a = layout.edges.get("seeAlso:Dog:Cat")!, b = layout.edges.get("disjointWith:Cat:Dog")!;
    expect(a.path).not.toBe(b.path);
    expect(a.label.text).toBe("see also");
    expect(b.label.text).toBe("disjoint with");
  });

  it("turns the lineage sideways for the left-to-right direction", () => {
    const { nodes } = lay({ siblings: false, children: true }, "LR");
    expect(nodes.get("Mammal")!.x + nodes.get("Mammal")!.width).toBeLessThan(nodes.get("Dog")!.x);
    expect(nodes.get("Puppy")!.x).toBeGreaterThan(nodes.get("Dog")!.x + nodes.get("Dog")!.width);
    expect(nodes.get("Vet")!.y).toBeGreaterThan(nodes.get("Dog")!.y + nodes.get("Dog")!.height);
  });

  it("lays out a lone focus", () => {
    const layout = layoutLineage(buildGraphView({ nodes: [node("A", { nodeType: "focus" })], edges: [] }, "A", [], { siblings: false, children: true }), "TB");
    expect(layout.nodes.size).toBe(1);
    expect(layout.edges.size).toBe(0);
  });
});

describe("focusViewport", () => {
  const layout = lay();
  it("centres the focus node in the panel", () => {
    const view = focusViewport(layout, { width: 1000, height: 700 });
    const focus = layout.nodes.get("Dog")!;
    expect(view.x + (focus.x + focus.width / 2) * view.zoom).toBeCloseTo(500);
    expect(view.y + (focus.y + focus.height / 2) * view.zoom).toBeCloseTo(350);
  });

  it("never zooms past full size or below a legible floor", () => {
    expect(focusViewport(layout, { width: 5000, height: 5000 }).zoom).toBe(1);
    expect(focusViewport(layout, { width: 200, height: 150 }).zoom).toBe(0.8);
  });

  it("fits the whole graph when the panel has room", () => {
    const view = focusViewport(layout, { width: 1600, height: 1100 });
    const { bounds } = layout;
    expect(view.x + bounds.x * view.zoom).toBeGreaterThanOrEqual(0);
    expect(view.x + (bounds.x + bounds.width) * view.zoom).toBeLessThanOrEqual(1600);
    expect(view.y + bounds.y * view.zoom).toBeGreaterThanOrEqual(0);
    expect(view.y + (bounds.y + bounds.height) * view.zoom).toBeLessThanOrEqual(1100);
  });
});

describe("fitViewport", () => {
  const layout = lay();
  const framed = (width: number, height: number) => {
    const view = fitViewport(layout, { width, height });
    const { bounds } = layout;
    return {
      view,
      left: view.x + bounds.x * view.zoom, right: view.x + (bounds.x + bounds.width) * view.zoom,
      top: view.y + bounds.y * view.zoom, bottom: view.y + (bounds.y + bounds.height) * view.zoom,
    };
  };

  it("keeps every node inside a panel too short for the focus-centred view", () => {
    for (const [width, height] of [[688, 544], [528, 283], [412, 333]]) {
      const { left, right, top, bottom, view } = framed(width, height);
      expect(left).toBeGreaterThanOrEqual(0);
      expect(top).toBeGreaterThanOrEqual(0);
      expect(right).toBeLessThanOrEqual(width);
      expect(bottom).toBeLessThanOrEqual(height);
      expect(view.zoom).toBeLessThanOrEqual(1);
    }
  });

  it("centres the graph and never zooms past full size", () => {
    const { left, right, top, bottom, view } = framed(5000, 4000);
    expect(view.zoom).toBe(1);
    expect(left).toBeCloseTo(5000 - right);
    expect(top).toBeCloseTo(4000 - bottom);
  });

  it("falls back to the focus-centred view when the whole graph would be illegible", () => {
    const view = fitViewport(layout, { width: 120, height: 90 });
    const focus = layout.nodes.get("Dog")!;
    expect(view.zoom).toBe(0.25);
    expect(view.x + (focus.x + focus.width / 2) * view.zoom).toBeCloseTo(60);
  });
});
