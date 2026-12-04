"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { EntityTreeNodeRow, treeItemId } from "./EntityTreeNode";
import type { EntityTreeNode } from "@/lib/ontology/types";
import type { OnClassSuggest } from "@/components/editor/TreeNodeContextMenu";
import type { DragState } from "@/lib/hooks/useTreeDragDrop";

interface EntityTreeProps {
  nodes: EntityTreeNode[];
  selectedIri?: string | null;
  /** The selected row, when one entity can show in several places; wins over `selectedIri`. */
  selectedRowId?: string;
  /** `rowId` names the row chosen when the entity shows more than once. */
  onSelect: (iri: string, rowId?: string) => void;
  onExpand: (iri: string) => void;
  onCollapse: (iri: string) => void;
  onAddChild?: (parentIri: string) => void;
  onCopyIri?: (iri: string) => void;
  onDelete?: (iri: string, label: string) => void;
  onViewInSource?: (iri: string) => void;
  onSuggest?: OnClassSuggest;
  suggestLockedReason?: string;
  /** Trust ladder (R8): minting is above this contributor's rung. */
  addChildLocked?: boolean;
  /** Plain-language reason shown on the disabled affordance (AE2). */
  addChildLockedReason?: string;
  draftIris?: Set<string>;
  /** IRIs of accepted LLM suggestions — shown with sparkle badge indicator */
  suggestedIris?: Set<string>;
  searchQuery?: string;
  enableKeyboardNav?: boolean;
  /** Rows carry their own menus (review); the menu key opens the active row's. */
  rowMenus?: boolean;
  /** Names the tree for assistive technology. */
  label?: string;
  /** Drag state for drag-and-drop reparenting. Undefined = drag disabled. */
  dragState?: DragState;
  /** Called when drag hovers over a node (for auto-expand) */
  onDragEnterNode?: (iri: string) => void;
  /** Called when drag leaves a node */
  onDragLeaveNode?: () => void;
}

/**
 * Flatten visible nodes (expanded only) into an ordered list of IRIs for keyboard navigation.
 */
const idOf = (node: EntityTreeNode) => node.rowId ?? node.iri;

function flattenVisible(nodes: EntityTreeNode[]): string[] {
  const result: string[] = [];
  for (const node of nodes) {
    result.push(idOf(node));
    if (node.isExpanded && node.children.length > 0) {
      result.push(...flattenVisible(node.children));
    }
  }
  return result;
}

/**
 * Find a node by IRI in the tree.
 */
function findNode(
  nodes: EntityTreeNode[],
  iri: string,
): EntityTreeNode | null {
  for (const node of nodes) {
    if (idOf(node) === iri) return node;
    if (node.children.length > 0) {
      const found = findNode(node.children, iri);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Find the parent IRI of a given node.
 */
function findParentIri(
  nodes: EntityTreeNode[],
  targetIri: string,
  parentIri: string | null = null,
): string | null {
  for (const node of nodes) {
    if (idOf(node) === targetIri) return parentIri;
    if (node.children.length > 0) {
      const found = findParentIri(node.children, targetIri, idOf(node));
      if (found !== null) return found;
    }
  }
  return null;
}

export function EntityTree({
  nodes,
  selectedIri,
  selectedRowId,
  onSelect,
  onExpand,
  onCollapse,
  onAddChild,
  onCopyIri,
  onDelete,
  onViewInSource,
  onSuggest,
  suggestLockedReason,
  addChildLocked,
  addChildLockedReason,
  draftIris,
  suggestedIris,
  searchQuery,
  enableKeyboardNav = false,
  rowMenus = false,
  label = "Ontology class hierarchy",
  dragState,
  onDragEnterNode,
  onDragLeaveNode,
}: EntityTreeProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [focusedIri, setFocusedIri] = useState<string | null>(null);

  const visibleIris = useMemo(() => flattenVisible(nodes), [nodes]);

  const scrollToIri = useCallback((iri: string) => {
    if (!containerRef.current) return;
    const el = document.getElementById(treeItemId(iri));
    if (el && containerRef.current.contains(el)) el.scrollIntoView({ block: "nearest" });
  }, []);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (!enableKeyboardNav || (e.target as HTMLElement).closest('[role="menu"]')) return;

      const currentIri = focusedIri || selectedRowId || selectedIri;
      const currentIdx = currentIri ? visibleIris.indexOf(currentIri) : -1;

      if ((onSuggest || rowMenus) && (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))) {
        const iri = currentIri ?? visibleIris[0];
        const row = iri ? document.getElementById(treeItemId(iri)) : null;
        if (row && e.currentTarget.contains(row)) {
          e.preventDefault();
          const { left, bottom } = row.getBoundingClientRect();
          row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: left, clientY: bottom }));
        }
        return;
      }

      switch (e.key) {
        case "ArrowDown": {
          e.preventDefault();
          const nextIdx = Math.min(currentIdx + 1, visibleIris.length - 1);
          if (nextIdx >= 0) {
            setFocusedIri(visibleIris[nextIdx]);
            scrollToIri(visibleIris[nextIdx]);
          }
          break;
        }
        case "ArrowUp": {
          e.preventDefault();
          const prevIdx = Math.max(currentIdx - 1, 0);
          if (prevIdx >= 0 && visibleIris.length > 0) {
            setFocusedIri(visibleIris[prevIdx]);
            scrollToIri(visibleIris[prevIdx]);
          }
          break;
        }
        case "ArrowRight": {
          e.preventDefault();
          if (currentIri) {
            const node = findNode(nodes, currentIri);
            if (node && (node.hasChildren || node.children.length > 0)) {
              if (!node.isExpanded) {
                onExpand(currentIri);
              } else if (node.children.length > 0) {
                setFocusedIri(idOf(node.children[0]));
                scrollToIri(idOf(node.children[0]));
              }
            }
          }
          break;
        }
        case "ArrowLeft": {
          e.preventDefault();
          if (currentIri) {
            const node = findNode(nodes, currentIri);
            if (node && node.isExpanded) {
              onCollapse(currentIri);
            } else {
              const parentIri = findParentIri(nodes, currentIri);
              if (parentIri) {
                setFocusedIri(parentIri);
                scrollToIri(parentIri);
              }
            }
          }
          break;
        }
        case "Enter":
        case " ": {
          e.preventDefault();
          const iriToSelect = focusedIri || currentIri;
          const chosen = iriToSelect ? findNode(nodes, iriToSelect) : null;
          if (chosen) {
            if (chosen.rowId === undefined) onSelect(chosen.iri);
            else onSelect(chosen.iri, chosen.rowId);
            setFocusedIri(null);
          }
          break;
        }
      }
    },
    [enableKeyboardNav, focusedIri, selectedIri, selectedRowId, visibleIris, nodes, onSuggest, rowMenus, onExpand, onCollapse, onSelect, scrollToIri],
  );

  const activeIri = focusedIri || (onSuggest || rowMenus ? selectedRowId ?? selectedIri : null);
  const activeDescendantId = activeIri && visibleIris.includes(activeIri) ? treeItemId(activeIri) : undefined;

  return (
    <div
      ref={containerRef}
      role="tree"
      aria-label={label}
      aria-activedescendant={enableKeyboardNav ? activeDescendantId : undefined}
      tabIndex={enableKeyboardNav ? 0 : undefined}
      onKeyDown={enableKeyboardNav ? handleKeyDown : undefined}
      onBlur={() => setFocusedIri(null)}
      className={onSuggest || rowMenus ? "py-2 focus-visible:outline-2 focus-visible:outline-primary-600 dark:focus-visible:outline-primary-400" : "py-2 outline-hidden"}
    >
      {nodes.map((node, index) => (
        <EntityTreeNodeRow
          key={`${idOf(node)}-${index}`}
          node={node}
          depth={0}
          selectedIri={selectedIri}
          selectedRowId={selectedRowId}
          focusedIri={focusedIri}
          searchQuery={searchQuery}
          onSelect={onSelect}
          onExpand={onExpand}
          onCollapse={onCollapse}
          onAddChild={onAddChild}
          onCopyIri={onCopyIri}
          onDelete={onDelete}
          onViewInSource={onViewInSource}
          onSuggest={onSuggest}
          suggestLockedReason={suggestLockedReason}
          addChildLocked={addChildLocked}
          addChildLockedReason={addChildLockedReason}
          draftIris={draftIris}
          suggestedIris={suggestedIris}
          dragState={dragState}
          onDragEnterNode={onDragEnterNode}
          onDragLeaveNode={onDragLeaveNode}
        />
      ))}
    </div>
  );
}
