import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { OntologyNode } from "@/components/graph/OntologyNode";
import type { OntologyNodeData } from "@/components/graph/OntologyNode";

vi.mock("@xyflow/react", () => ({
  Handle: ({ type, position }: { type: string; position: string }) => (
    <div data-testid={`handle-${type}`} data-position={position} />
  ),
  Position: { Top: "top", Bottom: "bottom", Left: "left", Right: "right" },
}));

vi.mock("@/lib/utils", () => ({
  cn: (...args: unknown[]) => args.filter(Boolean).join(" "),
}));

describe("OntologyNode", () => {
  const makeProps = (data: Partial<OntologyNodeData> = {}, id = "node-1") => ({
    id,
    data: {
      label: "TestClass",
      nodeType: "class" as const,
      ...data,
    } as OntologyNodeData,
    type: "custom",
    selected: false,
    draggable: false,
    dragging: false,
    selectable: true,
    deletable: false,
    isConnectable: true,
    zIndex: 0,
    positionAbsoluteX: 0,
    positionAbsoluteY: 0,
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    ["added", "Added", "added in this draft, 2 of 3 changes undecided"],
    ["removed", "Removed", "removed in this draft, 2 of 3 changes undecided"],
    ["changed", "Changed", "changed in this draft, 2 of 3 changes undecided"],
    ["moved", "Moved", "moved in this draft, 2 of 3 changes undecided"],
  ] as const)("names a class the draft %s in words, on the card and for screen readers", (change, word, spoken) => {
    render(<OntologyNode {...makeProps({ review: { change, total: 3, undecided: 2 } })} />);
    const card = screen.getByRole("button", { name: `TestClass, ${spoken}` });
    expect(card.textContent).toContain(word);
    expect(card.textContent).toContain("2 to decide");
    expect(card.dataset.change).toBe(change);
  });

  it("says when every change on a class is decided", () => {
    render(<OntologyNode {...makeProps({ review: { change: "changed", total: 1, undecided: 0 } })} />);
    expect(screen.getByRole("button", { name: "TestClass, changed in this draft, 1 change decided" }).textContent).toContain("all decided");
  });

  it("renders the node label", () => {
    render(<OntologyNode {...makeProps()} />);
    expect(screen.getByText("TestClass")).toBeDefined();
  });

  it("renders target and source handles", () => {
    render(<OntologyNode {...makeProps()} />);
    expect(screen.getByTestId("handle-target")).toBeDefined();
    expect(screen.getByTestId("handle-source")).toBeDefined();
  });

  it("calls onNavigate on click for non-external nodes", () => {
    const onNavigate = vi.fn();
    render(
      <OntologyNode {...makeProps({ onNavigate })} />
    );
    fireEvent.click(screen.getByRole("button"));
    expect(onNavigate).toHaveBeenCalledWith("node-1");
  });

  it("does not call onNavigate for external node type", () => {
    const onNavigate = vi.fn();
    render(
      <OntologyNode {...makeProps({ nodeType: "external", onNavigate })} />
    );
    fireEvent.click(screen.getByRole("button"));
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("opens an external node's IRI in a new tab instead of navigating", () => {
    const onNavigate = vi.fn();
    const onExpandNode = vi.fn();
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    const wiki = "https://en.wikipedia.org/wiki/ISO_3166-2";
    render(<OntologyNode {...makeProps({ nodeType: "external", onNavigate, onExpandNode }, wiki)} />);
    const node = screen.getByRole("button");
    expect(node.getAttribute("aria-label")).toContain("opens in a new tab");
    fireEvent.click(node);
    fireEvent.doubleClick(node);
    fireEvent.keyDown(node, { key: "Enter" });
    expect(open).toHaveBeenCalledTimes(2);
    expect(open).toHaveBeenCalledWith(wiki, "_blank", "noopener,noreferrer");
    expect(onNavigate).not.toHaveBeenCalled();
    expect(onExpandNode).not.toHaveBeenCalled();
    open.mockRestore();
  });

  it("does nothing for an external node whose IRI is not a web URL", () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    render(<OntologyNode {...makeProps({ nodeType: "external" }, "urn:isbn:0451450523")} />);
    fireEvent.click(screen.getByRole("button"));
    expect(open).not.toHaveBeenCalled();
    open.mockRestore();
  });

  it("calls onExpandNode on double-click for unexplored nodes", () => {
    const onExpandNode = vi.fn();
    render(
      <OntologyNode
        {...makeProps({ nodeType: "unexplored", onExpandNode })}
      />
    );
    fireEvent.doubleClick(screen.getByRole("button"));
    expect(onExpandNode).toHaveBeenCalledWith("node-1");
  });

  it("does not call onExpandNode on double-click for non-unexplored nodes", () => {
    const onExpandNode = vi.fn();
    render(
      <OntologyNode {...makeProps({ nodeType: "class", onExpandNode })} />
    );
    fireEvent.doubleClick(screen.getByRole("button"));
    expect(onExpandNode).not.toHaveBeenCalled();
  });

  it("handles Enter keydown for unexplored node", () => {
    const onExpandNode = vi.fn();
    render(
      <OntologyNode
        {...makeProps({ nodeType: "unexplored", onExpandNode })}
      />
    );
    fireEvent.keyDown(screen.getByRole("button"), { key: "Enter" });
    expect(onExpandNode).toHaveBeenCalledWith("node-1");
  });

  it("handles Enter keydown for regular node (calls onNavigate)", () => {
    const onNavigate = vi.fn();
    render(
      <OntologyNode {...makeProps({ nodeType: "class", onNavigate })} />
    );
    fireEvent.keyDown(screen.getByRole("button"), { key: "Enter" });
    expect(onNavigate).toHaveBeenCalledWith("node-1");
  });

  it("handles Space keydown", () => {
    const onNavigate = vi.fn();
    render(
      <OntologyNode {...makeProps({ nodeType: "class", onNavigate })} />
    );
    fireEvent.keyDown(screen.getByRole("button"), { key: " " });
    expect(onNavigate).toHaveBeenCalledWith("node-1");
  });

  it("shows child count when provided and > 0", () => {
    render(<OntologyNode {...makeProps({ childCount: 5 })} />);
    expect(screen.getByText("5 children")).toBeDefined();
  });

  it("shows singular 'child' for count of 1", () => {
    render(<OntologyNode {...makeProps({ childCount: 1 })} />);
    expect(screen.getByText("1 child")).toBeDefined();
  });

  it("does not show child count for external nodes", () => {
    render(
      <OntologyNode {...makeProps({ nodeType: "external", childCount: 3 })} />
    );
    expect(screen.queryByText("3 children")).toBeNull();
  });

  it("does not show child count when 0", () => {
    render(<OntologyNode {...makeProps({ childCount: 0 })} />);
    expect(screen.queryByText(/child/)).toBeNull();
  });

  it("renders type badge for individual nodes", () => {
    render(<OntologyNode {...makeProps({ nodeType: "individual" })} />);
    expect(screen.getByText("I")).toBeDefined();
  });

  it("renders type badge for property nodes", () => {
    render(<OntologyNode {...makeProps({ nodeType: "property" })} />);
    expect(screen.getByText("P")).toBeDefined();
  });

  it("does not render type badge for class nodes", () => {
    render(<OntologyNode {...makeProps({ nodeType: "class" })} />);
    expect(screen.queryByText("I")).toBeNull();
    expect(screen.queryByText("P")).toBeNull();
  });

  it("applies deprecated styling", () => {
    render(
      <OntologyNode {...makeProps({ deprecated: true })} />
    );
    const label = screen.getByText("TestClass");
    expect(label.className).toContain("line-through");
  });

  it("sets aria-label with expand hint for unexplored", () => {
    render(
      <OntologyNode {...makeProps({ nodeType: "unexplored" })} />
    );
    const btn = screen.getByRole("button");
    expect(btn.getAttribute("aria-label")).toBe(
      "TestClass (click to expand)"
    );
  });

  it("names a regular node by its visible label and child count, with no expand hint", () => {
    render(<OntologyNode {...makeProps({ nodeType: "class", childCount: 2 })} />);
    // No aria-label: the name comes from the card's own text, so it always contains what a sighted user reads.
    const btn = screen.getByRole("button", { name: "TestClass 2 children" });
    expect(btn.hasAttribute("aria-label")).toBe(false);
  });

  it("marks a class that needs a parent, in words and in its accessible name", () => {
    render(<OntologyNode {...makeProps({ review: { change: "added", total: 3, undecided: 3, needsParent: true } })} />);
    expect(screen.getByTestId("graph-needs-parent").textContent).toBe("Needs parent");
    expect(screen.getByRole("button").getAttribute("aria-label")).toMatch(/^TestClass, .*needs parent$/);
  });

  it("shows no Needs parent marker on a class that has one", () => {
    render(<OntologyNode {...makeProps({ review: { change: "added", total: 3, undecided: 3 } })} />);
    expect(screen.queryByTestId("graph-needs-parent")).toBeNull();
  });

  describe("with review filters on", () => {
    it("counts only the matching changes and says how many match", () => {
      render(<OntologyNode {...makeProps({ review: { change: "changed", total: 5, undecided: 4, matching: { total: 2, undecided: 1 } } })} />);
      const card = screen.getByRole("button");
      expect(card.getAttribute("aria-label")).toBe("TestClass, changed in this draft, 4 of 5 changes undecided, 2 of 5 changes match the filters, 1 to decide");
      expect(card.getAttribute("title")).toBe("TestClass: 2 of 5 changes match the filters, 1 to decide");
      expect(card.textContent).toContain("1 to decide");
      expect(card.dataset.filtered).toBe("partly");
      expect(card.className).toContain("border-l-amber-500");
    });

    it.each(["added", "removed", "changed", "moved"] as const)("dims a %s class whose changes all sit outside the filters, and says so in words", (change) => {
      render(<OntologyNode {...makeProps({ review: { change, total: 3, undecided: 2, matching: { total: 0, undecided: 0 } } })} />);
      const card = screen.getByRole("button");
      expect(card.getAttribute("aria-label")).toBe(`TestClass, ${change} in this draft, 2 of 3 changes undecided, filtered out: all 3 of its changes sit outside filters`);
      expect(card.getAttribute("title")).toBe("TestClass: filtered out: all 3 of its changes sit outside filters");
      expect(card.textContent).toContain("outside filters");
      expect(card.textContent).not.toContain("to decide");
      expect(card.dataset.filtered).toBe("out");
      expect(card.dataset.change).toBe(change);
      expect(card.className).toMatch(/border(-l)?-slate-500/);
      expect(card.className).not.toMatch(/emerald|rose|amber-/);
    });

    it("shows a card as usual when the filters match every change on it", () => {
      render(<OntologyNode {...makeProps({ review: { change: "changed", total: 3, undecided: 2, matching: { total: 3, undecided: 2 } } })} />);
      const card = screen.getByRole("button");
      expect(card.getAttribute("aria-label")).toBe("TestClass, changed in this draft, 2 of 3 changes undecided");
      expect(card.getAttribute("title")).toBe("TestClass");
      expect(card.dataset.filtered).toBeUndefined();
      expect(card.textContent).toContain("2 to decide");
    });

    it("does not call a class all decided while changes outside the filters still wait", () => {
      render(<OntologyNode {...makeProps({ review: { change: "changed", total: 3, undecided: 2, matching: { total: 1, undecided: 0 } } })} />);
      expect(screen.getByRole("button").textContent).toContain("0 to decide");
      expect(screen.getByRole("button").textContent).not.toContain("all decided");
    });

    it("keeps the Needs parent marker on a card dimmed for sitting outside the filters", () => {
      render(<OntologyNode {...makeProps({ review: { change: "added", total: 3, undecided: 3, needsParent: true, matching: { total: 0, undecided: 0 } } })} />);
      const card = screen.getByRole("button");
      // The class still blocks the pull request, whatever the filters show.
      expect(card.dataset.filtered).toBe("out");
      expect(card.textContent).toContain("outside filters");
      expect(screen.getByTestId("graph-needs-parent").textContent).toBe("Needs parent");
      expect(screen.getByTestId("graph-needs-parent").className).toContain("text-amber-800");
      expect(card.getAttribute("aria-label")).toBe("TestClass, added in this draft, 3 of 3 changes undecided, needs parent, filtered out: all 3 of its changes sit outside filters");
    });

    it("keeps the focus card saturated and swaps its ring when it sits outside the filters", () => {
      render(<OntologyNode {...makeProps({ nodeType: "focus", review: { change: "added", total: 1, undecided: 1, matching: { total: 0, undecided: 0 } } })} />);
      const card = screen.getByRole("button");
      expect(card.className).toContain("bg-primary-700");
      expect(card.className).toContain("ring-slate-300");
      expect(card.getAttribute("aria-label")).toContain("filtered out: its 1 change sits outside filters");
    });
  });
});
