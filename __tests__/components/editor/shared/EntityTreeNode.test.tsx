import { describe, expect, it, vi, beforeEach } from "vitest";
import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

// Mock dnd-kit with configurable isOver
let mockIsOver = false;
vi.mock("@dnd-kit/core", () => ({
  useDraggable: () => ({ attributes: {}, listeners: {}, setNodeRef: vi.fn() }),
  useDroppable: () => ({ setNodeRef: vi.fn(), isOver: mockIsOver }),
}));

// Mock TreeNodeContextMenu to keep test simple
vi.mock("@/components/editor/TreeNodeContextMenu", () => ({
  TreeNodeContextMenu: () => <div data-testid="context-menu" />,
}));

// Mock context-menu to render children directly
vi.mock("@/components/ui/context-menu", () => ({
  ContextMenu: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  ContextMenuTrigger: ({ children }: { children: React.ReactNode; asChild?: boolean }) => <>{children}</>,
  ContextMenuContent: ({ children, ...props }: { children: React.ReactNode; "aria-label"?: string }) => <div role="menu" aria-label={props["aria-label"]}>{children}</div>,
  ContextMenuItem: ({ children, onSelect, disabled }: { children: React.ReactNode; onSelect?: () => void; disabled?: boolean }) => (
    <button type="button" role="menuitem" disabled={disabled} onClick={onSelect}>{children}</button>
  ),
}));

import { EntityTreeNodeRow } from "@/components/editor/shared/EntityTreeNode";
import { ReviewRowsProvider, type ReviewRowActions } from "@/components/editor/shared/ChangedEntitiesContext";
import type { EntityTreeNode, ReviewRowInfo } from "@/lib/ontology/types";

function makeNode(overrides: Partial<EntityTreeNode> = {}): EntityTreeNode {
  return {
    iri: "http://example.org/Class1",
    label: "Class1",
    children: [],
    isExpanded: false,
    isLoading: false,
    hasChildren: false,
    ...overrides,
  };
}

describe("EntityTreeNodeRow", () => {
  const baseProps = {
    depth: 0,
    onSelect: vi.fn(),
    onExpand: vi.fn(),
    onCollapse: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders the node label", () => {
    render(<EntityTreeNodeRow {...baseProps} node={makeNode({ label: "Person" })} />);
    expect(screen.getByText("Person")).toBeDefined();
  });

  it("renders with treeitem role", () => {
    render(<EntityTreeNodeRow {...baseProps} node={makeNode()} />);
    expect(screen.getByRole("treeitem")).toBeDefined();
  });

  it("sets aria-selected when node is selected", () => {
    render(
      <EntityTreeNodeRow
        {...baseProps}
        node={makeNode({ iri: "http://ex.org/A" })}
        selectedIri="http://ex.org/A"
      />,
    );
    expect(screen.getByRole("treeitem").getAttribute("aria-selected")).toBe("true");
  });

  it("sets aria-selected to false when not selected", () => {
    render(
      <EntityTreeNodeRow
        {...baseProps}
        node={makeNode({ iri: "http://ex.org/A" })}
        selectedIri="http://ex.org/B"
      />,
    );
    expect(screen.getByRole("treeitem").getAttribute("aria-selected")).toBe("false");
  });

  it("calls onSelect when clicked", async () => {
    const onSelect = vi.fn();
    render(
      <EntityTreeNodeRow
        {...baseProps}
        node={makeNode({ iri: "http://ex.org/A", label: "Alpha" })}
        onSelect={onSelect}
      />,
    );
    await userEvent.click(screen.getByText("Alpha"));
    expect(onSelect).toHaveBeenCalledWith("http://ex.org/A");
  });

  it("shows chevron for nodes with children", () => {
    render(
      <EntityTreeNodeRow
        {...baseProps}
        node={makeNode({ hasChildren: true })}
      />,
    );
    const btn = screen.getByTestId("toggle-chevron");
    expect(btn).toBeDefined();
  });

  it("shows leaf dot for nodes without children", () => {
    const { container } = render(
      <EntityTreeNodeRow
        {...baseProps}
        node={makeNode({ hasChildren: false })}
      />,
    );
    expect(container.querySelector(".tree-leaf-dot")).toBeDefined();
  });

  it("calls onExpand when toggle button clicked on collapsed node", async () => {
    const onExpand = vi.fn();
    render(
      <EntityTreeNodeRow
        {...baseProps}
        node={makeNode({ hasChildren: true, isExpanded: false })}
        onExpand={onExpand}
      />,
    );
    const toggleBtn = screen.getByTestId("toggle-chevron");
    await userEvent.click(toggleBtn);
    expect(onExpand).toHaveBeenCalledWith("http://example.org/Class1");
  });

  it("calls onCollapse when toggle button clicked on expanded node", async () => {
    const onCollapse = vi.fn();
    render(
      <EntityTreeNodeRow
        {...baseProps}
        node={makeNode({ hasChildren: true, isExpanded: true })}
        onCollapse={onCollapse}
      />,
    );
    const toggleBtn = screen.getByTestId("toggle-chevron");
    await userEvent.click(toggleBtn);
    expect(onCollapse).toHaveBeenCalledWith("http://example.org/Class1");
  });

  it("shows draft indicator when IRI is in draftIris set", () => {
    render(
      <EntityTreeNodeRow
        {...baseProps}
        node={makeNode({ iri: "http://ex.org/A" })}
        draftIris={new Set(["http://ex.org/A"])}
      />,
    );
    expect(screen.getByLabelText("Unsaved draft")).toBeDefined();
  });

  it("does not show draft indicator when IRI is not in draftIris", () => {
    render(
      <EntityTreeNodeRow
        {...baseProps}
        node={makeNode({ iri: "http://ex.org/A" })}
        draftIris={new Set(["http://ex.org/B"])}
      />,
    );
    expect(screen.queryByLabelText("Unsaved draft")).toBeNull();
  });

  it("shows Add subclass button when onAddChild is provided", () => {
    render(
      <EntityTreeNodeRow
        {...baseProps}
        node={makeNode()}
        onAddChild={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("Add subclass")).toBeDefined();
  });

  it("applies line-through for deprecated nodes", () => {
    render(
      <EntityTreeNodeRow
        {...baseProps}
        node={makeNode({ deprecated: true, label: "OldClass" })}
      />,
    );
    const label = screen.getByText("OldClass");
    expect(label.className).toContain("line-through");
  });

  it("highlights search matches", () => {
    render(
      <EntityTreeNodeRow
        {...baseProps}
        node={makeNode({ label: "PersonEntity", isSearchMatch: true })}
        searchQuery="Person"
      />,
    );
    const mark = screen.getByText("Person");
    expect(mark.tagName).toBe("MARK");
  });

  it("renders group header differently", () => {
    render(
      <EntityTreeNodeRow
        {...baseProps}
        node={makeNode({
          isGroupHeader: true,
          label: "Object Properties",
          isExpanded: true,
          children: [makeNode({ iri: "http://ex.org/prop", label: "hasPart" })],
        })}
      />,
    );
    expect(screen.getByText("Object Properties")).toBeDefined();
    expect(screen.getByText("hasPart")).toBeDefined();
  });

  it("renders child count for group headers", () => {
    render(
      <EntityTreeNodeRow
        {...baseProps}
        node={makeNode({
          isGroupHeader: true,
          label: "Properties",
          isExpanded: false,
          children: [
            makeNode({ iri: "http://ex.org/a", label: "a" }),
            makeNode({ iri: "http://ex.org/b", label: "b" }),
          ],
        })}
      />,
    );
    expect(screen.getByText("2")).toBeDefined();
  });

  it("calls onExpand on double-click when collapsed with children", async () => {
    const onExpand = vi.fn();
    render(
      <EntityTreeNodeRow
        {...baseProps}
        node={makeNode({
          iri: "http://ex.org/A",
          label: "Alpha",
          hasChildren: true,
          isExpanded: false,
        })}
        onExpand={onExpand}
      />,
    );
    const row = screen.getByRole("treeitem");
    await userEvent.dblClick(row);
    expect(onExpand).toHaveBeenCalledWith("http://ex.org/A");
  });

  it("calls onCollapse on double-click when expanded with children", async () => {
    const onCollapse = vi.fn();
    render(
      <EntityTreeNodeRow
        {...baseProps}
        node={makeNode({
          iri: "http://ex.org/A",
          label: "Alpha",
          hasChildren: true,
          isExpanded: true,
          children: [makeNode({ iri: "http://ex.org/B", label: "Beta" })],
        })}
        onCollapse={onCollapse}
      />,
    );
    const items = screen.getAllByRole("treeitem");
    // Double-click the parent (first treeitem)
    await userEvent.dblClick(items[0]);
    expect(onCollapse).toHaveBeenCalledWith("http://ex.org/A");
  });

  it("does not toggle on double-click for leaf nodes", async () => {
    const onExpand = vi.fn();
    const onCollapse = vi.fn();
    render(
      <EntityTreeNodeRow
        {...baseProps}
        node={makeNode({
          iri: "http://ex.org/A",
          label: "Alpha",
          hasChildren: false,
          isExpanded: false,
        })}
        onExpand={onExpand}
        onCollapse={onCollapse}
      />,
    );
    const row = screen.getByRole("treeitem");
    await userEvent.dblClick(row);
    expect(onExpand).not.toHaveBeenCalled();
    expect(onCollapse).not.toHaveBeenCalled();
  });

  it("calls onAddChild when add button is clicked", async () => {
    const onAddChild = vi.fn();
    render(
      <EntityTreeNodeRow
        {...baseProps}
        node={makeNode({ iri: "http://ex.org/A", label: "Alpha" })}
        onAddChild={onAddChild}
      />,
    );
    await userEvent.click(screen.getByLabelText("Add subclass"));
    expect(onAddChild).toHaveBeenCalledWith("http://ex.org/A");
  });

  it("keeps the quick-add callback inert while child minting is locked", async () => {
    const onAddChild = vi.fn();
    render(
      <EntityTreeNodeRow
        {...baseProps}
        node={makeNode({ iri: "http://ex.org/A", label: "Alpha" })}
        onAddChild={onAddChild}
        addChildLocked
        addChildLockedReason="Creating new entries requires trusted status."
      />,
    );

    const add = screen.getByLabelText("Add subclass") as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    expect(add.title).toBe("Creating new entries requires trusted status.");
    await userEvent.click(add);
    expect(onAddChild).not.toHaveBeenCalled();
  });

  it("shows loading indicator when node isLoading", () => {
    const { container } = render(
      <EntityTreeNodeRow
        {...baseProps}
        node={makeNode({ hasChildren: true, isLoading: true })}
      />,
    );
    // The loading circle should have animate-pulse
    const pulse = container.querySelector(".animate-pulse");
    expect(pulse).not.toBeNull();
  });

  it("applies focused class when focusedIri matches", () => {
    const { container } = render(
      <EntityTreeNodeRow
        {...baseProps}
        node={makeNode({ iri: "http://ex.org/A" })}
        focusedIri="http://ex.org/A"
      />,
    );
    const focused = container.querySelector(".tree-item-focused");
    expect(focused).not.toBeNull();
  });

  it("applies search match class when isSearchMatch is true", () => {
    const { container } = render(
      <EntityTreeNodeRow
        {...baseProps}
        node={makeNode({ iri: "http://ex.org/A", isSearchMatch: true })}
      />,
    );
    const matched = container.querySelector(".tree-search-match");
    expect(matched).not.toBeNull();
  });

  it("does not highlight when searchQuery is empty", () => {
    render(
      <EntityTreeNodeRow
        {...baseProps}
        node={makeNode({ label: "PersonEntity", isSearchMatch: true })}
        searchQuery=""
      />,
    );
    // Should render plain text, no <mark>
    expect(screen.getByText("PersonEntity").tagName).not.toBe("MARK");
  });

  it("does not highlight when query does not match label text", () => {
    render(
      <EntityTreeNodeRow
        {...baseProps}
        node={makeNode({ label: "PersonEntity", isSearchMatch: true })}
        searchQuery="zzz"
      />,
    );
    expect(screen.getByText("PersonEntity").tagName).not.toBe("MARK");
  });

  it("renders expanded children for non-group normal nodes", () => {
    render(
      <EntityTreeNodeRow
        {...baseProps}
        node={makeNode({
          iri: "http://ex.org/A",
          label: "Alpha",
          hasChildren: true,
          isExpanded: true,
          children: [
            makeNode({ iri: "http://ex.org/B", label: "Beta" }),
            makeNode({ iri: "http://ex.org/C", label: "Gamma" }),
          ],
        })}
      />,
    );
    expect(screen.getByText("Beta")).not.toBeNull();
    expect(screen.getByText("Gamma")).not.toBeNull();
  });

  it("does not render children when node is collapsed", () => {
    render(
      <EntityTreeNodeRow
        {...baseProps}
        node={makeNode({
          iri: "http://ex.org/A",
          label: "Alpha",
          hasChildren: true,
          isExpanded: false,
          children: [makeNode({ iri: "http://ex.org/B", label: "Beta" })],
        })}
      />,
    );
    expect(screen.queryByText("Beta")).toBeNull();
  });

  it("renders context menu when onCopyIri is provided", () => {
    render(
      <EntityTreeNodeRow
        {...baseProps}
        node={makeNode()}
        onCopyIri={vi.fn()}
      />,
    );
    // Context menu wrapper is rendered (via mock)
    expect(screen.getByTestId("context-menu")).not.toBeNull();
  });

  it("does not render context menu when no context actions are provided", () => {
    render(
      <EntityTreeNodeRow
        {...baseProps}
        node={makeNode()}
      />,
    );
    expect(screen.queryByTestId("context-menu")).toBeNull();
  });

  it("group header calls onCollapse when clicking expanded header", async () => {
    const onCollapse = vi.fn();
    render(
      <EntityTreeNodeRow
        {...baseProps}
        node={makeNode({
          isGroupHeader: true,
          label: "Classes",
          isExpanded: true,
          children: [makeNode({ iri: "http://ex.org/a", label: "a" })],
        })}
        onCollapse={onCollapse}
      />,
    );
    // The group header button
    await userEvent.click(screen.getByText("Classes"));
    expect(onCollapse).toHaveBeenCalled();
  });

  it("group header calls onExpand when clicking collapsed header", async () => {
    const onExpand = vi.fn();
    render(
      <EntityTreeNodeRow
        {...baseProps}
        node={makeNode({
          isGroupHeader: true,
          label: "Classes",
          isExpanded: false,
          children: [makeNode({ iri: "http://ex.org/a", label: "a" })],
        })}
        onExpand={onExpand}
      />,
    );
    await userEvent.click(screen.getByText("Classes"));
    expect(onExpand).toHaveBeenCalled();
  });

  it("sets up drag refs when dragState is provided", () => {
    const dragState = {
      draggedIri: null,
      draggedLabel: null,
      dropTargetIri: null,
      isValidDropTarget: false,
      isDragActive: false,
      dragMode: "move" as const,
    };
    const { container } = render(
      <EntityTreeNodeRow
        {...baseProps}
        node={makeNode({ iri: "http://ex.org/A", label: "Alpha" })}
        dragState={dragState}
      />,
    );
    // The treeitem should still render
    const item = container.querySelector(".tree-item");
    expect(item).not.toBeNull();
  });

  it("fires onDragEnterNode when isOver is true and dragState is set", () => {
    mockIsOver = true;
    const onDragEnterNode = vi.fn();
    const dragState = {
      draggedIri: "http://ex.org/Other",
      draggedLabel: "Other",
      dropTargetIri: null,
      isValidDropTarget: false,
      isDragActive: true,
      dragMode: "move" as const,
    };
    const { container } = render(
      <EntityTreeNodeRow
        {...baseProps}
        node={makeNode({ iri: "http://ex.org/A", label: "Alpha" })}
        dragState={dragState}
        onDragEnterNode={onDragEnterNode}
      />,
    );
    const item = container.querySelector(".tree-item");
    expect(item).not.toBeNull();
    // The pointerEnter handler should be set since isOver=true and isDndEnabled=true
    fireEvent.pointerEnter(item!);
    expect(onDragEnterNode).toHaveBeenCalledWith("http://ex.org/A");
    mockIsOver = false;
  });

  it("fires onDragLeaveNode when drag is active", () => {
    const onDragLeaveNode = vi.fn();
    const dragState = {
      draggedIri: "http://ex.org/Other",
      draggedLabel: "Other",
      dropTargetIri: "http://ex.org/A",
      isValidDropTarget: true,
      isDragActive: true,
      dragMode: "move" as const,
    };
    const { container } = render(
      <EntityTreeNodeRow
        {...baseProps}
        node={makeNode({ iri: "http://ex.org/A", label: "Alpha" })}
        dragState={dragState}
        onDragLeaveNode={onDragLeaveNode}
      />,
    );
    const item = container.querySelector(".tree-item");
    expect(item).not.toBeNull();
    fireEvent.pointerLeave(item!);
    expect(onDragLeaveNode).toHaveBeenCalled();
  });

  it("sets correct paddingLeft based on depth", () => {
    const { container } = render(
      <EntityTreeNodeRow
        {...baseProps}
        node={makeNode({ iri: "http://ex.org/A", label: "Alpha" })}
        depth={3}
      />,
    );
    const treeItem = container.querySelector(".tree-item");
    expect(treeItem).not.toBeNull();
    expect(treeItem!.getAttribute("style")).toContain("padding-left: 68px");
  });
});

describe("EntityTreeNodeRow in review", () => {
  const actions: ReviewRowActions = { canDecide: true, bulk: vi.fn(), retry: vi.fn() };
  const props = { depth: 1, onSelect: vi.fn(), onExpand: vi.fn(), onCollapse: vi.fn() };
  const info = (overrides: Partial<ReviewRowInfo> = {}): ReviewRowInfo => ({
    status: "changed", ghost: false, movedFrom: [], movedTo: [], matching: 4, undecided: 4, selfMatching: 4, selfUndecided: 4, ai: false, ...overrides,
  });
  const show = (node: EntityTreeNode, rowActions = actions, marks?: Map<string, ReviewRowInfo>) => render(
    <ReviewRowsProvider actions={rowActions} marks={marks}><EntityTreeNodeRow node={node} {...props} /></ReviewRowsProvider>,
  );

  beforeEach(() => vi.clearAllMocks());

  const statuses: Array<[ReviewRowInfo["status"], Partial<ReviewRowInfo>, string, string]> = [
    ["added", {}, "Added", "Lease, added, 4 changes undecided"],
    ["changed", { ai: true }, "Changed", "Lease, changed, AI proposal, 4 changes undecided"],
    ["moved", { movedFrom: ["Industrial Design"] }, "Moved here", "Lease, moved from Industrial Design, 4 changes undecided"],
    ["moved_from", { ghost: true, movedTo: ["Patent Law"] }, "Moved away", "Lease, no longer here, moved to Patent Law, 4 changes undecided"],
    ["removed", { ghost: true }, "Removed", "Lease, removed in this draft, 4 changes undecided"],
  ];
  it.each(statuses)("names a %s row by its mark and count, in words", (status, extra, mark, name) => {
    show(makeNode({ label: "Lease", review: info({ status, ...extra }) }));
    expect(screen.getByRole("treeitem").getAttribute("aria-label")).toBe(name);
    // The mark is a labelled shape of its own, never colour alone.
    const glyph = screen.getByRole("img", { name: mark });
    expect(glyph.getAttribute("data-review-status")).toBe(status);
    expect(glyph.querySelector("svg")).toBeTruthy();
    expect(screen.getByRole("img", { name: "4 changes undecided" }).textContent).toBe("4");
    expect(screen.queryAllByRole("img", { name: "AI proposal" })).toHaveLength("ai" in extra ? 1 : 0);
  });

  it("shows where a moved class came from, and strikes through a ghost", () => {
    const { unmount } = show(makeNode({ label: "Design Patent Law", review: info({ status: "moved", movedFrom: ["Industrial Design"] }) }));
    expect(screen.getByText("moved from Industrial Design")).toBeTruthy();
    expect(screen.getByText("Design Patent Law").className).not.toContain("line-through");
    unmount();

    show(makeNode({ label: "Design Patent Law", rowId: "old", review: info({ status: "moved_from", ghost: true, movedTo: ["Patent Law"] }) }));
    expect(screen.getByText("moved to Patent Law")).toBeTruthy();
    expect(screen.getByText("Design Patent Law").className).toContain("line-through");
    expect(screen.getByRole("treeitem").getAttribute("data-review-ghost")).toBe("true");
    // A ghost is decided in the detail pane, where its move reads as one change.
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("marks a class that needs a parent with a glyph, and keeps the class's own label in the row", () => {
    show(makeNode({ label: "Commercial sublease", review: info({ status: "added", needsParent: 1, selfNeedsParent: true }) }));
    const mark = screen.getByTestId("review-row-needs-parent");
    // Words live in the name and tooltip; written out, they pushed the label out of a narrow tree.
    expect(mark.getAttribute("aria-label")).toBe("Needs parent");
    expect(mark.getAttribute("title")).toBe("Needs parent");
    expect(mark.textContent).toBe("");
    expect(screen.getByText("Commercial sublease")).toBeTruthy();
    expect(screen.getByRole("treeitem").getAttribute("aria-label")).toContain("needs parent");
  });

  it("shows a decided row as decided, with no count", () => {
    show(makeNode({ label: "Party", hasChildren: true, review: info({ status: "unchanged", matching: 8, undecided: 0, selfMatching: 0, selfUndecided: 0 }) }));
    expect(screen.getByRole("treeitem").getAttribute("aria-label")).toBe("Party, all 8 changes decided in this branch");
    expect(screen.getByRole("img", { name: "All 8 changes decided in this branch" })).toBeTruthy();
    expect(screen.queryByTestId("review-row-count")).toBeNull();
    expect(screen.getByRole("menuitem", { name: "Nothing undecided in this branch" })).toHaveProperty("disabled", true);
  });

  it("tells an ancestor's count from a count on the row itself", () => {
    show(makeNode({ label: "Party", hasChildren: true, review: info({ status: "unchanged", matching: 8, undecided: 8, selfMatching: 0, selfUndecided: 0 }) }));
    const count = screen.getByRole("img", { name: "8 changes undecided in this branch" });
    expect(count.className).toContain("ring-1");
    expect(screen.queryByRole("img", { name: /Added|Changed|Moved|Removed/ })).toBeNull();
  });

  it("offers accept and reject for the whole branch, with its count", async () => {
    const node = makeNode({ label: "Forums and Venues", hasChildren: true, review: info({ status: "unchanged", matching: 640, undecided: 640, selfMatching: 0, selfUndecided: 0 }) });
    show(node);
    expect(screen.getByRole("button", { name: "Decide changes in Forums and Venues" })).toBeTruthy();
    await userEvent.click(screen.getByRole("menuitem", { name: "Accept 640 in this branch" }));
    expect(actions.bulk).toHaveBeenCalledWith("accepted", node.iri);
    await userEvent.click(screen.getByRole("menuitem", { name: "Reject 640 in this branch" }));
    expect(actions.bulk).toHaveBeenLastCalledWith("rejected", node.iri);
    expect(props.onSelect).not.toHaveBeenCalled();
  });

  it("gives a reader the marks without the branch actions", () => {
    show(makeNode({ label: "Lease", review: info() }), { ...actions, canDecide: false });
    expect(screen.getByRole("img", { name: "Changed" })).toBeTruthy();
    expect(screen.queryByRole("menu")).toBeNull();
    expect(screen.queryByRole("button", { name: /Decide changes/ })).toBeNull();
  });

  it("offers Retry on a row whose children failed to load", async () => {
    show(makeNode({ label: "Party", rowId: "root\u001fparty", hasChildren: true, isExpanded: true, review: info({ loadFailed: true }) }));
    expect(screen.getByRole("alert").textContent).toContain("Could not load this branch.");
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(actions.retry).toHaveBeenCalledWith("root\u001fparty");
  });

  it("reads its mark by entity in a tree that is not pruned, and passes its row id on select", async () => {
    const node = makeNode({ label: "Lease" });
    show(node, actions, new Map([[node.iri, info({ status: "added" })]]));
    expect(screen.getByRole("img", { name: "Added" })).toBeTruthy();
    await userEvent.click(screen.getByRole("treeitem"));
    expect(props.onSelect).toHaveBeenCalledWith(node.iri);

    cleanup();
    show(makeNode({ label: "Lease", rowId: "a\u001fb", review: info() }));
    await userEvent.click(screen.getByRole("treeitem"));
    expect(props.onSelect).toHaveBeenLastCalledWith(node.iri, "a\u001fb");
    expect(screen.getByRole("treeitem").id).toBe(`tree-item-${encodeURIComponent("a\u001fb")}`);
  });
});
