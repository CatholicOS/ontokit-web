"use client";

import { memo, useState } from "react";
import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  type EdgeProps,
} from "@xyflow/react";
import { cn } from "@/lib/utils";
import { edgeLabel } from "@/lib/graph/lineage";
import type { EdgeGeometry } from "@/lib/graph/lineageLayout";
import type { GraphEdgeType } from "@/lib/graph/types";

export interface OntologyEdgeData {
  [key: string]: unknown;
  edgeType: GraphEdgeType;
  /** An object property's name; fixed relationship types name themselves. */
  label?: string;
  /** Review mode: the draft adds or removes this link. */
  change?: "added" | "removed";
  /** Review filters are on and match none of the changes behind this link. */
  outsideFilters?: boolean;
  /** Path, label box and arrowhead from the lineage layout. */
  geometry?: EdgeGeometry;
}

type OntologyEdgeProps = EdgeProps & {
  data?: OntologyEdgeData;
};

/**
 * One look per relationship, told apart by dash pattern as well as hue. Every
 * stroke keeps at least 3:1 against the canvas in both themes (slate-50 and
 * slate-900), and every label at least 4.5:1 against its pill.
 */
export const EDGE_STYLES: Record<GraphEdgeType, {
  stroke: string;
  fill: string;
  text: string;
  border: string;
  dash?: string;
}> = {
  subClassOf: {
    stroke: "stroke-slate-500! dark:stroke-slate-400!",
    fill: "fill-slate-500 dark:fill-slate-400",
    text: "text-slate-600 dark:text-slate-300",
    border: "border-slate-300 dark:border-slate-600",
  },
  seeAlso: {
    stroke: "stroke-violet-600! dark:stroke-violet-400!",
    fill: "fill-violet-600 dark:fill-violet-400",
    text: "text-violet-700 dark:text-violet-300",
    border: "border-violet-300 dark:border-violet-500/60",
    dash: "7 5",
  },
  relation: {
    stroke: "stroke-teal-600! dark:stroke-teal-400!",
    fill: "fill-teal-600 dark:fill-teal-400",
    text: "text-teal-700 dark:text-teal-300",
    border: "border-teal-300 dark:border-teal-500/60",
  },
  equivalentClass: {
    stroke: "stroke-primary-600! dark:stroke-primary-400!",
    fill: "fill-primary-600 dark:fill-primary-400",
    text: "text-primary-700 dark:text-primary-300",
    border: "border-primary-300 dark:border-primary-500/60",
    dash: "12 3 2 3",
  },
  disjointWith: {
    stroke: "stroke-red-600! dark:stroke-red-400!",
    fill: "fill-red-600 dark:fill-red-400",
    text: "text-red-700 dark:text-red-300",
    border: "border-red-300 dark:border-red-500/60",
    dash: "2 4",
  },
};

/**
 * Review mode: a link the draft adds or removes takes these over its type's look.
 * Added is a heavy solid line with a plus sign on its label; removed is a sparse
 * dotted line with a minus sign and struck-through label. Neither relies on hue.
 */
export const EDGE_CHANGE_STYLES: Record<"added" | "removed", {
  stroke: string;
  fill: string;
  text: string;
  border: string;
  dash?: string;
  width: number;
  name: string;
}> = {
  added: {
    stroke: "stroke-emerald-600! dark:stroke-emerald-400!",
    fill: "fill-emerald-600 dark:fill-emerald-400",
    text: "text-emerald-800 dark:text-emerald-200",
    border: "border-emerald-600 dark:border-emerald-400",
    width: 3,
    name: "Added link",
  },
  removed: {
    stroke: "stroke-rose-600! dark:stroke-rose-400!",
    fill: "fill-rose-600 dark:fill-rose-400",
    text: "text-rose-800 line-through dark:text-rose-200",
    border: "border-dashed border-rose-600 dark:border-rose-400",
    dash: "1 7",
    width: 2.5,
    name: "Removed link",
  },
};

/**
 * Review filters are on and exclude the change behind a link: the link keeps its
 * weight, dash pattern, and plus or minus sign, and gives up its hue. Slate-500
 * holds 3:1 against the canvas in both themes.
 */
export const EDGE_OUTSIDE_FILTER_STYLE = {
  stroke: "stroke-slate-500! dark:stroke-slate-500!",
  fill: "fill-slate-500 dark:fill-slate-500",
  text: "text-slate-600 dark:text-slate-400",
  border: "border-slate-400 dark:border-slate-600",
};

export const OntologyEdge = memo(function OntologyEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
}: OntologyEdgeProps) {
  const [hovered, setHovered] = useState(false);
  const edgeType = data?.edgeType ?? "subClassOf";
  const change = data?.change;
  const outside = !!change && !!data?.outsideFilters;
  const typeStyle = change ? EDGE_CHANGE_STYLES[change] : EDGE_STYLES[edgeType];
  const style = outside
    ? {
      ...typeStyle,
      ...EDGE_OUTSIDE_FILTER_STYLE,
      text: cn(EDGE_OUTSIDE_FILTER_STYLE.text, change === "removed" && "line-through"),
      border: cn(EDGE_OUTSIDE_FILTER_STYLE.border, change === "removed" && "border-dashed"),
    }
    : typeStyle;
  const width = change ? EDGE_CHANGE_STYLES[change].width : 1.75;
  const geometry = data?.geometry;
  const text = geometry?.label.text ?? edgeLabel({ edgeType, label: data?.label, change });

  // Without layout geometry (a caller that positions nodes itself), fall back
  // to a plain curve between the handles.
  const [fallbackPath, fallbackX, fallbackY] = getBezierPath({
    sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition,
  });
  const path = geometry?.path ?? fallbackPath;
  const labelX = geometry ? geometry.label.x + geometry.label.width / 2 : fallbackX;
  const labelY = geometry ? geometry.label.y + geometry.label.height / 2 : fallbackY;

  return (
    <>
      <path
        d={path}
        fill="none"
        stroke="transparent"
        strokeWidth={16}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
      />
      <BaseEdge
        id={id}
        path={path}
        className={style.stroke}
        style={{
          strokeDasharray: style.dash,
          strokeLinecap: "round",
          strokeWidth: hovered ? width + 1 : width,
        }}
      />
      {geometry?.arrow && (
        <path
          data-testid={`edge-arrow-${id}`}
          d="M 0 0 L -9 -4.5 L -9 4.5 Z"
          className={style.fill}
          transform={`translate(${geometry.arrow.x} ${geometry.arrow.y}) rotate(${geometry.arrow.angle})`}
        />
      )}
      <EdgeLabelRenderer>
        <div
          data-edge-label={edgeType}
          data-edge-change={change}
          data-edge-filtered={outside ? "out" : undefined}
          className={cn(
            "pointer-events-none absolute flex h-[22px] items-center whitespace-nowrap rounded-full border bg-white px-2 text-[12px] font-medium leading-none dark:bg-slate-900",
            style.text,
            style.border,
            hovered && "z-10 shadow-sm",
          )}
          style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
        >
          {text}
        </div>
      </EdgeLabelRenderer>
    </>
  );
});
