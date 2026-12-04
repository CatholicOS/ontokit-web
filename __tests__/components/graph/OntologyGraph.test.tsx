import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

// ── Mocks ──────────────────────────────────────────────────────────

const mockUseGraphData = vi.fn();

vi.mock("@xyflow/react", () => ({
  ReactFlow: ({ children, nodes }: { children?: React.ReactNode; nodes?: { type?: string }[] }) => (
    <div data-testid="react-flow" data-node-count={nodes?.length} data-ontology-count={nodes?.filter(n => n.type === "ontology").length}
      data-stated-handles={nodes?.filter(n => n.type === "ontology" && (n as { handles?: { type: string }[] }).handles?.map(h => h.type).join() === "target,source").length}>
      {children}
    </div>
  ),
  MiniMap: () => <div data-testid="minimap" />,
  Controls: ({ children }: { children?: React.ReactNode }) => <div data-testid="controls">{children}</div>,
  Background: () => <div data-testid="background" />,
  BackgroundVariant: { Dots: "dots" },
}));

vi.mock("@xyflow/react/dist/style.css", () => ({}));

vi.mock("@/lib/hooks/useGraphData", () => ({
  useGraphData: (...args: unknown[]) => mockUseGraphData(...args),
}));

const mockSiblings = vi.fn((_options?: unknown): unknown[] => []);
vi.mock("@/lib/hooks/useGraphSiblings", () => ({
  useGraphSiblings: (options: unknown) => mockSiblings(options),
}));

vi.mock("@/components/graph/OntologyNode", () => ({
  OntologyNode: () => null,
}));

vi.mock("@/components/graph/OntologyEdge", async importOriginal => ({
  ...(await importOriginal<typeof import("@/components/graph/OntologyEdge")>()),
  OntologyEdge: () => null,
}));

vi.mock("@/lib/utils", () => ({
  cn: (...args: unknown[]) => args.filter(Boolean).join(" "),
}));

// Import after mocks
import { OntologyGraph } from "@/components/graph/OntologyGraph";

// ── Fixtures ───────────────────────────────────────────────────────

const mockGraphData = {
  nodes: [
    { id: "iri:Class1", label: "Class1", nodeType: "focus" as const, deprecated: false, childCount: 2, isExpanded: true },
    { id: "iri:Class2", label: "Class2", nodeType: "class" as const, deprecated: false, childCount: 0, isExpanded: false },
  ],
  edges: [
    { id: "e1", source: "iri:Class1", target: "iri:Class2", edgeType: "subClassOf" as const },
  ],
};

const defaultReturn = {
  graphData: mockGraphData,
  isLoading: false,
  expandNode: vi.fn(),
  resetGraph: vi.fn(),
  resolvedCount: 2,
};

const defaultProps = {
  focusIri: "iri:Class1",
  projectId: "proj-1",
  accessToken: "tok",
  branch: "main",
  onNavigateToClass: vi.fn(),
};

// ── Tests ──────────────────────────────────────────────────────────

describe("OntologyGraph", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseGraphData.mockReturnValue(defaultReturn);
  });

  // --- Basic rendering ---

  it("states every class card's handles, so an edge never waits on a measurement that a rebuild discarded", () => {
    render(<OntologyGraph {...defaultProps} />);
    const flow = screen.getByTestId("react-flow");
    expect(Number(flow.getAttribute("data-ontology-count"))).toBeGreaterThan(0);
    expect(flow.getAttribute("data-stated-handles")).toBe(flow.getAttribute("data-ontology-count"));
  });

  it("renders ReactFlow component", () => {
    render(<OntologyGraph {...defaultProps} />);
    expect(screen.getByTestId("react-flow")).toBeDefined();
  });

  it("renders MiniMap", () => {
    render(<OntologyGraph {...defaultProps} />);
    expect(screen.getByTestId("minimap")).toBeDefined();
  });

  it("renders Controls", () => {
    render(<OntologyGraph {...defaultProps} />);
    expect(screen.getByTestId("controls")).toBeDefined();
  });

  it("renders Background", () => {
    render(<OntologyGraph {...defaultProps} />);
    expect(screen.getByTestId("background")).toBeDefined();
  });

  // --- Empty state (no focusIri) ---

  it("shows empty state when focusIri is null", () => {
    render(<OntologyGraph {...defaultProps} focusIri={null} />);
    expect(screen.getByRole("heading", { name: "Pick a class" })).toBeDefined();
    expect(screen.getByText(/Select a class in the tree/)).toBeDefined();
    expect(screen.queryByTestId("react-flow")).toBeNull();
  });

  // --- Loading state ---

  it("announces loading and hides placeholder counts", () => {
    mockUseGraphData.mockReturnValue({ ...defaultReturn, graphData: null, isLoading: true });
    render(<OntologyGraph {...defaultProps} />);
    expect(screen.getByRole("status").textContent).toBe("Loading graph…");
    expect(screen.queryByText(/0 nodes, 0 edges/)).toBeNull();
  });

  it.each([
    { nodes: [] },
    { nodes: [{ id: "iri:Class1", label: "Class1", nodeType: "focus" }] },
  ])(
    "shows an empty state for a class without connections (case %#)",
    ({ nodes }) => {
      mockUseGraphData.mockReturnValue({ ...defaultReturn, graphData: { nodes, edges: [] } });
      render(<OntologyGraph {...defaultProps} />);
      expect(screen.getByRole("heading", { name: "No connections yet" })).toBeDefined();
      expect(screen.queryByText(/\d+ nodes, \d+ edges/)).toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();
    },
  );

  // --- Toolbar: node/edge counts ---

  it("shows node and edge counts", () => {
    render(<OntologyGraph {...defaultProps} />);
    expect(screen.getByText(/2 nodes, 1 edges/)).toBeDefined();
  });

  it("shows resolved count when > 0", () => {
    render(<OntologyGraph {...defaultProps} />);
    expect(screen.getByText(/2 resolved/)).toBeDefined();
  });

  it("does not show resolved count when 0", () => {
    mockUseGraphData.mockReturnValue({ ...defaultReturn, resolvedCount: 0 });
    render(<OntologyGraph {...defaultProps} />);
    expect(screen.queryByText(/resolved/)).toBeNull();
  });

  // --- Layout direction toggle ---

  it("defaults to Top-Down layout", () => {
    render(<OntologyGraph {...defaultProps} />);
    expect(screen.getByText("Top-Down")).toBeDefined();
  });

  it("toggles to Left-Right layout on click", () => {
    render(<OntologyGraph {...defaultProps} />);
    const toggleBtn = screen.getByLabelText(/Switch to left-to-right layout/);
    fireEvent.click(toggleBtn);
    expect(screen.getByText("Left-Right")).toBeDefined();
  });

  it("toggles back to Top-Down on second click", () => {
    render(<OntologyGraph {...defaultProps} />);
    const toggleBtn = screen.getByLabelText(/Switch to left-to-right layout/);
    fireEvent.click(toggleBtn);
    const toggleBtn2 = screen.getByLabelText(/Switch to top-to-bottom layout/);
    fireEvent.click(toggleBtn2);
    expect(screen.getByText("Top-Down")).toBeDefined();
  });

  // --- Reset button ---

  it("calls resetGraph when Reset button is clicked", () => {
    render(<OntologyGraph {...defaultProps} />);
    const resetBtn = screen.getByLabelText("Reset graph");
    fireEvent.click(resetBtn);
    expect(defaultReturn.resetGraph).toHaveBeenCalledTimes(1);
  });

  // --- Fit view button ---

  it("renders the Center on focus button inside controls", () => {
    render(<OntologyGraph {...defaultProps} />);
    expect(screen.getByLabelText("Center on focus")).toBeDefined();
  });

  it("shows the error and offers a keyboard-focusable Retry", () => {
    mockUseGraphData.mockReturnValue({
      ...defaultReturn,
      graphData: null,
      error: "Could not load the relationship graph.",
    });
    render(<OntologyGraph {...defaultProps} />);
    expect(screen.getByRole("alert").textContent).toContain("Could not load the relationship graph.");
    expect(screen.getByRole("heading", { name: "Graph failed to load" })).toBeDefined();
    expect(screen.queryByText("No connections yet")).toBeNull();
    expect(screen.queryByText(/0 nodes, 0 edges/)).toBeNull();

    const retry = screen.getByRole("button", { name: "Retry" });
    retry.focus();
    expect(document.activeElement).toBe(retry);
    fireEvent.click(retry);
    expect(defaultReturn.resetGraph).toHaveBeenCalledTimes(1);
  });

  // --- Passes correct options to useGraphData ---

  it("passes correct options to useGraphData", () => {
    render(<OntologyGraph {...defaultProps} />);
    expect(mockUseGraphData).toHaveBeenCalledWith(
      expect.objectContaining({
        focusIri: "iri:Class1",
        projectId: "proj-1",
        accessToken: "tok",
        branch: "main",
      })
    );
  });
});

describe("view switches", () => {
  const family = {
    nodes: [
      { id: "iri:Class1", label: "Dog", nodeType: "focus" as const, childCount: 1 },
      { id: "iri:Mammal", label: "Mammal", nodeType: "root" as const },
      { id: "iri:Puppy", label: "Puppy", nodeType: "class" as const },
      { id: "iri:Vet", label: "Vet", nodeType: "class" as const },
    ],
    edges: [
      { id: "e1", source: "iri:Class1", target: "iri:Mammal", edgeType: "subClassOf" as const },
      { id: "e2", source: "iri:Puppy", target: "iri:Class1", edgeType: "subClassOf" as const },
      { id: "e3", source: "iri:Class1", target: "iri:Vet", edgeType: "relation" as const, label: "treated by" },
    ],
  };
  const drawn = () => Number(screen.getByTestId("react-flow").getAttribute("data-ontology-count"));

  beforeEach(() => {
    vi.clearAllMocks();
    mockUseGraphData.mockReturnValue({ ...defaultReturn, graphData: family });
    mockSiblings.mockReturnValue([
      { id: "iri:Cat", label: "Cat", parentId: "iri:Mammal" },
      { id: "iri:Whale", label: "Whale", parentId: "iri:Mammal" },
    ]);
  });

  it("asks for the siblings of the focus's parents", () => {
    render(<OntologyGraph {...defaultProps} />);
    expect(mockSiblings).toHaveBeenCalledWith(expect.objectContaining({ projectId: "proj-1", parentIris: ["iri:Mammal"], branch: "main", accessToken: "tok" }));
  });

  it("starts with children on and siblings off, each with its count", () => {
    render(<OntologyGraph {...defaultProps} />);
    const siblings = screen.getByRole("switch", { name: "Siblings, 2" });
    const children = screen.getByRole("switch", { name: "Children, 1" });
    expect(siblings.getAttribute("aria-checked")).toBe("false");
    expect(children.getAttribute("aria-checked")).toBe("true");
    expect(drawn()).toBe(4);
  });

  it("adds siblings and removes children on demand, from the keyboard too", () => {
    const onViewChange = vi.fn();
    render(<OntologyGraph {...defaultProps} onViewChange={onViewChange} />);
    const siblings = screen.getByRole("switch", { name: "Siblings, 2" });
    siblings.focus();
    expect(document.activeElement).toBe(siblings);
    fireEvent.click(siblings);
    expect(siblings.getAttribute("aria-checked")).toBe("true");
    expect(drawn()).toBe(6);
    expect(onViewChange).toHaveBeenLastCalledWith({ siblings: true, children: true });
    fireEvent.click(screen.getByRole("switch", { name: "Children, 1" }));
    expect(drawn()).toBe(5);
    expect(onViewChange).toHaveBeenLastCalledWith({ siblings: true, children: false });
  });

  it("follows the view its parent controls", () => {
    render(<OntologyGraph {...defaultProps} view={{ siblings: true, children: false }} />);
    expect(screen.getByRole("switch", { name: "Siblings, 2" }).getAttribute("aria-checked")).toBe("true");
    expect(drawn()).toBe(5);
  });

  it("disables a switch that has nothing to show", () => {
    mockSiblings.mockReturnValue([]);
    render(<OntologyGraph {...defaultProps} />);
    expect((screen.getByRole("switch", { name: "Siblings, 0" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("describes every relationship, with its label, to assistive technology", () => {
    render(<OntologyGraph {...defaultProps} />);
    const canvas = screen.getByRole("group", { name: "Graph of Dog" });
    const description = document.getElementById(canvas.getAttribute("aria-describedby")!)!.textContent;
    expect(description).toContain("Dog subclass of Mammal");
    expect(description).toContain("Dog treated by Vet");
  });
});

describe("key", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseGraphData.mockReturnValue(defaultReturn);
    mockSiblings.mockReturnValue([]);
  });

  it("is always visible and lists only what the canvas shows", () => {
    render(<OntologyGraph {...defaultProps} />);
    const key = screen.getByRole("group", { name: "Key" });
    expect(key.textContent).toContain("Subclass of");
    expect(key.textContent).toContain("Focus");
    expect(key.textContent).not.toContain("See also");
    expect(key.textContent).not.toContain("Root");
  });

  it("names each relationship type present", () => {
    mockUseGraphData.mockReturnValue({
      ...defaultReturn,
      graphData: {
        nodes: [...mockGraphData.nodes, { id: "iri:Other", label: "Other", nodeType: "external" as const }],
        edges: [
          ...mockGraphData.edges,
          { id: "e2", source: "iri:Class1", target: "iri:Other", edgeType: "seeAlso" as const },
          { id: "e3", source: "iri:Class1", target: "iri:Other", edgeType: "equivalentClass" as const },
          { id: "e4", source: "iri:Class1", target: "iri:Other", edgeType: "disjointWith" as const },
          { id: "e5", source: "iri:Class1", target: "iri:Other", edgeType: "relation" as const, label: "made of" },
        ],
      },
    });
    render(<OntologyGraph {...defaultProps} />);
    const key = screen.getByRole("group", { name: "Key" }).textContent;
    for (const name of ["Subclass of", "See also", "Object property", "Equivalent to", "Disjoint with", "External link"]) {
      expect(key).toContain(name);
    }
  });
});
