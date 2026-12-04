"use client";

import { memo } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { ExternalLink, Expand } from "lucide-react";
import { cn } from "@/lib/utils";
import type { LineageRole } from "@/lib/graph/lineage";
import type { GraphNodeType } from "@/lib/graph/types";

export interface OntologyNodeData {
  [key: string]: unknown;
  label: string;
  nodeType: GraphNodeType;
  /** Where the node stands relative to the focus class. */
  role?: LineageRole;
  deprecated?: boolean;
  childCount?: number;
  isExpanded?: boolean;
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
  const { label, nodeType, role, deprecated, childCount, isExpanded, onNavigate, onExpandNode } = data;

  const isFocus = nodeType === "focus";
  const isWebLink = nodeType === "external" && /^https?:\/\//i.test(id);
  const showChildCount = childCount !== undefined && childCount > 0 && nodeType !== "external";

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
      )}
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
      onKeyDown={handleKeyDown}
      aria-label={`${label}${nodeType === "unexplored" ? " (click to expand)" : isWebLink ? " (opens in a new tab)" : ""}`}
      title={nodeType === "external" ? id : label}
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
            showChildCount ? "truncate" : "line-clamp-2",
            deprecated && "line-through opacity-70",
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
        <span
          className={cn(
            "mt-1 block text-[12px] leading-none",
            isFocus ? "text-primary-100" : "text-slate-500 dark:text-slate-400",
          )}
        >
          {childCount} {childCount === 1 ? "child" : "children"}
        </span>
      )}

      <Handle type="source" position={Position.Top} className="h-px! w-px! border-0! opacity-0!" />
    </div>
  );
});
