import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearGraphLookupCache } from "@/lib/hooks/useGraphData";
import { OntologyGraph } from "@/components/graph/OntologyGraph";

const iri = (name: string) => `https://example.test/${name}`;
const fetchBoundary = vi.fn<typeof fetch>();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const graph = (url: URL) => json({
  focus_iri: url.searchParams.get("class_iri"), focus_label: "", nodes: [], edges: [],
});
let missing = false;
beforeEach(() => {
  missing = false;
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(600);
  vi.stubGlobal("ResizeObserver", class {
    constructor(private callback: ResizeObserverCallback) {}
    observe(target: Element) { queueMicrotask(() => { if (target.isConnected) this.callback([{ target, contentRect: { width: 800, height: 600 } } as ResizeObserverEntry], this as unknown as ResizeObserver); }); }
    unobserve() {}
    disconnect() {}
  });
  vi.stubGlobal("DOMMatrixReadOnly", class { m22 = 1; });
  fetchBoundary.mockReset().mockImplementation(async input => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/classes/graph")) return graph(url);
    if (url.pathname.endsWith("/ancestors") || url.pathname.endsWith("/children")) return json({ nodes: [] });
    if (url.pathname.endsWith("/search")) return json({ results: [] });
    if (url.pathname.includes("/classes/")) {
      const target = decodeURIComponent(url.pathname.split("/classes/")[1]);
      if (missing && target === iri("Parent")) return json({ detail: "Unavailable" }, 404);
      const name = target === iri("Focus") ? "Focus" : "Parent";
      return json({ iri: target, labels: [{ value: name, lang: "en" }], comments: [], parent_iris: name === "Focus" ? [iri("Parent")] : [], annotations: [], deprecated: false, equivalent_iris: [], disjoint_iris: [] });
    }
    throw new Error(`Unexpected graph request: ${url.pathname}`);
  });
  vi.stubGlobal("fetch", fetchBoundary);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); clearGraphLookupCache(); });
const props = { focusIri: iri("Focus"), projectId: "graph", branch: "review", accessToken: "fixture-token" };

describe("graph with real React Flow, ELK layout, nodes and API loading", () => {
  it("expands an unexplored node through the real loader and preserves the existing graph", async () => {
    const names = ["Focus", "First", "Second", "Third", "Fourth", "Fifth"];
    fetchBoundary.mockImplementation(async input => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/classes/graph")) return graph(url);
      if (url.pathname.endsWith("/ancestors") || url.pathname.endsWith("/children")) return json({ nodes: [] });
      const target = decodeURIComponent(url.pathname.split("/classes/")[1]);
      const index = names.findIndex(name => iri(name) === target);
      if (index < 0) throw new Error(`Unexpected graph request: ${url.pathname}`);
      return json({ iri: target, labels: [{ value: names[index], lang: "en" }], comments: [], parent_iris: index < names.length - 1 ? [iri(names[index + 1])] : [], annotations: [], deprecated: false, equivalent_iris: [], disjoint_iris: [] });
    });
    const navigate = vi.fn();
    render(<OntologyGraph {...props} onNavigateToClass={navigate} />);
    const unexplored = await screen.findByRole("button", { name: "Fourth (click to expand)" });
    expect(screen.getByText("5 nodes, 4 edges (4 resolved)")).toBeDefined();
    expect(fetchBoundary.mock.calls.some(([input]) => String(input).includes(encodeURIComponent(iri("Fourth"))))).toBe(false);
    fireEvent.doubleClick(unexplored);
    await screen.findByRole("button", { name: "Fifth" });
    await waitFor(() => expect(screen.getByText("6 nodes, 5 edges (6 resolved)")).toBeDefined());
    expect(screen.getByRole("button", { name: "Focus" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Fourth" })).toBeDefined();
    expect(navigate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Fourth" }));
    expect(navigate).toHaveBeenCalledExactlyOnceWith(iri("Fourth"));
  });

  it("loads a relationship graph and navigates a rendered node", async () => {
    const navigate = vi.fn();
    render(<OntologyGraph {...props} onNavigateToClass={navigate} />);
    const focus = await screen.findByRole("button", { name: "Focus" });
    fireEvent.click(focus);
    expect(navigate).toHaveBeenCalledExactlyOnceWith(iri("Focus"));
    expect(await screen.findByRole("button", { name: "Parent" })).toBeDefined();
    expect(screen.getByText("2 nodes, 1 edges (2 resolved)")).toBeDefined();
  });

  it("loads the server graph after a failed request and explicit retry", async () => {
    const focus = { id: iri("Focus"), iri: iri("Focus"), label: "Focus", node_type: "focus" };
    const parent = { id: iri("Parent"), iri: iri("Parent"), label: "Parent", node_type: "root" };
    const descendant = { id: iri("Child"), iri: iri("Child"), label: "Child", node_type: "class" };
    const serveDetail = fetchBoundary.getMockImplementation()!;
    const graphCall = vi.fn()
      .mockReturnValueOnce(json({ detail: "Server error" }, 500))
      .mockReturnValueOnce(json({
        focus_iri: focus.iri,
        focus_label: focus.label,
        nodes: [focus, parent, descendant],
        edges: [
          { id: "parent", source: parent.id, target: focus.id, edge_type: "subClassOf" },
          { id: "child", source: focus.id, target: descendant.id, edge_type: "subClassOf" },
        ],
      }));
    fetchBoundary.mockImplementation((input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/classes/graph")) {
        expect(url.searchParams.get("class_iri")).toBe(props.focusIri);
        expect(url.searchParams.get("branch")).toBe(props.branch);
        return graphCall();
      }
      return serveDetail(input, init);
    });

    render(<OntologyGraph {...props} />);
    expect(await screen.findByRole("alert")).toBeDefined();
    expect(screen.queryByText(/0 nodes, 0 edges/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("button", { name: "Child" })).toBeDefined();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText(/3 nodes, 2 edges/)).toBeDefined();
    expect(graphCall).toHaveBeenCalledTimes(2);
  });

  it("keeps a failed neighbor visible alongside the resolved focus", async () => {
    missing = true;
    render(<OntologyGraph {...props} />);
    await screen.findByRole("button", { name: "Parent (click to expand)" });
    expect(screen.getByRole("button", { name: "Focus" })).toBeDefined();
    expect(screen.getByText("2 nodes, 1 edges (1 resolved)")).toBeDefined();
  });

  it("renders the empty selection without requesting graph data", () => {
    render(<OntologyGraph {...props} focusIri={null} />);
    expect(screen.getByText("Pick a class")).toBeDefined();
    expect(fetchBoundary).not.toHaveBeenCalled();
  });
});


it("centres on the focus again after zooming with the real graph controls", async () => {
  const { container } = render(<OntologyGraph {...props} />);
  await screen.findByRole("button", { name: "Parent" });
  const viewport = container.querySelector('.react-flow__viewport') as HTMLElement;
  await waitFor(() => expect(viewport.style.transform).not.toBe('translate(0px,0px) scale(1)'));
  const fitted = viewport.style.transform;
  fireEvent.click(screen.getByRole('button', { name: 'Zoom In' }));
  await waitFor(() => expect(viewport.style.transform).not.toBe(fitted));
  const zoomed = viewport.style.transform;
  const scale = (transform: string) => Number(transform.match(/scale\(([^)]+)\)/)![1]);
  fireEvent.click(screen.getByRole('button', { name: 'Center on focus' }));
  await waitFor(() => expect(scale(viewport.style.transform)).toBeLessThan(scale(zoomed)));
});
