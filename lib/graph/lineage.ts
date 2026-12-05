import { OUTSIDE_FILTERS, filterWords } from "./filterWords";
import type { GraphData, OntologyGraphEdge, OntologyGraphNode } from "./types";

/** Where a node stands relative to the focus class. */
export type LineageRole = "focus" | "ancestor" | "descendant" | "sibling" | "related";

export interface GraphViewOptions {
  /** Show the other children of the focus's parents. */
  siblings: boolean;
  /** Show the focus's descendants. */
  children: boolean;
}

export const DEFAULT_GRAPH_VIEW: GraphViewOptions = { siblings: false, children: true };

/** A child of one of the focus's parents, as the tree endpoint lists it. */
export interface SiblingEntry {
  id: string;
  label: string;
  parentId: string;
  childCount?: number;
  deprecated?: boolean;
}

export interface GraphViewNode extends OntologyGraphNode {
  role: LineageRole;
  /** 0 for the focus row, negative for ancestors, positive for descendants. */
  layer: number;
}

export interface GraphView {
  focusId: string;
  nodes: GraphViewNode[];
  edges: OntologyGraphEdge[];
  counts: { siblings: number; children: number; hiddenSiblings: number };
}

export const MAX_SIBLINGS_SHOWN = 12;

const EDGE_NAMES: Record<OntologyGraphEdge["edgeType"], string> = {
  subClassOf: "subclass of",
  seeAlso: "see also",
  equivalentClass: "equivalent to",
  disjointWith: "disjoint with",
  relation: "related to",
};

function edgeName(edge: Pick<OntologyGraphEdge, "edgeType" | "label">): string {
  if (edge.edgeType === "relation" && edge.label) return edge.label;
  return EDGE_NAMES[edge.edgeType];
}

/** The words drawn on an edge. A link the draft adds or removes leads with a plus or minus sign. */
export function edgeLabel(edge: Pick<OntologyGraphEdge, "edgeType" | "label" | "change">): string {
  const sign = edge.change === "added" ? "+ " : edge.change === "removed" ? "\u2212 " : "";
  return `${sign}${edgeName(edge)}`;
}

/** Longest distance from `start` along `next`, per reachable node; cycles are cut. */
function longestPaths(start: string, next: Map<string, string[]>): Map<string, number> {
  const depth = new Map<string, number>([[start, 0]]);
  const onPath = new Set<string>();
  function visit(id: string, distance: number) {
    onPath.add(id);
    for (const neighbour of next.get(id) ?? []) {
      if (onPath.has(neighbour)) continue;
      if ((depth.get(neighbour) ?? -1) >= distance + 1) continue;
      depth.set(neighbour, distance + 1);
      visit(neighbour, distance + 1);
    }
    onPath.delete(id);
  }
  visit(start, 0);
  depth.delete(start);
  return depth;
}

function push(map: Map<string, string[]>, key: string, value: string) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/**
 * Reduce loaded graph data to what the panel draws: the focus, its lineage to
 * the roots, its descendants, optionally its siblings, and the neighbours it
 * links to by anything other than subclassing. Pure, so the review overlay
 * can run on the data before this and the layout after it.
 */
export function buildGraphView(
  data: GraphData,
  focusId: string,
  siblings: SiblingEntry[],
  options: GraphViewOptions,
): GraphView {
  const byId = new Map(data.nodes.map(n => [n.id, n]));
  const empty = { focusId, nodes: [], edges: [], counts: { siblings: 0, children: 0, hiddenSiblings: 0 } };
  const focus = byId.get(focusId);
  if (!focus) return empty;

  const parentsOf = new Map<string, string[]>();
  const childrenOf = new Map<string, string[]>();
  for (const edge of data.edges) {
    if (edge.edgeType !== "subClassOf" || !byId.has(edge.source) || !byId.has(edge.target)) continue;
    push(parentsOf, edge.source, edge.target);
    push(childrenOf, edge.target, edge.source);
  }

  const ancestors = longestPaths(focusId, parentsOf);
  const descendants = longestPaths(focusId, childrenOf);
  for (const id of ancestors.keys()) descendants.delete(id);
  const focusParents = new Set(parentsOf.get(focusId) ?? []);
  const directChildren = (childrenOf.get(focusId) ?? []).filter(id => descendants.has(id));

  // Non-hierarchical neighbours of the focus.
  const linked = new Set<string>();
  for (const edge of data.edges) {
    if (edge.edgeType === "subClassOf") continue;
    if (edge.source === focusId && byId.has(edge.target)) linked.add(edge.target);
    if (edge.target === focusId && byId.has(edge.source)) linked.add(edge.source);
  }
  linked.delete(focusId);

  // Siblings: other children of the focus's parents, from the list and the data.
  const siblingParents = new Map<string, Set<string>>();
  const siblingInfo = new Map<string, SiblingEntry>();
  const addSibling = (id: string, parentId: string, entry?: SiblingEntry) => {
    if (id === focusId || ancestors.has(id) || descendants.has(id) || !focusParents.has(parentId)) return;
    if (!siblingParents.has(id)) siblingParents.set(id, new Set());
    siblingParents.get(id)!.add(parentId);
    if (entry && !siblingInfo.has(id)) siblingInfo.set(id, entry);
  };
  for (const entry of siblings) addSibling(entry.id, entry.parentId, entry);
  for (const parentId of focusParents) for (const id of childrenOf.get(parentId) ?? []) addSibling(id, parentId);

  const labelOf = (id: string) => byId.get(id)?.label ?? siblingInfo.get(id)?.label ?? id;
  const allSiblings = [...siblingParents.keys()].sort((a, b) =>
    Number(linked.has(b)) - Number(linked.has(a)) || labelOf(a).localeCompare(labelOf(b)) || a.localeCompare(b));
  const shownSiblings = options.siblings ? allSiblings.slice(0, MAX_SIBLINGS_SHOWN) : [];

  const nodes: GraphViewNode[] = [{ ...focus, role: "focus", layer: 0 }];
  const role = new Map<string, LineageRole>([[focusId, "focus"]]);
  const add = (node: OntologyGraphNode, as: LineageRole, layer: number) => {
    role.set(node.id, as);
    nodes.push({ ...node, role: as, layer });
  };
  for (const [id, distance] of ancestors) add(byId.get(id)!, "ancestor", -distance);
  if (options.children) for (const [id, distance] of descendants) add(byId.get(id)!, "descendant", distance);
  for (const id of shownSiblings) {
    const entry = siblingInfo.get(id);
    add(byId.get(id) ?? {
      id, label: entry!.label, nodeType: "class",
      ...(entry!.childCount != null && { childCount: entry!.childCount }),
      ...(entry!.deprecated && { deprecated: true }),
    }, "sibling", 0);
  }
  for (const id of linked) if (!role.has(id) && !descendants.has(id)) add(byId.get(id)!, "related", 0);

  const lineage = (id: string) => role.has(id) && role.get(id) !== "related" && role.get(id) !== "sibling";
  const edges: OntologyGraphEdge[] = [];
  const seen = new Set<string>();
  for (const edge of data.edges) {
    if (!role.has(edge.source) || !role.has(edge.target)) continue;
    if (edge.edgeType === "subClassOf") {
      // Hierarchy edges join lineage nodes only; siblings get theirs below.
      if (!lineage(edge.source) || !lineage(edge.target)) continue;
    } else if (edge.source !== focusId && edge.target !== focusId) {
      // Cross-links between two non-focus nodes would cut across the layers.
      continue;
    }
    edges.push(edge);
    seen.add(`${edge.edgeType}|${edge.source}|${edge.target}`);
  }
  for (const id of shownSiblings) {
    for (const parentId of [...siblingParents.get(id)!].sort()) {
      if (seen.has(`subClassOf|${id}|${parentId}`)) continue;
      edges.push({ id: `subClassOf:${id}:${parentId}`, source: id, target: parentId, edgeType: "subClassOf" });
    }
  }

  return {
    focusId,
    nodes,
    edges,
    counts: {
      siblings: allSiblings.length,
      children: Math.max(focus.childCount ?? 0, directChildren.length),
      hiddenSiblings: options.siblings ? allSiblings.length - shownSiblings.length : 0,
    },
  };
}

/** One sentence per relationship, for the graph's accessible description. */
export function describeGraphView(view: GraphView): string {
  const labels = new Map(view.nodes.map(n => [n.id, n.label]));
  const focus = labels.get(view.focusId);
  if (!focus) return "";
  const relationships = view.edges.map(edge =>
    `${labels.get(edge.source)} ${edgeName(edge)} ${labels.get(edge.target)}${edge.change ? ` (${edge.change} in this draft${edge.outsideFilters ? `, ${OUTSIDE_FILTERS}` : ""})` : ""}`);
  const changes = view.nodes.filter(n => n.review).map(n => {
    const filtered = filterWords(n.review);
    return `${n.label}: ${n.review!.change} in this draft, ${n.review!.undecided} of ${n.review!.total} changes undecided${filtered ? `, ${filtered}` : ""}`;
  });
  return `Graph of ${focus}. ${relationships.length} relationships: ${relationships.join("; ")}.`
    + (changes.length ? ` ${changes.length} changed classes: ${changes.join("; ")}.` : "");
}
