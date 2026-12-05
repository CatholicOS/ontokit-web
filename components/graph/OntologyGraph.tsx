"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ReactFlow,
  MiniMap,
  Controls,
  Background,
  BackgroundVariant,
  type Node,
  type Edge,
  type ColorMode,
  type NodeProps,
  type ReactFlowInstance,
  type Position,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { ArrowDown, ArrowRight, ListFilter, LocateFixed, RotateCcw } from "lucide-react";
import { useReviewMode, type ReviewModeValue } from "@/components/review/ReviewModeProvider";
import { useGraphChanges } from "@/lib/hooks/useGraphChanges";
import { selectReviewGhost } from "@/lib/hooks/useReviewTree";
import { applyReviewOverlay, reviewStatuses } from "@/lib/graph/reviewOverlay";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useGraphData } from "@/lib/hooks/useGraphData";
import { useGraphSiblings } from "@/lib/hooks/useGraphSiblings";
import {
  buildGraphView,
  describeGraphView,
  edgeLabel,
  DEFAULT_GRAPH_VIEW,
  type GraphViewOptions,
} from "@/lib/graph/lineage";
import { focusViewport, fitViewport, layoutLineage, type GraphDirection } from "@/lib/graph/lineageLayout";
import type { GraphChange, GraphData, GraphEdgeType, GraphNodeReview } from "@/lib/graph/types";
import { NODE_CHANGE_STYLES, OntologyNode, type OntologyNodeData } from "./OntologyNode";
import { EDGE_CHANGE_STYLES, EDGE_STYLES, OntologyEdge, type OntologyEdgeData } from "./OntologyEdge";

interface OntologyGraphProps {
  focusIri: string | null;
  projectId: string;
  accessToken?: string;
  branch?: string;
  onNavigateToClass?: (iri: string) => void;
  labelHints?: Map<string, string>;
  /** Which optional relatives to draw. Leave unset to let the panel keep its own state. */
  view?: GraphViewOptions;
  onViewChange?: (view: GraphViewOptions) => void;
  /** What to say when nothing is in focus, in place of "Pick a class". */
  emptyState?: { title: string; body: string };
}

interface BandData {
  [key: string]: unknown;
  direction: GraphDirection;
}

/** The focus row's backdrop: siblings sit on one side of the focus, related classes on the other. */
function FocusBand({ data }: NodeProps & { data: BandData }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "pointer-events-none h-full w-full border-dashed border-primary-300/70 bg-primary-500/[0.07] dark:border-primary-400/30 dark:bg-primary-400/[0.08]",
        data.direction === "TB" ? "border-y" : "border-x",
      )}
    />
  );
}

const nodeTypes = { ontology: OntologyNode, band: FocusBand };
const edgeTypes = { ontology: OntologyEdge };
const EDGE_ORDER: GraphEdgeType[] = ["subClassOf", "seeAlso", "relation", "equivalentClass", "disjointWith"];
const BAND_ID = "__focus-band";
const NODE_CHANGE_ORDER: GraphChange[] = ["added", "removed", "changed", "moved"];
const EDGE_CHANGE_ORDER = ["added", "removed"] as const;
// The enum's values, spelled out so the type import stays type-only.
const HANDLE_BOTTOM = "bottom" as Position;
const HANDLE_TOP = "top" as Position;
const NO_STATUSES = new Map<string, GraphNodeReview>();

/** Always-visible key: only the relationships and node kinds on the canvas right now. */
function GraphKey({ edgeTypes: present, nodeChanges = [], edgeChanges = [], filterNote, hasRoot, hasUnexplored, hasExternal }: {
  edgeTypes: GraphEdgeType[];
  /** Review mode: the kinds of change on the canvas right now. */
  nodeChanges?: GraphChange[];
  edgeChanges?: Array<"added" | "removed">;
  /** Review mode with filters on: how the canvas shows the changes they exclude. */
  filterNote?: GraphFilterNote;
  hasRoot: boolean;
  hasUnexplored: boolean;
  hasExternal: boolean;
}) {
  return (
    <div
      aria-label="Key"
      role="group"
      className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
    >
      {present.map(type => (
        <span key={type} className="flex items-center gap-1.5">
          <svg className="h-3 w-7 shrink-0" viewBox="0 0 28 12" aria-hidden="true">
            <line x1="1" y1="6" x2="27" y2="6" className={EDGE_STYLES[type].stroke} strokeWidth={2} strokeLinecap="round" strokeDasharray={EDGE_STYLES[type].dash} />
          </svg>
          {type === "relation" ? "Object property" : capitalize(edgeLabel({ edgeType: type }))}
        </span>
      ))}
      {edgeChanges.map(change => (
        <span key={change} className="flex items-center gap-1.5">
          <svg className="h-3 w-7 shrink-0" viewBox="0 0 28 12" aria-hidden="true">
            <line x1="1" y1="6" x2="27" y2="6" className={EDGE_CHANGE_STYLES[change].stroke} strokeWidth={EDGE_CHANGE_STYLES[change].width} strokeLinecap="round" strokeDasharray={EDGE_CHANGE_STYLES[change].dash} />
          </svg>
          {EDGE_CHANGE_STYLES[change].name}
        </span>
      ))}
      <KeySwatch className="border border-primary-800 bg-primary-700 dark:border-primary-300" label="Focus" />
      {nodeChanges.map(change => {
        const { icon: Icon, word, card, line } = NODE_CHANGE_STYLES[change];
        return (
          <span key={change} className="flex items-center gap-1.5">
            <span aria-hidden="true" className={cn("flex h-3.5 w-5 shrink-0 items-center justify-center rounded-xs", card)} />
            <Icon aria-hidden="true" className={cn("-ml-0.5 h-3 w-3", line)} />
            {word} class
          </span>
        );
      })}
      {hasRoot && <KeySwatch className="border border-slate-300 border-t-[3px] border-t-amber-500 bg-white dark:border-slate-600 dark:border-t-amber-400 dark:bg-slate-800" label="Root" />}
      {hasUnexplored && <KeySwatch className="border border-dashed border-slate-400 bg-white dark:border-slate-500 dark:bg-slate-800" label="Not loaded" />}
      {hasExternal && <KeySwatch className="border border-slate-300 bg-slate-100 dark:border-slate-600 dark:bg-slate-900" label="External link" />}
      {filterNote === "dimmed" && (
        <span data-testid="graph-filter-note" className="flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200">
          <ListFilter aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
          <span aria-hidden="true" className="h-3 w-5 shrink-0 rounded-xs border-2 border-slate-500 bg-slate-100 dark:bg-slate-800/60" />
          Dimmed: outside filters
        </span>
      )}
      {filterNote === "unavailable" && (
        <span data-testid="graph-filter-note" className="flex items-center gap-1.5 font-medium text-amber-900 dark:text-amber-200">
          <ListFilter aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
          Filters could not load for this graph, so nothing is dimmed
        </span>
      )}
      <span className="ml-auto hidden text-slate-500 lg:inline dark:text-slate-400">
        {nodeChanges.length || edgeChanges.length ? "Click a class to see its changes" : "Click a class to refocus"}
      </span>
    </div>
  );
}

function KeySwatch({ className, label }: { className: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span aria-hidden="true" className={cn("h-3 w-5 shrink-0 rounded-xs", className)} />
      {label}
    </span>
  );
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function ViewSwitch({ label, count, checked, onChange }: {
  label: string;
  count: number;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={`${label}, ${count}`}
      disabled={count === 0}
      onClick={() => onChange(!checked)}
      className={cn(
        "group flex items-center gap-2 rounded-sm px-2 py-1 text-xs font-medium transition-colors",
        "text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-700",
        "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary-500",
        "disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent",
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "relative h-4 w-7 shrink-0 rounded-full transition-colors",
          checked ? "bg-primary-600 dark:bg-primary-500" : "bg-slate-400 dark:bg-slate-500",
        )}
      >
        <span
          className={cn(
            "absolute top-0.5 h-3 w-3 rounded-full bg-white transition-[left] motion-reduce:transition-none",
            checked ? "left-3.5" : "left-0.5",
          )}
        />
      </span>
      {label}
      <span className="min-w-5 rounded-full bg-slate-100 px-1.5 py-0.5 text-center text-[11px] tabular-nums leading-none text-slate-700 group-hover:bg-white dark:bg-slate-700 dark:text-slate-200 dark:group-hover:bg-slate-600">
        {count}
      </span>
    </button>
  );
}

interface GraphSource {
  graphData: GraphData | null;
  isLoading: boolean;
  error: string | null;
  expandNode: (iri: string) => void;
  resetGraph: () => void;
  resolvedCount: number;
}

/** With review filters on: the canvas dims what they exclude, or could not learn what they match. */
type GraphFilterNote = "dimmed" | "unavailable";

/** What review mode adds to the panel; absent outside review. */
interface GraphReviewing {
  filterNote?: GraphFilterNote;
  /** Changes on classes the graph read did not carry (siblings come from the tree). */
  statuses: Map<string, GraphNodeReview>;
  changesFailed: boolean;
  retryChanges: () => void;
  onSiblings: (iris: string[]) => void;
}

export function OntologyGraph(props: OntologyGraphProps) {
  const review = useReviewMode();
  return review ? <ReviewOntologyGraph {...props} review={review} /> : <PlainOntologyGraph {...props} />;
}

/** Outside review: one graph read, drawn as loaded. */
function PlainOntologyGraph(props: OntologyGraphProps) {
  const { focusIri, projectId, accessToken, branch, labelHints } = props;
  const source = useGraphData({ focusIri, projectId, accessToken, branch, labelHints });
  return <GraphPanel {...props} source={source} />;
}

/**
 * In review the draft's neighbourhood is the graph; the base neighbourhood rides along so
 * classes and links the draft removes stay on the canvas as ghosts.
 */
function ReviewOntologyGraph({ review, ...props }: OntologyGraphProps & { review: ReviewModeValue }) {
  const { focusIri, projectId, accessToken, labelHints } = props;
  const { head, base } = review.state;
  const main = useGraphData({ focusIri, projectId, accessToken, branch: head, labelHints });
  const baseSide = useGraphData({ focusIri, projectId, accessToken, branch: review.ghostRef, labelHints });
  const resetMain = main.resetGraph, resetBase = baseSide.resetGraph;
  const resetGraph = useCallback(() => { resetMain(); resetBase(); }, [resetMain, resetBase]);
  const bothSettled = (!!main.graphData || !!main.error) && (!!baseSide.graphData || !!baseSide.error);
  const iris = useMemo(() => (bothSettled
    ? [...(main.graphData?.nodes ?? []), ...(baseSide.graphData?.nodes ?? [])].map(node => node.id)
    : []), [bothSettled, main.graphData, baseSide.graphData]);
  const changes = useGraphChanges(review, iris);
  const changeItems = changes.data;
  // Siblings come from the tree, not the graph read, so their changes load in a second batch.
  const [siblingIris, setSiblingIris] = useState<string[]>([]);
  const siblingChanges = useGraphChanges(review, siblingIris).data;

  // The graph draws every change and dims the ones the filters exclude. Which ones match is the
  // API's answer for the classes on the canvas, so the graph agrees with the Tree and the List.
  const { hasFilters } = review;
  const filterIris = useMemo(() => (hasFilters ? [...iris, ...siblingIris] : []), [hasFilters, iris, siblingIris]);
  const matched = useGraphChanges(review, filterIris, review.state.filters);
  const matchedItems = hasFilters && !matched.isPlaceholderData ? matched.data : undefined;
  const matching = useMemo(() => (matchedItems ? new Set(matchedItems.map(({ change_id }) => change_id)) : null), [matchedItems]);
  const filterNote: GraphFilterNote | undefined = !hasFilters ? undefined : matched.isError ? "unavailable" : matching ? "dimmed" : undefined;

  const graphData = useMemo(() => {
    if (!focusIri || !bothSettled || (!changeItems && !changes.isError)) return null;
    return applyReviewOverlay({ head: main.graphData, base: baseSide.graphData, items: changeItems ?? [], focusId: focusIri, matching });
  }, [focusIri, bothSettled, main.graphData, baseSide.graphData, changeItems, changes.isError, matching]);

  const statuses = useMemo(() => reviewStatuses(siblingChanges ?? [], matching), [siblingChanges, matching]);
  const refetchChanges = changes.refetch;
  const reviewing = useMemo<GraphReviewing>(() => ({
    filterNote,
    statuses,
    changesFailed: changes.isError,
    retryChanges: () => void refetchChanges(),
    onSiblings: setSiblingIris,
  }), [filterNote, statuses, changes.isError, refetchChanges]);

  return (
    <GraphPanel
      {...props}
      branch={head}
      key={`${base}\n${head}`}
      reviewing={reviewing}
      source={{
        graphData,
        isLoading: main.isLoading || baseSide.isLoading,
        // A class on one side only (added, or removed) has one graph; that is not a failure.
        error: main.error && baseSide.error ? main.error : null,
        expandNode: main.expandNode,
        resetGraph,
        resolvedCount: main.resolvedCount,
      }}
    />
  );
}

function GraphPanel({
  focusIri,
  projectId,
  accessToken,
  branch,
  onNavigateToClass,
  view: controlledView,
  onViewChange,
  emptyState,
  source,
  reviewing,
}: OntologyGraphProps & { source: GraphSource; reviewing?: GraphReviewing }) {
  const { graphData, isLoading, error, expandNode, resetGraph, resolvedCount } = source;
  const siblingStatuses = reviewing?.statuses ?? NO_STATUSES;

  const flowRef = useRef<ReactFlowInstance<Node, Edge> | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const descriptionId = useId();
  const [flowReady, setFlowReady] = useState(false);
  const [direction, setDirection] = useState<GraphDirection>("TB");
  const [localView, setLocalView] = useState<GraphViewOptions>(DEFAULT_GRAPH_VIEW);
  const [colorMode, setColorMode] = useState<ColorMode>("light");
  const viewOptions = controlledView ?? localView;
  const setViewOptions = useCallback((next: GraphViewOptions) => {
    setLocalView(next);
    onViewChange?.(next);
  }, [onViewChange]);

  // Detect dark mode
  useEffect(() => {
    const check = () => {
      const isDark = document.documentElement.classList.contains("dark");
      setColorMode(isDark ? "dark" : "light");
    };
    check();
    const observer = new MutationObserver(check);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => observer.disconnect();
  }, []);

  const parentIris = useMemo(
    () => (graphData && focusIri
      ? graphData.edges.filter(e => e.edgeType === "subClassOf" && e.source === focusIri && e.change !== "removed").map(e => e.target)
      : []),
    [graphData, focusIri],
  );
  const siblings = useGraphSiblings({ projectId, parentIris, accessToken, branch });
  const onSiblings = reviewing?.onSiblings;
  const siblingKey = siblings.map(entry => entry.id).join("\n");
  useEffect(() => {
    onSiblings?.(siblingKey ? siblingKey.split("\n") : []);
  }, [onSiblings, siblingKey]);

  // A ghost reads from the base ref (KTD13); any other class clears the ghost selection.
  const navigate = useCallback((iri: string) => {
    if (reviewing) {
      const node = graphData?.nodes.find(n => n.id === iri);
      selectReviewGhost((node?.review ?? siblingStatuses.get(iri))?.change === "removed" ? iri : null);
    }
    onNavigateToClass?.(iri);
  }, [reviewing, graphData, siblingStatuses, onNavigateToClass]);

  // Data → view (who is drawn) → layout (where). The review overlay slots in
  // ahead of the view: it only has to return GraphData.
  const graphView = useMemo(
    () => (graphData && focusIri ? buildGraphView(graphData, focusIri, siblings, viewOptions) : null),
    [graphData, focusIri, siblings, viewOptions],
  );
  const layout = useMemo(() => (graphView ? layoutLineage(graphView, direction) : null), [graphView, direction]);

  const { nodes, edges } = useMemo(() => {
    if (!graphView || !layout) return { nodes: [] as Node[], edges: [] as Edge[] };
    const flowNodes: Node[] = graphView.nodes.map(n => {
      const rect = layout.nodes.get(n.id)!;
      return {
        id: n.id,
        type: "ontology",
        position: { x: rect.x, y: rect.y },
        width: rect.width,
        height: rect.height,
        style: { width: rect.width, height: rect.height },
        // The layout fixes each card's size, so the handles are stated, not measured. React Flow
        // drops measured handles whenever a node object is replaced and draws no edge to a node
        // without them; two quick rebuilds (changes, then sibling marks) could leave it that way.
        handles: [
          { type: "target", position: HANDLE_BOTTOM, x: rect.width / 2, y: rect.height, width: 1, height: 1 },
          { type: "source", position: HANDLE_TOP, x: rect.width / 2, y: 0, width: 1, height: 1 },
        ],
        zIndex: 1,
        data: {
          label: n.label,
          nodeType: n.nodeType,
          role: n.role,
          deprecated: n.deprecated,
          childCount: n.childCount,
          isExpanded: n.isExpanded,
          review: n.review ?? siblingStatuses.get(n.id),
          onNavigate: navigate,
          onExpandNode: expandNode,
        } as OntologyNodeData,
      };
    });
    const hasSiblings = graphView.nodes.some(n => n.role === "sibling");
    const hasRelated = graphView.nodes.some(n => n.role === "related");
    if (hasSiblings || hasRelated) {
      flowNodes.unshift({
        id: BAND_ID,
        type: "band",
        position: { x: layout.band.x, y: layout.band.y },
        width: layout.band.width,
        height: layout.band.height,
        style: { width: layout.band.width, height: layout.band.height },
        selectable: false,
        focusable: false,
        zIndex: 0,
        data: { direction: layout.direction } satisfies BandData,
      });
    }
    const flowEdges: Edge[] = graphView.edges.filter(e => layout.edges.has(e.id)).map(e => ({
      id: e.id,
      source: e.source,
      target: e.target,
      type: "ontology",
      data: { edgeType: e.edgeType, label: e.label, change: e.change, outsideFilters: e.outsideFilters, geometry: layout.edges.get(e.id) } as OntologyEdgeData,
    }));
    return { nodes: flowNodes, edges: flowEdges };
  }, [graphView, layout, navigate, expandNode, siblingStatuses]);

  const framesWhole = !!reviewing;
  /** Put the focus node dead centre, zoomed to show the whole graph when it fits legibly. */
  const centerFocus = useCallback((duration = 0) => {
    const canvas = canvasRef.current, flow = flowRef.current;
    if (!canvas || !flow || !layout) return;
    const width = canvas.clientWidth || canvas.offsetWidth, height = canvas.clientHeight || canvas.offsetHeight;
    // Review frames every mark around the class; ordinary browsing keeps the focus dead centre.
    const frame = framesWhole ? fitViewport : focusViewport;
    void flow.setViewport(frame(layout, { width, height }), { duration });
  }, [layout, framesWhole]);

  useEffect(() => {
    if (flowReady) centerFocus();
  }, [flowReady, centerFocus]);

  // The canvas changes size when a pane beside it opens (review shows the selected class next to
  // the graph); keep the focus centred and the graph fitted.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!flowReady || !canvas || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => centerFocus());
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [flowReady, centerFocus]);

  const toggleDirection = useCallback(() => {
    setDirection((prev) => (prev === "TB" ? "LR" : "TB"));
  }, []);

  if (!focusIri) {
    return (
      <GraphState title={emptyState?.title ?? "Pick a class"}>
        {emptyState?.body ?? "Select a class in the tree to see its parents, children, and related classes."}
      </GraphState>
    );
  }

  if (error) {
    return (
      <GraphState tone="error" title="Graph failed to load" action={
        <Button type="button" variant="outline" size="sm" onClick={resetGraph}>
          <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
          Retry
        </Button>
      }>
        <span role="alert">{error}</span> Check the connection, then retry.
      </GraphState>
    );
  }

  if (!graphData || !graphView || !layout) {
    return (
      <div className="flex h-full items-center justify-center bg-slate-50 p-4 dark:bg-slate-900">
        <GraphLoading />
      </div>
    );
  }

  const focusLabel = graphView.nodes[0]?.label ?? "This class";
  if (graphView.nodes.length <= 1 && graphView.counts.siblings === 0 && graphView.counts.children === 0) {
    return (
      <GraphState title="No connections yet">
        {focusLabel} has no parents, children, or related classes.
      </GraphState>
    );
  }

  const presentEdgeTypes = EDGE_ORDER.filter(type => graphView.edges.some(e => e.edgeType === type && !e.change));
  const presentNodeChanges = NODE_CHANGE_ORDER.filter(change => graphView.nodes.some(n => (n.review ?? siblingStatuses.get(n.id))?.change === change));
  const presentEdgeChanges = EDGE_CHANGE_ORDER.filter(change => graphView.edges.some(e => e.change === change));
  const { counts } = graphView;

  return (
    <div className="relative flex h-full flex-col">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-x-1 gap-y-1 border-b border-slate-200 bg-white px-3 py-1.5 dark:border-slate-700 dark:bg-slate-800">
        <ViewSwitch label="Siblings" count={counts.siblings} checked={viewOptions.siblings && counts.siblings > 0}
          onChange={on => setViewOptions({ ...viewOptions, siblings: on })} />
        <ViewSwitch label="Children" count={counts.children} checked={viewOptions.children && counts.children > 0}
          onChange={on => setViewOptions({ ...viewOptions, children: on })} />
        <span aria-hidden="true" className="mx-1 h-4 w-px bg-slate-200 dark:bg-slate-600" />
        <button
          onClick={toggleDirection}
          className={cn(
            "flex items-center gap-1 rounded-sm px-2 py-1 text-xs font-medium transition-colors",
            "text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-700",
          )}
          aria-label={`${direction === "TB" ? "Top-Down" : "Left-Right"}. Switch to ${direction === "TB" ? "left-to-right" : "top-to-bottom"} layout`}
        >
          {direction === "TB" ? (
            <ArrowDown className="h-3.5 w-3.5" />
          ) : (
            <ArrowRight className="h-3.5 w-3.5" />
          )}
          {direction === "TB" ? "Top-Down" : "Left-Right"}
        </button>
        <button
          onClick={resetGraph}
          className="flex items-center gap-1 rounded-sm px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-700"
          aria-label="Reset graph"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Reset
        </button>
        <div className="flex-1" />
        <span aria-live="polite" className="text-[11px] text-slate-500 dark:text-slate-400">
          {counts.hiddenSiblings > 0 && `${counts.siblings - counts.hiddenSiblings} of ${counts.siblings} siblings shown, `}
          {graphView.nodes.length} nodes, {graphView.edges.length} edges
          {resolvedCount > 0 && ` (${resolvedCount} resolved)`}
        </span>
      </div>

      {/* Graph */}
      <div
        ref={canvasRef}
        role="group"
        aria-label={`Graph of ${focusLabel}`}
        aria-describedby={descriptionId}
        className="relative min-h-0 flex-1 bg-slate-50 dark:bg-slate-900"
      >
        <p id={descriptionId} className="sr-only">{describeGraphView(graphView)}</p>
        {reviewing?.changesFailed && (
          <p role="alert" className="absolute inset-x-0 top-0 z-10 border-b border-amber-300 bg-amber-50 px-3 py-1.5 text-xs text-amber-900 dark:border-amber-500/50 dark:bg-amber-950 dark:text-amber-100">
            Could not load the changes for this graph. The classes below show without their change marks.{" "}
            <button type="button" className="font-medium underline underline-offset-2" onClick={reviewing.retryChanges}>Retry</button>
          </p>
        )}
        {isLoading && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/60 dark:bg-slate-900/60">
            <GraphLoading />
          </div>
        )}
        <ReactFlow
          onInit={(instance) => { flowRef.current = instance; setFlowReady(true); }}
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          colorMode={colorMode}
          nodesDraggable={false}
          nodesConnectable={false}
          nodesFocusable={false}
          edgesFocusable={false}
          elementsSelectable={false}
          minZoom={0.1}
          maxZoom={2}
          proOptions={{ hideAttribution: true }}
        >
          <Background variant={BackgroundVariant.Dots} gap={18} size={1} />
          {/* A fitted lineage is widest at its children, so in review the controls sit clear of that row. */}
          <Controls showInteractive={false} showFitView={false} position={framesWhole ? "top-left" : "bottom-left"}>
            <button
              onClick={() => centerFocus(200)}
              className="react-flow__controls-button"
              aria-label="Center on focus"
              title="Center on focus"
            >
              <LocateFixed className="h-3 w-3" />
            </button>
          </Controls>
          {!reviewing && (
          <MiniMap
            pannable
            zoomable
            nodeColor={node => (node.id === BAND_ID ? "transparent" : node.id === focusIri ? "#0369a1" : "#94a3b8")}
            className="bg-slate-100! max-sm:hidden! dark:bg-slate-800!"
          />
          )}
        </ReactFlow>
      </div>

      <GraphKey
        edgeTypes={presentEdgeTypes}
        nodeChanges={presentNodeChanges}
        edgeChanges={presentEdgeChanges}
        filterNote={reviewing?.filterNote}
        hasRoot={graphView.nodes.some(n => n.nodeType === "root")}
        hasUnexplored={graphView.nodes.some(n => n.nodeType === "unexplored")}
        hasExternal={graphView.nodes.some(n => n.nodeType === "external")}
      />
    </div>
  );
}

/** A small lineage — parent, focus, child — that anchors the panel's empty and error states. */
function LineageGlyph({ broken }: { broken?: boolean }) {
  const box = "fill-white stroke-slate-300 dark:fill-slate-800 dark:stroke-slate-600";
  const line = broken ? "stroke-red-500 dark:stroke-red-400" : "stroke-slate-400 dark:stroke-slate-500";
  return (
    <svg aria-hidden="true" viewBox="0 0 120 132" className="h-28 w-24 shrink-0">
      <rect x="30" y="2" width="60" height="26" rx="5" strokeWidth="1.5" className={box} />
      <line x1="60" y1="28" x2="60" y2="52" strokeWidth="1.75" strokeLinecap="round" strokeDasharray={broken ? "2 5" : undefined} className={line} />
      <rect x="18" y="52" width="84" height="30" rx="6" strokeWidth="1.5" className={broken
        ? "fill-red-50 stroke-red-400 dark:fill-red-950/40 dark:stroke-red-400"
        : "fill-primary-700 stroke-primary-800 dark:stroke-primary-300"} />
      <line x1="60" y1="82" x2="60" y2="104" strokeWidth="1.75" strokeLinecap="round" strokeDasharray={broken ? "2 5" : undefined} className={line} />
      <rect x="30" y="104" width="60" height="26" rx="5" strokeWidth="1.5" strokeDasharray="4 3" className={box} />
    </svg>
  );
}

function GraphState({ title, children, action, tone }: {
  title: string;
  children: React.ReactNode;
  action?: React.ReactNode;
  tone?: "error";
}) {
  return (
    <div className="flex h-full items-center justify-center bg-slate-50 bg-[radial-gradient(circle,var(--color-slate-300)_1px,transparent_1px)] bg-size-[18px_18px] p-6 dark:bg-slate-900 dark:bg-[radial-gradient(circle,var(--color-slate-700)_1px,transparent_1px)]">
      <div className="flex max-w-md items-center gap-5 rounded-lg border border-slate-200 bg-white px-6 py-5 shadow-xs max-sm:flex-col max-sm:items-start dark:border-slate-700 dark:bg-slate-800">
        <LineageGlyph broken={tone === "error"} />
        <div className="space-y-2">
          <h3 className={cn("text-base font-semibold", tone === "error" ? "text-red-800 dark:text-red-200" : "text-slate-900 dark:text-white")}>
            {title}
          </h3>
          <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">{children}</p>
          {action && <div className="pt-1">{action}</div>}
        </div>
      </div>
    </div>
  );
}

function GraphLoading() {
  return (
    <div role="status" className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
      <span aria-hidden="true" className="h-5 w-5 rounded-full border-2 border-primary-200 border-t-primary-600 motion-safe:animate-spin" />
      Loading graph…
    </div>
  );
}
