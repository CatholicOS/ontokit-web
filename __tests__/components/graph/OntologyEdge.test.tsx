import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { Position } from "@xyflow/react";
import { OntologyEdge } from "@/components/graph/OntologyEdge";
import type { EdgeGeometry } from "@/lib/graph/lineageLayout";

vi.mock("@xyflow/react", () => ({
  BaseEdge: ({ id, path, style, className }: { id: string; path: string; style?: React.CSSProperties; className?: string }) => (
    <path data-testid={`base-edge-${id}`} d={path} style={style} className={className} />
  ),
  EdgeLabelRenderer: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="edge-label-renderer">{children}</div>
  ),
  getBezierPath: (): [string, number, number] => ["M0,0 C10,10 20,20 30,30", 15, 15],
  Position: { Top: "top", Bottom: "bottom", Left: "left", Right: "right" },
}));

const baseProps = {
  id: "edge-1",
  sourceX: 0,
  sourceY: 0,
  targetX: 100,
  targetY: 100,
  sourcePosition: Position.Top,
  targetPosition: Position.Bottom,
  source: "node-a",
  target: "node-b",
  animated: false,
  selected: false,
  sourceHandleId: null,
  targetHandleId: null,
  interactionWidth: 20,
};
const geometry: EdgeGeometry = {
  path: "M 0 0 C 0 50, 40 50, 40 100",
  points: [{ x: 0, y: 0 }, { x: 40, y: 100 }],
  label: { x: 10, y: 40, width: 80, height: 22, text: "subclass of" },
  arrow: { x: 40, y: 100, angle: 90 },
};
const draw = (data?: Parameters<typeof OntologyEdge>[0]["data"]) =>
  render(<svg><OntologyEdge {...baseProps} data={data} /></svg>);

describe("OntologyEdge", () => {
  it("always shows the relationship's name, without hovering", () => {
    draw({ edgeType: "subClassOf", geometry });
    expect(screen.getByText("subclass of")).toBeDefined();
  });

  it.each([
    ["subClassOf", "subclass of"],
    ["seeAlso", "see also"],
    ["equivalentClass", "equivalent to"],
    ["disjointWith", "disjoint with"],
    ["relation", "related to"],
  ] as const)("names a %s edge \"%s\"", (edgeType, text) => {
    draw({ edgeType });
    expect(screen.getByText(text).getAttribute("data-edge-label")).toBe(edgeType);
  });

  it("names an object-property edge after the property", () => {
    draw({ edgeType: "relation", label: "heard in" });
    expect(screen.getByText("heard in")).toBeDefined();
  });

  it("defaults to a subclass edge when it gets no data", () => {
    draw();
    expect(screen.getByText("subclass of")).toBeDefined();
    expect(screen.getByTestId("base-edge-edge-1").getAttribute("d")).toBe("M0,0 C10,10 20,20 30,30");
  });

  it("draws the layout's path, centres the label in its box, and points the arrow", () => {
    draw({ edgeType: "subClassOf", geometry });
    expect(screen.getByTestId("base-edge-edge-1").getAttribute("d")).toBe(geometry.path);
    expect(screen.getByText("subclass of").style.transform).toContain("translate(50px, 51px)");
    expect(screen.getByTestId("edge-arrow-edge-1").getAttribute("transform")).toBe("translate(40 100) rotate(90)");
  });

  it("draws no arrowhead on a symmetric relationship", () => {
    draw({ edgeType: "disjointWith", geometry: { ...geometry, arrow: undefined } });
    expect(screen.queryByTestId("edge-arrow-edge-1")).toBeNull();
  });

  it("tells relationship types apart by dash pattern, not colour alone", () => {
    const dashes = new Set<string>();
    for (const edgeType of ["subClassOf", "seeAlso", "equivalentClass", "disjointWith"] as const) {
      const { unmount } = draw({ edgeType });
      dashes.add(screen.getByTestId("base-edge-edge-1").style.strokeDasharray);
      unmount();
    }
    expect(dashes.size).toBe(4);
  });

  it("gives every type a light and a dark stroke", () => {
    for (const edgeType of ["subClassOf", "seeAlso", "equivalentClass", "disjointWith", "relation"] as const) {
      const { unmount } = draw({ edgeType });
      const className = screen.getByTestId("base-edge-edge-1").getAttribute("class")!;
      expect(className).toMatch(/stroke-\w+-\d+!/);
      expect(className).toMatch(/dark:stroke-\w+-\d+!/);
      unmount();
    }
  });

  it("thickens the edge under the pointer", () => {
    const { container } = draw({ edgeType: "seeAlso", geometry });
    const hit = container.querySelector('path[stroke="transparent"]')!;
    expect(hit.getAttribute("stroke-width")).toBe("16");
    expect(screen.getByTestId("base-edge-edge-1").style.strokeWidth).toBe("1.75");
    fireEvent.mouseEnter(hit);
    expect(screen.getByTestId("base-edge-edge-1").style.strokeWidth).toBe("2.75");
    fireEvent.mouseLeave(hit);
    expect(screen.getByTestId("base-edge-edge-1").style.strokeWidth).toBe("1.75");
  });

  it("dims a changed link the review filters exclude and keeps its weight, pattern, and sign", () => {
    draw({ edgeType: "subClassOf", change: "removed", outsideFilters: true, geometry: { ...geometry, label: { ...geometry.label, text: "\u2212 subclass of" } } });
    const line = screen.getByTestId("base-edge-edge-1");
    expect(line.getAttribute("class")).toContain("stroke-slate-500");
    expect(line.getAttribute("class")).not.toContain("rose");
    expect(line.style.strokeDasharray).toBe("1 7");
    expect(line.style.strokeWidth).toBe("2.5");
    const label = screen.getByText("\u2212 subclass of");
    expect(label.getAttribute("data-edge-filtered")).toBe("out");
    expect(label.getAttribute("data-edge-change")).toBe("removed");
    expect(label.getAttribute("class")).toContain("line-through");
    expect(label.getAttribute("class")).toContain("border-dashed");
    expect(label.getAttribute("class")).not.toContain("rose");
    expect(screen.getByTestId("edge-arrow-edge-1").getAttribute("class")).toContain("fill-slate-500");
  });

  it("draws a changed link in full when the filters match it, and never dims an unchanged link", () => {
    draw({ edgeType: "subClassOf", change: "added", geometry });
    expect(screen.getByTestId("base-edge-edge-1").getAttribute("class")).toContain("emerald");
    expect(screen.getByText("subclass of").getAttribute("data-edge-filtered")).toBeNull();
  });

  it("ignores the filter flag on a link the draft does not change", () => {
    draw({ edgeType: "seeAlso", outsideFilters: true, geometry });
    expect(screen.getByTestId("base-edge-edge-1").getAttribute("class")).toContain("violet");
  });
});
