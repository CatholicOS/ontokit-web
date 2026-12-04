import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { DeveloperEditorLayout, type DeveloperEditorLayoutProps } from "@/components/editor/developer/DeveloperEditorLayout";
import userEvent from "@testing-library/user-event";
import type { OntologySourceEditorRef } from "@/components/editor/OntologySourceEditor";
import { layoutFetch, layoutNs, layoutProps, LayoutProviders } from "../../fixtures/editor-layout-harness";
import { useSelectionStore } from "@/lib/stores/selectionStore";
import { useSuggestionStore } from "@/lib/stores/suggestionStore";

const session = vi.hoisted(() => ({ signedIn: false }));
vi.mock("next-auth/react", () => ({
  useSession: () => session.signedIn
    ? { data: { user: {}, accessToken: "fixture" }, status: "authenticated" }
    : { data: null, status: "unauthenticated" },
}));
// Browser-only source/graph surfaces terminate the chain; all tree/detail children stay real.
vi.mock("next/dynamic", () => ({ default: (loader: () => unknown) => {
  if (!String(loader).includes("OntologySourceEditor")) return function GraphBoundary() { return <div>Browser graph boundary</div>; };
  return function SourceBoundary(props: { initialValue: string; onScrollComplete: () => void }) {
    // Match OntologySourceEditor: initialValue seeds local state only at mount.
    const [value] = React.useState(props.initialValue);
    return <div><pre data-testid="source-value">{value}</pre><button onClick={props.onScrollComplete}>Finish source scroll</button></div>;
  };
} }));
beforeEach(() => { session.signedIn = false; useSelectionStore.getState().clear(); useSuggestionStore.getState().clearAllSuggestions(); vi.stubGlobal("fetch", layoutFetch()); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
function props(overrides: Partial<DeveloperEditorLayoutProps> = {}): DeveloperEditorLayoutProps {
  return { ...layoutProps(), sourceContent: layoutProps().sourceContent!, setSourceContent: vi.fn(), isLoadingSource: false,
    sourceError: null, isPreloading: false, loadSourceContent: vi.fn().mockResolvedValue(undefined), sourceIriIndex: new Map(),
    pendingScrollIri: null, setPendingScrollIri: vi.fn(), sourceEditorRef: { current: null }, onSaveSource: vi.fn().mockResolvedValue(undefined), ...overrides };
}
const mount = (p = props()) => render(<LayoutProviders><DeveloperEditorLayout {...p} /></LayoutProviders>);

describe("developer layout real tree/detail integration", () => {
  it("selects the tree class and requests siblings exactly once", async () => {
    session.signedIn = true;
    const root = layoutNs + "Root";
    const child = layoutNs + "Child";
    const requests: unknown[] = [];
    const normal = layoutFetch();
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input);
      let body: unknown;
      if (url.includes("/llm/status")) body = { configured: true, budget_exhausted: false };
      else if (url.includes("/llm/generate-suggestions")) {
        requests.push(JSON.parse(String(init?.body)));
        body = {
          suggestions: [{ iri: layoutNs + "Peer", label: "Peer", suggestion_type: "siblings", provenance: "llm-proposed", validation_errors: [], duplicate_verdict: "pass", duplicate_candidates: [] }],
          input_tokens: 12, output_tokens: 5,
        };
      } else if (url.includes("/ontology/classes/")) {
        body = { iri: child, labels: [{ value: "Child", lang: "en" }], comments: [], annotations: [],
          parent_iris: [root], parent_labels: { [root]: "Root" }, child_count: 0, is_defined: true };
      } else if (url.includes("/lint/")) body = { items: [] };
      else return normal(input);
      return new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
    });

    function Editor() {
      const [selectedIri, selectNode] = React.useState<string | null>(null);
      return <DeveloperEditorLayout {...props({
        selectedIri, selectNode, userRole: "editor",
        nodes: [{ iri: root, label: "Root", isExpanded: true, isLoading: false, hasChildren: true,
          children: [{ iri: child, label: "Child", isExpanded: false, isLoading: false, hasChildren: false, children: [] }] }],
      })} />;
    }

    render(<LayoutProviders><Editor /></LayoutProviders>);
    fireEvent.contextMenu(screen.getByRole("treeitem", { name: "Child" }));
    const item = await screen.findByRole("menuitem", { name: "Suggest Siblings" });
    await waitFor(() => expect(item.hasAttribute("data-disabled")).toBe(false));
    fireEvent.click(item);
    const heading = await screen.findByRole("heading", { name: "Suggested siblings of Child" });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(useSelectionStore.getState()).toMatchObject({ iri: child, type: "class" });
    expect(requests).toEqual([{ class_iri: child, branch: "work", suggestion_type: "siblings", batch_size: 5 }]);
  });

  it("scrolls to a pending card and updates the badge after acceptance", () => {
    const scope = { projectId: "layout-project", branch: "work" };
    useSuggestionStore.getState().setSuggestions(scope, layoutNs + "first", "children", [{ iri: layoutNs + "new", label: "New", suggestion_type: "children", provenance: "llm-proposed", validation_errors: [], duplicate_verdict: "pass", duplicate_candidates: [] }]);
    const scroll = vi.fn();
    render(<LayoutProviders><DeveloperEditorLayout {...props()} /><ul><li role="listitem" tabIndex={-1} ref={node => { if (node) node.scrollIntoView = scroll; }}>Pending target</li></ul></LayoutProviders>);
    fireEvent.click(screen.getByTitle("1 pending suggestion — click to scroll to first"));
    expect(scroll).toHaveBeenCalledExactlyOnceWith({ behavior: "smooth", block: "center" });
    expect(document.activeElement).toBe(screen.getByRole("listitem"));
    act(() => useSuggestionStore.getState().acceptSuggestion(scope, layoutNs + "first", "children", 0));
    expect(screen.queryByTitle(/pending suggestion/)).toBeNull();
  });

  it("navigates API properties through parsed panels, sibling controls and shared selection", async () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Properties" }));
    fireEvent.click(await screen.findByText("First relation"));
    await screen.findByRole("heading", { name: "First relation" });
    fireEvent.click(screen.getByRole("button", { name: "Next class in branch" }));
    await screen.findByRole("heading", { name: "Second relation" });
    expect(useSelectionStore.getState()).toMatchObject({ iri: layoutNs + "second", type: "property" });
    fireEvent.click(screen.getByRole("button", { name: "Individuals" }));
    fireEvent.click(await screen.findByText("Alice"));
    await screen.findByRole("heading", { name: "Alice" });
    expect(useSelectionStore.getState()).toMatchObject({ iri: layoutNs + "alice", type: "individual" });
  });

  it("preloads empty source only once across repeated hover events", () => {
    const p = props({ sourceContent: "" }); mount(p);
    const sourceTab = screen.getByRole("button", { name: "Source" });
    fireEvent.mouseEnter(sourceTab); fireEvent.mouseLeave(sourceTab); fireEvent.mouseEnter(sourceTab);
    expect(p.loadSourceContent).toHaveBeenCalledTimes(1);
    expect(p.loadSourceContent).toHaveBeenCalledWith(true);
  });

  it("waits for a hovered source request before mounting the editor", async () => {
    let resolveSource!: (content: string) => void;
    const request = new Promise<string>(resolve => { resolveSource = resolve; });
    const load = vi.fn();
    function DeferredSource() {
      const [sourceContent, setSourceContent] = React.useState("");
      const [isPreloading, setIsPreloading] = React.useState(false);
      const loadSourceContent = React.useCallback(async (isPreload?: boolean) => {
        load(isPreload);
        setIsPreloading(true);
        setSourceContent(await request);
        setIsPreloading(false);
      }, []);
      return <DeveloperEditorLayout {...props({ sourceContent, setSourceContent, isPreloading, loadSourceContent })} />;
    }
    render(<LayoutProviders><DeferredSource /></LayoutProviders>);
    const sourceTab = screen.getByRole("button", { name: "Source" });
    fireEvent.mouseEnter(sourceTab);
    fireEvent.click(sourceTab);
    expect(screen.getByText("Loading source...")).toBeDefined();
    expect(screen.queryByTestId("source-value")).toBeNull();
    await act(async () => { resolveSource("Loaded branch source"); await request; });
    expect(screen.getByTestId("source-value").textContent).toBe("Loaded branch source");
    expect(load).toHaveBeenCalledExactlyOnceWith(true);
    expect(screen.queryByText("Loading source...")).toBeNull();
  });

  it("lets an error be retried and completes source scrolling through the editor boundary", () => {
    const p = props({ sourceError: "Repository unavailable" });
    const { rerender } = mount(p);
    fireEvent.click(screen.getByRole("button", { name: "Source" }));
    expect(screen.getByText("Repository unavailable")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Try Again" }));
    expect(p.loadSourceContent).toHaveBeenCalledWith(false);
    rerender(<LayoutProviders><DeveloperEditorLayout {...p} sourceError={null} /></LayoutProviders>);
    fireEvent.click(screen.getByRole("button", { name: "Finish source scroll" }));
    expect(p.setPendingScrollIri).toHaveBeenCalledWith(null);
  });

  it("captures unsaved editor text before returning to the real tree", () => {
    const sourceEditorRef: React.RefObject<OntologySourceEditorRef | null> = { current: { getValue: () => "edited source", scrollToIri: vi.fn().mockReturnValue(false), insertAtEnd: vi.fn(), replaceValue: vi.fn() } };
    const p = props({ sourceEditorRef }); mount(p);
    fireEvent.click(screen.getByRole("button", { name: "Source" }));
    fireEvent.click(screen.getByRole("button", { name: "Tree" }));
    expect(p.setSourceContent).toHaveBeenCalledWith("edited source");
    expect(screen.getByText("No classes found in this ontology")).toBeDefined();
  });

  it("external untyped navigation requests source scrolling and cleans the navigation ref", () => {
    const entityNavigationRef: React.RefObject<((iri: string, type?: string) => void) | null> = { current: null };
    const p = props({ entityNavigationRef }); const { unmount } = mount(p);
    act(() => entityNavigationRef.current!(layoutNs + "untyped", "other"));
    expect(p.setPendingScrollIri).toHaveBeenCalledWith(layoutNs + "untyped");
    expect(screen.getByRole("button", { name: "Finish source scroll" })).toBeDefined();
    unmount(); expect(entityNavigationRef.current).toBeNull();
  });

  it("renders loading feedback while the source request is outstanding", () => {
    const p = props({ sourceContent: "", isLoadingSource: true }); mount(p);
    fireEvent.click(screen.getByRole("button", { name: "Source" }));
    expect(screen.getByText("Loading source...")).toBeDefined();
    expect(p.loadSourceContent).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Finish source scroll" })).toBeNull();
  });
  it("keeps a real unsaved property form mounted and inert while preview follows selection", async () => {
    const onUpdateProperty = vi.fn().mockResolvedValue(undefined);
    const p = props({ canEdit: true, onUpdateProperty, sourceFilePath: "ontology.ttl" });
    mount(p);
    expect(screen.getByRole("tab", { name: "Detail" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Properties" }));
    fireEvent.click(await screen.findByText("First relation"));
    const input = await screen.findByDisplayValue("First relation");
    fireEvent.change(input, { target: { value: "Unsaved relation" } });
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Entity source" }), { button: 0, ctrlKey: false });
    const preview = screen.getByRole("region", { name: "Entity source preview" });
    expect((await within(preview).findByLabelText("Source excerpts")).textContent).toContain('rdfs:label "First relation"');
    expect(within(preview).queryByText(/Unsaved relation/)).toBeNull();
    const detail = input.closest('[role="tabpanel"]')!;
    expect(detail.hasAttribute("hidden")).toBe(true);
    expect(detail.hasAttribute("inert")).toBe(true);
    expect(onUpdateProperty).not.toHaveBeenCalled();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Detail" }), { button: 0, ctrlKey: false });
    expect(screen.getByDisplayValue("Unsaved relation")).toBe(input);
    expect(onUpdateProperty).not.toHaveBeenCalled();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Entity source" }), { button: 0, ctrlKey: false });
    fireEvent.click(screen.getByRole("button", { name: "Individuals" }));
    expect(screen.getByText(/Select an entity in the tree/)).toBeDefined();
    fireEvent.click(await screen.findByText("Alice"));
    expect((await screen.findByLabelText("Source excerpts")).textContent).toContain(":alice a owl:NamedIndividual");
    expect(screen.getByLabelText("Source excerpts").textContent).not.toContain(":first");
  });

  it("supports keyboard tabs and opens the exact entity in full source", async () => {
    const user = userEvent.setup();
    const p = props({ selectedIri: layoutNs + "first" }); mount(p);
    screen.getByRole("tab", { name: "Detail" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Entity source" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Open full source" }));
    expect(p.setPendingScrollIri).toHaveBeenCalledWith(layoutNs + "first");
    expect(screen.getByTestId("source-value")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Tree" }));
    expect(screen.getByRole("tab", { name: "Entity source" }).getAttribute("aria-selected")).toBe("true");
  });

  it("shows the unsaved source draft in the entity preview after returning to Tree", async () => {
    const p = props({ selectedIri: layoutNs + "first", canEdit: true, sourceFilePath: "ontology.ttl" });
    const { rerender } = mount(p);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Entity source" }), { button: 0, ctrlKey: false });
    expect((await screen.findByLabelText("Source excerpts")).textContent).toContain('rdfs:label "First relation"');
    fireEvent.click(screen.getByRole("button", { name: "Open full source" }));

    const draft = {
      baseContent: p.sourceContent,
      baseRevision: "draft-base",
      content: p.sourceContent + '\n:first rdfs:comment "Unsaved source note" .',
    };
    rerender(<LayoutProviders><DeveloperEditorLayout {...p} sourceDraft={draft} /></LayoutProviders>);
    fireEvent.click(screen.getByRole("button", { name: "Tree" }));
    expect((await screen.findByLabelText("Source excerpts")).textContent).toContain('rdfs:comment "Unsaved source note"');

    rerender(<LayoutProviders><DeveloperEditorLayout {...p} sourceDraft={{ ...draft, content: "" }} /></LayoutProviders>);
    expect(await screen.findByText(/No direct statements/)).toBeDefined();
    expect(p.onSaveSource).not.toHaveBeenCalled();
  });

  it("loads once per scope, retries explicitly, and suppresses mismatched branch content", async () => {
    const p = props({ selectedIri: layoutNs + "first", sourceContent: "", isSourceReady: false, sourceFilePath: "ontology.ttl" });
    const { rerender } = mount(p);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Entity source" }), { button: 0, ctrlKey: false });
    expect(p.loadSourceContent).toHaveBeenCalledTimes(1);
    rerender(<LayoutProviders><DeveloperEditorLayout {...p} sourceError="Failed once" /></LayoutProviders>);
    expect(p.loadSourceContent).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(p.loadSourceContent).toHaveBeenCalledTimes(2);
    rerender(<LayoutProviders><DeveloperEditorLayout {...p} isSourceReady /></LayoutProviders>);
    expect(await screen.findByText(/No direct statements/)).toBeDefined();
    expect(p.loadSourceContent).toHaveBeenCalledTimes(2);
    rerender(<LayoutProviders><DeveloperEditorLayout {...p} isSourceReady sourceContent={layoutProps().sourceContent!} activeBranch="other" sourceScope={{ projectId: p.projectId, branch: "work", filePath: "ontology.ttl" }} /></LayoutProviders>);
    expect(screen.queryByLabelText("Source excerpts")).toBeNull();
    expect(p.loadSourceContent).toHaveBeenCalledTimes(3);
  });

  it("requests source again after revisiting a branch while Detail hid the preview", () => {
    const p = props({ selectedIri: layoutNs + "first", sourceContent: "", isSourceReady: false, activeBranch: "a" });
    const { rerender } = mount(p);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Entity source" }), { button: 0, ctrlKey: false });
    expect(p.loadSourceContent).toHaveBeenCalledTimes(1);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Detail" }), { button: 0, ctrlKey: false });
    rerender(<LayoutProviders><DeveloperEditorLayout {...p} activeBranch="b" isSourceReady /></LayoutProviders>);
    rerender(<LayoutProviders><DeveloperEditorLayout {...p} isPreloading /></LayoutProviders>);
    // A failed background preload is silent and leaves the source unready.
    rerender(<LayoutProviders><DeveloperEditorLayout {...p} /></LayoutProviders>);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Entity source" }), { button: 0, ctrlKey: false });
    expect(p.loadSourceContent).toHaveBeenCalledTimes(2);
    expect(p.loadSourceContent).toHaveBeenLastCalledWith(false);
    rerender(<LayoutProviders><DeveloperEditorLayout {...p} sourceError="Load failed" /></LayoutProviders>);
    expect(screen.getByRole("button", { name: "Try again" })).toBeDefined();
  });

});
