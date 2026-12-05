"use client";

import { memo, useCallback } from "react";
import { useDraggable, useDroppable } from "@dnd-kit/core";
import { Check, ChevronRight, ChevronDown, Circle, CircleDashed, CircleX, Minus, MoreHorizontal, Pencil, Plus, Sparkles, X } from "lucide-react";
import { Tooltip } from "@/components/ui/tooltip";
import { ORIGIN_LABELS } from "@/components/changes/OriginBadge";
import { useChangedEntity, useReviewRow } from "./ChangedEntitiesContext";
import { ReviewAiMark, ReviewCount, ReviewNeedsParentMark, ReviewStatusMark, reviewMoveText, reviewRowLabel } from "./reviewMarkers";
import { cn } from "@/lib/utils";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "@/components/ui/context-menu";
import { TreeNodeContextMenu, type OnClassSuggest } from "@/components/editor/TreeNodeContextMenu";
import type { EntityTreeNode as EntityTreeNodeType } from "@/lib/ontology/types";
import type { DragState } from "@/lib/hooks/useTreeDragDrop";

const CHANGE_MARKERS = {
  added: { label: "Added", Icon: Plus, color: "text-green-600 dark:text-green-400" },
  modified: { label: "Modified", Icon: Pencil, color: "text-blue-600 dark:text-blue-400" },
  removed: { label: "Removed", Icon: Minus, color: "text-red-600 dark:text-red-400" },
  transient: { label: "Added, then removed", Icon: CircleX, color: "text-amber-700 dark:text-amber-400" },
};
const UNKNOWN_CHANGE_MARKER = {
  label: "Changed",
  Icon: CircleDashed,
  color: "text-slate-600 dark:text-slate-400",
};

interface EntityTreeNodeProps {
  node: EntityTreeNodeType;
  depth: number;
  selectedIri?: string | null;
  /** The selected row, when one entity can show in several places; wins over `selectedIri`. */
  selectedRowId?: string;
  /** The row the keyboard is on, by row id. */
  focusedIri?: string | null;
  searchQuery?: string;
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
  /** Drag state for drag-and-drop reparenting. Undefined = drag disabled. */
  dragState?: DragState;
  /** Called when drag hovers over this node (for auto-expand) */
  onDragEnterNode?: (iri: string) => void;
  /** Called when drag leaves this node */
  onDragLeaveNode?: () => void;
}

function highlightMatch(text: string, query: string | undefined): React.ReactNode {
  if (!query || !query.trim()) return text;
  const idx = text.toLowerCase().indexOf(query.toLowerCase());
  if (idx === -1) return text;
  return (
    <>
      {text.slice(0, idx)}
      <mark>{text.slice(idx, idx + query.length)}</mark>
      {text.slice(idx + query.length)}
    </>
  );
}

export function treeItemId(iri: string) {
  return `tree-item-${encodeURIComponent(iri)}`;
}

export const EntityTreeNodeRow = memo(function EntityTreeNodeRow({
  node,
  depth,
  selectedIri,
  selectedRowId,
  focusedIri,
  searchQuery,
  onSelect,
  onExpand,
  onCollapse,
  onAddChild,
  onCopyIri,
  onDelete,
  onViewInSource,
  onSuggest,
  suggestLockedReason,
  addChildLocked = false,
  addChildLockedReason,
  draftIris,
  suggestedIris,
  dragState,
  onDragEnterNode,
  onDragLeaveNode,
}: EntityTreeNodeProps) {
  const rowId = node.rowId ?? node.iri;
  const { info: review, actions: reviewActions } = useReviewRow(node);
  const change = useChangedEntity(node.iri);
  const netChange = change?.net_change;
  const knownMarker = change && netChange && Object.hasOwn(CHANGE_MARKERS, netChange)
    && change.origins.every((origin) => Object.hasOwn(ORIGIN_LABELS, origin))
    ? CHANGE_MARKERS[netChange] : undefined;
  const marker = change ? knownMarker ?? UNKNOWN_CHANGE_MARKER : undefined;
  const aiEdited = !!knownMarker && change?.origins.includes("ai_edited");
  const aiOrigin = aiEdited || (!!knownMarker && change?.origins.includes("ai"));
  const aiDetail = !aiOrigin ? null : netChange === "added"
    ? `added from an AI suggestion${aiEdited ? " and edited before accepting" : ""}`
    : "created from an AI suggestion";
  const changeDetail = aiDetail && netChange === "added" ? aiDetail : knownMarker?.label.toLowerCase();
  const changeLabel = ["changed in the last 7 days", changeDetail, netChange !== "added" && aiDetail]
    .filter(Boolean).join(", ");
  const isSelected = selectedRowId !== undefined ? selectedRowId === rowId : selectedIri === node.iri;
  const isFocused = focusedIri === rowId;
  const hasChildren = node.hasChildren || node.children.length > 0;
  const moveText = review ? reviewMoveText(review) : "";
  const settled = !!review && review.undecided === 0;
  // A row speaks for its branch when it has rows beneath it, or changes beneath it that are not loaded.
  const isBranch = hasChildren || (!!review && review.matching > review.selfMatching);
  const noun = node.entityType === "property" ? "property" : "class";
  const openRowMenu = useCallback((event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    const { left, bottom } = event.currentTarget.getBoundingClientRect();
    event.currentTarget.closest('[role="treeitem"]')
      ?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: left, clientY: bottom }));
  }, []);
  const isRoot = depth === 0;

  // Drag-and-drop hooks (only when dragState is provided)
  const isDndEnabled = !!dragState;
  const { attributes: dragAttributes, listeners: dragListeners, setNodeRef: setDragRef } = useDraggable({
    id: node.iri,
    disabled: !isDndEnabled,
  });
  const { setNodeRef: setDropRef, isOver } = useDroppable({
    id: node.iri,
    disabled: !isDndEnabled,
  });

  // Combine refs for the row element
  const setRowRef = useCallback(
    (el: HTMLDivElement | null) => {
      if (isDndEnabled) {
        setDragRef(el);
        setDropRef(el);
      }
    },
    [isDndEnabled, setDragRef, setDropRef],
  );

  // Drag state for this specific node
  const isBeingDragged = dragState?.draggedIri === node.iri;
  const isDropTarget = dragState?.dropTargetIri === node.iri;
  const isValidDrop = isDropTarget && dragState?.isValidDropTarget;
  const isInvalidDrop = isDropTarget && !dragState?.isValidDropTarget;

  const handleToggle = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      if (node.isExpanded) {
        onCollapse(rowId);
      } else {
        onExpand(rowId);
      }
    },
    [rowId, node.isExpanded, onExpand, onCollapse],
  );

  const handleDoubleClick = useCallback(() => {
    if (hasChildren) {
      if (node.isExpanded) {
        onCollapse(rowId);
      } else {
        onExpand(rowId);
      }
    }
  }, [hasChildren, rowId, node.isExpanded, onExpand, onCollapse]);

  const handleAddChild = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      if (addChildLocked) return;
      onAddChild?.(node.iri);
    },
    [node.iri, onAddChild, addChildLocked],
  );

  // Group headers: uppercase label + count, click only toggles expand
  if (node.isGroupHeader) {
    return (
      <div>
        <button
          onClick={handleToggle}
          className="flex w-full items-center gap-1.5 px-3 py-2 text-left text-xs font-semibold uppercase tracking-wider text-slate-500 hover:bg-slate-50 dark:text-slate-400 dark:hover:bg-slate-700/50"
          role="treeitem"
          id={treeItemId(node.iri)}
          aria-selected={false}
          aria-expanded={node.isExpanded}
          data-iri={node.iri}
        >
          {node.isExpanded ? (
            <ChevronDown className="h-3 w-3" />
          ) : (
            <ChevronRight className="h-3 w-3" />
          )}
          {node.label}
          <span className="ml-auto font-normal text-slate-400">
            {node.children.length}
          </span>
        </button>
        {node.isExpanded && node.children.length > 0 && (
          <div>
            {node.children.map((child, index) => (
              <EntityTreeNodeRow
                key={`${child.iri}-${index}`}
                node={child}
                depth={depth + 1}
                selectedIri={selectedIri}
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
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  const hasContextMenu = onCopyIri || onDelete || onViewInSource || onAddChild || onSuggest;
  // A branch decision needs something undecided, a live row, and a reviewer who may decide.
  const reviewMenu = !!review && !!reviewActions?.canDecide && !review.ghost;

  const rowContent = (
    <div
      ref={isDndEnabled ? setRowRef : undefined}
      id={treeItemId(rowId)}
      className={cn(
        "tree-item group",
        review?.ghost && "bg-[repeating-linear-gradient(135deg,var(--color-slate-200)_0_1px,transparent_1px_6px)] dark:bg-[repeating-linear-gradient(135deg,var(--color-slate-700)_0_1px,transparent_1px_6px)]",
        isSelected && "selected",
        isRoot && "tree-item-root",
        isFocused && "tree-item-focused",
        node.isSearchMatch && "tree-search-match",
        node.deprecated && "opacity-60",
        isBeingDragged && "tree-item-dragging",
        isValidDrop && "tree-item-drop-valid",
        isInvalidDrop && "tree-item-drop-invalid",
      )}
      style={{ paddingLeft: `${depth * 20 + 8}px` }}
      onClick={() => (node.rowId === undefined ? onSelect(node.iri) : onSelect(node.iri, node.rowId))}
      onDoubleClick={handleDoubleClick}
      onPointerEnter={isOver && isDndEnabled ? () => onDragEnterNode?.(node.iri) : undefined}
      onPointerLeave={isDndEnabled && dragState?.isDragActive ? onDragLeaveNode : undefined}
      aria-label={review ? reviewRowLabel(node.label, review, isBranch, noun) : marker ? `${node.label}, ${changeLabel}` : undefined}
      data-review-ghost={review?.ghost || undefined}
      aria-selected={isSelected}
      aria-expanded={hasChildren ? node.isExpanded : undefined}
      data-iri={node.iri}
      {...(isDndEnabled ? { ...dragAttributes, ...dragListeners, role: "treeitem" } : { role: "treeitem" })}
    >
      {/* Expand/collapse chevron or leaf dot — same 16px box for alignment */}
      {hasChildren ? (
        <span
          role="presentation"
          onClick={handleToggle}
          data-testid="toggle-chevron"
          className="w-4 h-4 flex items-center justify-center flex-shrink-0 cursor-pointer"
        >
          {node.isLoading ? (
            <Circle className="w-3 h-3 animate-pulse" />
          ) : node.isExpanded ? (
            <ChevronDown className="w-4 h-4" />
          ) : (
            <ChevronRight className="w-4 h-4" />
          )}
        </span>
      ) : (
        <span className="w-4 h-4 flex items-center justify-center flex-shrink-0">
          <span className="tree-leaf-dot" />
        </span>
      )}

      {review && <ReviewStatusMark info={review} />}

      {/* Label; a moved class says where it came from, or went, on a second line */}
      <span className="flex min-w-0 flex-1 flex-col">
        <span
          className={cn(
            "truncate text-sm",
            node.deprecated && "line-through",
            review?.ghost && "italic text-slate-500 line-through decoration-slate-500 dark:text-slate-400",
            review && !review.ghost && settled && "text-slate-500 dark:text-slate-400",
            review && review.status === "unchanged" && !isRoot && "font-normal",
          )}
        >
          {node.isSearchMatch && searchQuery
            ? highlightMatch(node.label, searchQuery)
            : node.label}
        </span>
        {moveText && (
          <span className="truncate text-xs font-normal leading-tight text-slate-600 dark:text-slate-400" title={moveText}>{moveText}</span>
        )}
      </span>

      {review?.ai && <ReviewAiMark />}
      {!!review?.needsParent && <ReviewNeedsParentMark info={review} />}

      {reviewMenu && (
        <button
          type="button"
          onClick={openRowMenu}
          aria-label={`Decide changes ${isBranch ? "in" : "on"} ${node.label}`}
          aria-haspopup="menu"
          data-row-menu
          tabIndex={-1}
          className="flex h-5 w-5 shrink-0 items-center justify-center overflow-hidden rounded-sm text-slate-600 hover:bg-slate-200 max-md:h-8 max-md:w-8 md:w-0 md:focus-visible:w-5 md:group-hover:w-5 md:group-[.selected]:w-5 md:group-[.tree-item-focused]:w-5 dark:text-slate-300 dark:hover:bg-slate-700"
        >
          <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
        </button>
      )}

      {review && <ReviewCount info={review} hasChildren={isBranch} noun={noun} />}

      {marker && !review && (
        <Tooltip content={changeLabel}>
          <span className="inline-flex shrink-0 items-center gap-0.5">
            <marker.Icon role="img" aria-hidden={false} aria-label={marker.label} className={cn("h-3.5 w-3.5", marker.color)} />
            {aiDetail && (
              <Sparkles role="img" aria-hidden={false} aria-label={aiDetail} className="h-3.5 w-3.5 text-purple-700 dark:text-purple-300" />
            )}
          </span>
        </Tooltip>
      )}

      {/* Draft indicator */}
      {draftIris?.has(node.iri) && (
        <span
          className="h-2 w-2 shrink-0 rounded-full bg-amber-400"
          aria-label="Unsaved draft"
          role="img"
        />
      )}

      {/* Suggested entity sparkle badge (D-07) */}
      {suggestedIris?.has(node.iri) && (
        <Sparkles
          className="h-3 w-3 shrink-0 text-amber-500"
          aria-label="LLM-suggested entity"
          role="img"
        />
      )}

      {/* Add child button — visible on hover */}
      {onAddChild && (
        <button
          onClick={handleAddChild}
          disabled={addChildLocked}
          className={cn(
            "opacity-0 group-hover:opacity-100 p-1 rounded-sm",
            addChildLocked
              ? "cursor-not-allowed disabled:opacity-0 group-hover:opacity-40"
              : "hover:bg-slate-200 dark:hover:bg-slate-700",
          )}
          aria-label="Add subclass"
          title={addChildLocked ? addChildLockedReason : undefined}
          tabIndex={-1}
        >
          <Plus className="w-3 h-3" />
        </button>
      )}
    </div>
  );

  const reviewScope = isBranch ? "in this branch" : `on this ${noun}`;
  const reviewCount = review?.undecided.toLocaleString("en-US");

  return (
    <div>
      {reviewMenu ? (
        <ContextMenu>
          <ContextMenuTrigger asChild>{rowContent}</ContextMenuTrigger>
          <ContextMenuContent aria-label={`Decide changes ${isBranch ? "in" : "on"} ${node.label}`}>
            <ContextMenuItem disabled={settled} onSelect={() => reviewActions!.bulk("accepted", node.iri)}>
              <Check aria-hidden="true" className="h-4 w-4" />
              {settled ? `Nothing undecided ${reviewScope}` : `Accept ${reviewCount} ${reviewScope}`}
            </ContextMenuItem>
            {!settled && (
              <ContextMenuItem onSelect={() => reviewActions!.bulk("rejected", node.iri)}>
                <X aria-hidden="true" className="h-4 w-4" />
                Reject {reviewCount} {reviewScope}
              </ContextMenuItem>
            )}
          </ContextMenuContent>
        </ContextMenu>
      ) : hasContextMenu ? (
        <ContextMenu>
          <ContextMenuTrigger asChild>{rowContent}</ContextMenuTrigger>
          <TreeNodeContextMenu
            node={node}
            siblingLockedReason={isRoot ? "This class has no parent, so it has no siblings." : undefined}
            onAddChild={onAddChild}
            onCopyIri={onCopyIri}
            onDelete={onDelete}
            onViewInSource={onViewInSource}
            onSuggest={onSuggest}
            suggestLockedReason={suggestLockedReason}
            addChildLocked={addChildLocked}
            addChildLockedReason={addChildLockedReason}
          />
        </ContextMenu>
      ) : (
        rowContent
      )}

      {review?.loadFailed && (
        <p role="alert" className="flex items-center gap-2 py-1 pr-2 text-xs text-red-700 dark:text-red-400" style={{ paddingLeft: `${(depth + 1) * 20 + 8}px` }}>
          Could not load this branch.
          <button
            type="button"
            onClick={() => reviewActions?.retry(rowId)}
            className="rounded-sm font-medium underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600"
          >
            Retry
          </button>
        </p>
      )}

      {/* Children — rendered flat; indentation handled by each row's paddingLeft */}
      {node.isExpanded && node.children.length > 0 &&
        node.children.map((child) => (
          <EntityTreeNodeRow
            key={child.rowId ?? child.iri}
            node={child}
            depth={depth + 1}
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
});
