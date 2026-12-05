"use client";

import { memo } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { CornerDownRight, ExternalLink, Expand, Minus, PenLine, Plus, Unlink } from "lucide-react";
import { cn } from "@/lib/utils";
import { OUTSIDE_FILTERS, filterWords, isOutsideFilters } from "@/lib/graph/filterWords";
import type { LineageRole } from "@/lib/graph/lineage";
import type { GraphChange, GraphNodeReview, GraphNodeType } from "@/lib/graph/types";

export interface OntologyNodeData {
  [key: string]: unknown;
  label: string;
  nodeType: GraphNodeType;
  /** Where the node stands relative to the focus class. */
  role?: LineageRole;
  deprecated?: boolean;
  childCount?: number;
  isExpanded?: boolean;
  /** Review mode: what the draft does to this class. */
  review?: GraphNodeReview;
  onNavigate?: (iri: string) => void;
  onExpandNode?: (iri: string) => void;
}

type OntologyNodeProps = NodeProps & {
  data: OntologyNodeData;
};

const nodeStyles: Record<GraphNodeType, string> = {
  // The one saturated card on the canvas: white on primary-700 is 5.9:1.
  focus:
    "border border-primary-800 bg-primary-700 text-white shadow-lg shadow-primary-900/20 ring-4 ring-primary-200 dark:border-primary-300 dark:ring-primary-400/30",
  class:
    "border border-slate-300 bg-white shadow-xs dark:border-slate-600 dark:bg-slate-800",
  // A lineage ends here: the amber cap marks the top of the tree.
  root:
    "border border-slate-300 border-t-4 border-t-amber-500 bg-white shadow-xs dark:border-slate-600 dark:border-t-amber-400 dark:bg-slate-800",
  individual:
    "border border-pink-300 bg-pink-50 dark:bg-pink-950/40 dark:border-pink-500/60",
  property:
    "border border-blue-300 bg-blue-50 dark:bg-blue-950/40 dark:border-blue-500/60",
  external:
    "border border-slate-300 bg-slate-100 dark:bg-slate-900 dark:border-slate-600",
  unexplored:
    "border border-dashed border-slate-400 bg-white dark:bg-slate-800 dark:border-slate-500",
};

/**
 * Review mode: each kind of change has its own border pattern, glyph, and word,
 * so it reads without colour. The card keeps its place in the lineage.
 */
export const NODE_CHANGE_STYLES: Record<GraphChange, { word: string; icon: typeof Plus; card: string; focus: string; line: string }> = {
  added: {
    word: "Added", icon: Plus,
    card: "border-2 border-emerald-600 bg-emerald-50 dark:border-emerald-400 dark:bg-emerald-950/50",
    focus: "ring-emerald-400 dark:ring-emerald-400/70",
    line: "text-emerald-800 dark:text-emerald-300",
  },
  removed: {
    word: "Removed", icon: Minus,
    card: "border-2 border-dashed border-rose-600 bg-rose-50 shadow-none dark:border-rose-400 dark:bg-rose-950/40",
    focus: "border-2 border-dashed border-white ring-rose-400 dark:border-white dark:ring-rose-400/70",
    line: "text-rose-800 dark:text-rose-300",
  },
  changed: {
    word: "Changed", icon: PenLine,
    card: "border border-slate-300 border-l-[6px] border-l-amber-500 bg-white dark:border-slate-600 dark:border-l-amber-400 dark:bg-slate-800",
    focus: "ring-amber-400 dark:ring-amber-400/70",
    line: "text-amber-900 dark:text-amber-300",
  },
  moved: {
    word: "Moved", icon: CornerDownRight,
    card: "border-2 border-double border-amber-600 bg-amber-50 dark:border-amber-400 dark:bg-amber-950/40",
    focus: "ring-amber-400 dark:ring-amber-400/70",
    line: "text-amber-900 dark:text-amber-300",
  },
};

/**
 * Review filters are on and match none of a class's changes: the card keeps its
 * border pattern, glyph, and word, and gives up its hue. Slate-500 borders hold
 * 3:1 against the canvas in both themes; the words on the card say "outside filters".
 */
export const NODE_OUTSIDE_FILTER_STYLES: Record<GraphChange, { card: string; focus: string }> = {
  added: {
    card: "border-2 border-slate-500 bg-slate-100 shadow-none dark:border-slate-500 dark:bg-slate-800/60",
    focus: "ring-slate-300 dark:ring-slate-500/60",
  },
  removed: {
    card: "border-2 border-dashed border-slate-500 bg-slate-100 shadow-none dark:border-slate-500 dark:bg-slate-800/60",
    focus: "border-2 border-dashed border-white ring-slate-300 dark:border-white dark:ring-slate-500/60",
  },
  changed: {
    card: "border border-slate-300 border-l-[6px] border-l-slate-500 bg-slate-100 shadow-none dark:border-slate-600 dark:border-l-slate-500 dark:bg-slate-800/60",
    focus: "ring-slate-300 dark:ring-slate-500/60",
  },
  moved: {
    card: "border-2 border-double border-slate-500 bg-slate-100 shadow-none dark:border-slate-500 dark:bg-slate-800/60",
    focus: "ring-slate-300 dark:ring-slate-500/60",
  },
};

/** The count beside a card's change word; with review filters on it counts only the changes they match. */
export function reviewCountWords(review: GraphNodeReview): string {
  if (isOutsideFilters(review)) return OUTSIDE_FILTERS;
  const undecided = review.matching?.undecided ?? review.undecided;
  if (undecided > 0) return `${undecided} to decide`;
  return review.undecided === 0 ? "all decided" : "0 to decide";
}

/** "added, 5 changes undecided" — the words a marker stands for. */
export function reviewWords({ change, total, undecided, needsParent }: GraphNodeReview): string {
  if (needsParent) return `${reviewWords({ change, total, undecided })}, needs parent`;
  const left = undecided === 0
    ? (total === 1 ? "1 change decided" : `all ${total} changes decided`)
    : total === 1 ? "1 change undecided" : `${undecided} of ${total} changes undecided`;
  return `${change} in this draft, ${left}`;
}

const typeBadge: Partial<Record<GraphNodeType, { letter: string; className: string }>> = {
  individual: {
    letter: "I",
    className: "bg-pink-200 text-pink-800 dark:bg-pink-900/60 dark:text-pink-200",
  },
  property: {
    letter: "P",
    className: "bg-blue-200 text-blue-800 dark:bg-blue-900/60 dark:text-blue-200",
  },
};

export const OntologyNode = memo(function OntologyNode({
  data,
  id,
}: OntologyNodeProps) {
  const { label, nodeType, role, deprecated, childCount, isExpanded, review, onNavigate, onExpandNode } = data;
  const mark = review && NODE_CHANGE_STYLES[review.change];
  const MarkIcon = mark?.icon;
  const outside = isOutsideFilters(review);
  const dimmed = outside && review ? NODE_OUTSIDE_FILTER_STYLES[review.change] : undefined;
  const filtered = filterWords(review);

  const isFocus = nodeType === "focus";
  const isWebLink = nodeType === "external" && /^https?:\/\//i.test(id);
  const showChildCount = !review && childCount !== undefined && childCount > 0 && nodeType !== "external";

  const handleClick = () => {
    // External nodes are not ontology entities: open web IRIs in a new tab,
    // like the Turtle editor does for external vocabulary links.
    if (nodeType === "external") {
      if (isWebLink) window.open(id, "_blank", "noopener,noreferrer");
      return;
    }
    onNavigate?.(id);
  };

  const handleDoubleClick = () => {
    if (nodeType === "unexplored") {
      onExpandNode?.(id);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (nodeType === "unexplored") {
        onExpandNode?.(id);
      } else {
        handleClick();
      }
    }
  };

  return (
    <div
      role="button"
      tabIndex={0}
      data-role={role}
      aria-current={isFocus ? "true" : undefined}
      className={cn(
        // React Flow turns pointer events off for nodes that can be neither dragged nor
        // selected, and without "nopan" its zoom handler swallows a double-click.
        "nopan pointer-events-auto flex h-full w-full min-w-[120px] cursor-pointer flex-col justify-center rounded-md px-3.5 py-2 text-left transition-shadow hover:shadow-md",
        "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary-500 dark:focus-visible:outline-primary-300",
        nodeStyles[nodeType],
        role === "sibling" && nodeType === "class" && "bg-slate-50 dark:bg-slate-800/70",
        mark && (isFocus ? (dimmed ?? mark).focus : (dimmed ?? mark).card),
      )}
      data-change={review?.change}
      data-filtered={outside ? "out" : filtered ? "partly" : undefined}
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
      onKeyDown={handleKeyDown}
      // A plain card takes its name from its own text, label then child count, so the two cannot drift
      // apart (WCAG 2.5.3). Review marks, filter notes, and the expand and new-tab hints need words the card does not show.
      aria-label={review || nodeType === "unexplored" || isWebLink
        ? `${label}${showChildCount ? ` ${childCount} ${childCount === 1 ? "child" : "children"}` : ""}${review ? `, ${reviewWords(review)}` : ""}${filtered ? `, ${filtered}` : ""}${nodeType === "unexplored" ? " (click to expand)" : isWebLink ? " (opens in a new tab)" : ""}`
        : undefined}
      title={nodeType === "external" ? id : filtered ? `${label}: ${filtered}` : label}
    >
      <Handle type="target" position={Position.Bottom} className="h-px! w-px! border-0! opacity-0!" />

      <div className="flex items-center gap-1.5">
        {typeBadge[nodeType] && (
          <span
            className={cn(
              "flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold",
              typeBadge[nodeType]!.className,
            )}
          >
            {typeBadge[nodeType]!.letter}
          </span>
        )}
        <span
          className={cn(
            "min-w-0 flex-1 leading-[1.2]",
            isFocus
              ? "text-[17px] font-semibold text-white"
              : "text-[15px] font-medium text-slate-900 dark:text-slate-50",
            showChildCount || review ? "truncate" : "line-clamp-2",
            deprecated && "line-through opacity-70",
            review?.change === "removed" && "line-through decoration-rose-500/80",
            outside && !isFocus && "text-slate-600 decoration-slate-500/80 dark:text-slate-300",
            nodeType === "external" && "text-slate-700 dark:text-slate-300",
          )}
        >
          {label}
        </span>

        {nodeType === "external" && (
          <ExternalLink className="h-3.5 w-3.5 shrink-0 text-slate-500 dark:text-slate-400" />
        )}
        {nodeType === "unexplored" && !isExpanded && (
          <Expand className="h-3.5 w-3.5 shrink-0 text-slate-500 dark:text-slate-400" />
        )}
      </div>

      {showChildCount && (
        <div
          className={cn(
            "mt-1 text-[12px] leading-none",
            isFocus ? "text-primary-100" : "text-slate-500 dark:text-slate-400",
          )}
        >
          {childCount} {childCount === 1 ? "child" : "children"}
        </div>
      )}

      {mark && MarkIcon && review && (
        <span className={cn("mt-1 flex items-center gap-1 text-[12px] font-medium leading-none", isFocus ? "text-white" : outside ? "text-slate-600 dark:text-slate-400" : mark.line)}>
          <MarkIcon aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
          {mark.word}
          <span className={cn("font-normal", isFocus ? "text-primary-100" : "text-slate-600 dark:text-slate-300")}>
            {reviewCountWords(review)}
          </span>
        </span>
      )}
      {review?.needsParent && (
        <span data-testid="graph-needs-parent" className={cn("mt-1 flex items-center gap-1 text-[12px] font-medium leading-none", isFocus ? "text-white" : "text-amber-800 dark:text-amber-300")}>
          <Unlink aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
          Needs parent
        </span>
      )}
      <Handle type="source" position={Position.Top} className="h-px! w-px! border-0! opacity-0!" />
    </div>
  );
});
