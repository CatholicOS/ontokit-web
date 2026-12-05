import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createDemoEditor } from "@/lib/compare/fixtureEditor";
import { createFixtureBackend } from "@/lib/compare/fixtureBackend";
import { buildDemoHierarchy, buildDemoItems, COMPARE_DEMO_BASE, COMPARE_DEMO_HEAD } from "@/lib/compare/fixtures";
import type { GraphData } from "@/lib/graph/types";

const ns = "https://folio.example/";
const demo = createDemoEditor();

/** The demo graph route's answer in the client's shape. */
function demoGraph(iri: string, side: "base" | "head"): GraphData | null {
  const answer = demo.graph(iri, side);
  return answer && {
    nodes: answer.nodes.map((node) => ({ id: node.id, label: node.label, nodeType: node.node_type })),
    edges: answer.edges.map((edge) => edge.edge_type === "subClassOf"
      ? { id: edge.id, source: edge.target, target: edge.source, edgeType: "subClassOf" as const }
      : { id: edge.id, source: edge.source, target: edge.target, edgeType: "seeAlso" as const }),
  };
}

interface FlowNode { id: string; type?: string; data: { label: string; review?: { change: string; matching?: { total: number; undecided: number } }; onNavigate?: (iri: string) => void } }
interface FlowEdge { id: string; data: { change?: string; edgeType: string; outsideFilters?: boolean } }
vi.mock("@xyflow/react", () => ({
  ReactFlow: ({ nodes, edges, children }: { nodes: FlowNode[]; edges: FlowEdge[]; children?: React.ReactNode }) => (
    <div>
      {children}
      {nodes.filter((node) => node.type === "ontology").map((node) => (
        <button key={node.id} data-change={node.data.review?.change ?? "none"} data-matching={node.data.review?.matching?.total} onClick={() => node.data.onNavigate?.(node.id)}>{node.data.label}</button>
      ))}
      {edges.map((edge) => <span key={edge.id} data-testid="edge" data-change={edge.data.change ?? "none"} data-outside={edge.data.outsideFilters ? "yes" : "no"}>{edge.id}</span>)}
    </div>
  ),
  MiniMap: () => <div data-testid="minimap" />,
  Controls: () => null,
  Background: () => null,
  BackgroundVariant: { Dots: "dots" },
}));
vi.mock("@xyflow/react/dist/style.css", () => ({}));
vi.mock("@/components/graph/OntologyNode", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/graph/OntologyNode")>()),
  OntologyNode: () => null,
}));
vi.mock("@/components/graph/OntologyEdge", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/graph/OntologyEdge")>()),
  OntologyEdge: () => null,
}));
vi.mock("@/lib/hooks/useGraphData", () => ({
  useGraphData: ({ focusIri, branch }: { focusIri: string | null; branch?: string }) => {
    const graphData = focusIri ? demoGraph(focusIri, branch === COMPARE_DEMO_BASE ? "base" : "head") : null;
    return { graphData, isLoading: false, error: focusIri && !graphData ? "Could not load the relationship graph." : null, expandNode: vi.fn(), resetGraph: vi.fn(), resolvedCount: 0 };
  },
}));
const siblings = vi.hoisted(() => ({ entries: [] as Array<{ id: string; label: string; parentId: string }> }));
vi.mock("@/lib/hooks/useGraphSiblings", () => ({ useGraphSiblings: () => siblings.entries }));
const review = vi.hoisted(() => ({ value: null as unknown }));
vi.mock("@/components/review/ReviewModeProvider", () => ({ useReviewMode: () => review.value }));
const ghost = vi.hoisted(() => ({ select: vi.fn() }));
vi.mock("@/lib/hooks/useReviewTree", () => ({ selectReviewGhost: ghost.select }));

import { OntologyGraph } from "@/components/graph/OntologyGraph";

function open(local: string, onNavigateToClass = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <OntologyGraph focusIri={`${ns}${local}`} projectId="compare-demo" branch={COMPARE_DEMO_HEAD} onNavigateToClass={onNavigateToClass} />
    </QueryClientProvider>,
  );
  return onNavigateToClass;
}

describe("graph in review mode", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    siblings.entries = [];
    review.value = {
      projectId: "compare-demo",
      backend: createFixtureBackend({ items: buildDemoItems(), hierarchy: buildDemoHierarchy() }),
      viewer: "reviewer",
      ghostRef: COMPARE_DEMO_BASE,
      state: { base: COMPARE_DEMO_BASE, head: COMPARE_DEMO_HEAD },
    };
  });

  it("marks an added child and its link, and lists both in the key", async () => {
    open("Lease");
    expect((await screen.findByRole("button", { name: "Rent escalation clause" })).dataset.change).toBe("added");
    expect(screen.getByRole("button", { name: "Lease" }).dataset.change).toBe("changed");
    expect(screen.getAllByTestId("edge").filter((edge) => edge.dataset.change === "added")).toHaveLength(2);
    const key = screen.getByRole("group", { name: "Key" });
    expect(key.textContent).toContain("Added link");
    expect(key.textContent).toContain("Added class");
    expect(key.textContent).toContain("Changed class");
    expect(screen.queryByTestId("minimap")).toBeNull();
  });

  it("keeps a removed child on the canvas as a ghost and opens it from the base", async () => {
    const navigate = open("Payment");
    const removed = await screen.findByRole("button", { name: "Late payment fee" });
    expect(removed.dataset.change).toBe("removed");
    expect(screen.getByRole("button", { name: "Security deposit" }).dataset.change).toBe("moved");
    expect(screen.getAllByTestId("edge").filter((edge) => edge.dataset.change === "removed")).toHaveLength(2);
    expect(screen.getByRole("group", { name: "Graph of Payment" }).getAttribute("aria-describedby")).toBeTruthy();
    expect(screen.getByText(/Late payment fee subclass of Payment \(removed in this draft\)/)).toBeTruthy();
    fireEvent.click(removed);
    expect(ghost.select).toHaveBeenCalledWith(`${ns}LatePaymentFee`);
    expect(navigate).toHaveBeenCalledWith(`${ns}LatePaymentFee`);
    fireEvent.click(screen.getByRole("button", { name: "Security deposit" }));
    expect(ghost.select).toHaveBeenLastCalledWith(null);
  });

  it("draws a removed class from the base side instead of failing", async () => {
    open("LatePaymentFee");
    expect((await screen.findByRole("button", { name: "Late payment fee" })).dataset.change).toBe("removed");
    expect(screen.queryByText("Graph failed to load")).toBeNull();
  });

  it("marks a sibling the draft changed once the Siblings switch is on", async () => {
    siblings.entries = [{ id: `${ns}Landlord`, label: "Landlord", parentId: `${ns}Party` }, { id: `${ns}Tenant`, label: "Tenant", parentId: `${ns}Party` }];
    open("Tenant");
    const toggle = await screen.findByRole("switch", { name: /^Siblings/ });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByRole("button", { name: "Landlord" })).toBeNull();
    fireEvent.click(toggle);
    await waitFor(() => expect(screen.getByRole("button", { name: "Landlord" }).dataset.change).toBe("changed"));
  });

  describe("with review filters on", () => {
    const filterBy = (filters: Record<string, string[]>) => {
      const value = review.value as { backend: ReturnType<typeof createFixtureBackend> };
      const compare = vi.spyOn(value.backend, "compare");
      review.value = { ...value, hasFilters: true, state: { base: COMPARE_DEMO_BASE, head: COMPARE_DEMO_HEAD, filters } };
      return compare;
    };

    it("draws every change and dims the classes and links the filters exclude", async () => {
      const compare = filterBy({ language: ["es"] });
      open("Lease");
      const lease = await screen.findByRole("button", { name: "Lease" });
      await waitFor(() => expect(lease.dataset.matching).toBe("1"));
      const added = screen.getByRole("button", { name: "Rent escalation clause" });
      expect(added.dataset.change).toBe("added");
      expect(added.dataset.matching).toBe("0");
      const links = screen.getAllByTestId("edge").filter((edge) => edge.dataset.change === "added");
      expect(links).toHaveLength(2);
      expect(links.every((edge) => edge.dataset.outside === "yes")).toBe(true);
      expect(screen.getAllByTestId("edge").filter((edge) => edge.dataset.change === "none").every((edge) => edge.dataset.outside === "no")).toBe(true);
      expect(screen.getByTestId("graph-filter-note").textContent).toBe("Dimmed: outside filters");
      expect(screen.getByText(/Rent escalation clause subclass of Lease \(added in this draft, outside filters\)/)).toBeTruthy();
      // The filtered read is bounded by the classes on the canvas: every call names them.
      const filteredReads = compare.mock.calls.filter(([query]) => (query.language ?? []).length > 0);
      expect(filteredReads.length).toBeGreaterThan(0);
      expect(filteredReads.every(([query]) => (query.entity ?? []).length > 0 && (query.entity ?? []).length <= 50)).toBe(true);
    });

    it("dims nothing and shows no note while no filter is on", async () => {
      open("Lease");
      const lease = await screen.findByRole("button", { name: "Lease" });
      await waitFor(() => expect(lease.dataset.change).toBe("changed"));
      expect(lease.dataset.matching).toBeUndefined();
      expect(screen.getAllByTestId("edge").every((edge) => edge.dataset.outside === "no")).toBe(true);
      expect(screen.queryByTestId("graph-filter-note")).toBeNull();
    });

    it("says so, and dims nothing, when the filtered read fails", async () => {
      filterBy({ language: ["es"] });
      const value = review.value as { backend: ReturnType<typeof createFixtureBackend> };
      const compare: typeof value.backend.compare = (query) =>
        ((query.language ?? []).length > 0 ? Promise.reject(new Error("offline")) : value.backend.compare(query));
      review.value = { ...value, backend: { ...value.backend, compare } };
      open("Lease");
      expect((await screen.findByTestId("graph-filter-note")).textContent).toBe("Filters could not load for this graph, so nothing is dimmed");
      expect(screen.getByRole("button", { name: "Lease" }).dataset.matching).toBeUndefined();
    });

    it("dims a sibling the filters exclude once the Siblings switch is on", async () => {
      filterBy({ change_type: ["annotation_added"], language: ["en"], origin: ["human"] });
      siblings.entries = [{ id: `${ns}Landlord`, label: "Landlord", parentId: `${ns}Party` }, { id: `${ns}Tenant`, label: "Tenant", parentId: `${ns}Party` }];
      open("Tenant");
      fireEvent.click(await screen.findByRole("switch", { name: /^Siblings/ }));
      await waitFor(() => expect(screen.getByRole("button", { name: "Landlord" }).dataset.matching).toBe("0"));
      expect(screen.getByRole("button", { name: "Landlord" }).dataset.change).toBe("changed");
    });
  });

  it("draws the graph as loaded outside review, with no review reads", () => {
    review.value = null;
    render(<OntologyGraph focusIri={`${ns}Lease`} projectId="compare-demo" branch={COMPARE_DEMO_HEAD} />);
    expect(screen.getByRole("button", { name: "Rent escalation clause" }).dataset.change).toBe("none");
    expect(screen.getAllByTestId("edge").every((edge) => edge.dataset.change === "none")).toBe(true);
    expect(screen.getByRole("group", { name: "Key" }).textContent).not.toMatch(/Added|Removed|Changed/);
    expect(screen.getByTestId("minimap")).toBeTruthy();
  });
});
