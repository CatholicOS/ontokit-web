import type { CompareItem } from "@/lib/api/compare";
import { unitCounts } from "@/lib/compare/decisionUnits";
import { shortIri } from "@/lib/compare/format";
import type { GraphData, GraphNodeReview, OntologyGraphEdge, OntologyGraphNode } from "./types";

const SEE_ALSO = "http://www.w3.org/2000/01/rdf-schema#seeAlso";

/** What the draft does to each entity the items name, and how much of it still waits for a decision. */
export function reviewStatuses(items: CompareItem[]): Map<string, GraphNodeReview> {
  const byEntity = new Map<string, CompareItem[]>();
  for (const item of items) {
    const group = byEntity.get(item.entity.iri);
    if (group) group.push(item);
    else byEntity.set(item.entity.iri, [item]);
  }
  const statuses = new Map<string, GraphNodeReview>();
  for (const [iri, group] of byEntity) {
    const has = (type: CompareItem["change_type"]) => group.some(({ change_type }) => change_type === type);
    statuses.set(iri, {
      change: has("entity_added") ? "added"
        : has("entity_removed") ? "removed"
        : has("parent_added") && has("parent_removed") ? "moved"
        : "changed",
      // A move's parent changes are one decision, the same rule the tree and the review bar count by.
      total: unitCounts(group).total,
      undecided: unitCounts(group).undecided,
      ...(group.some((item) => item.needs_parent) ? { needsParent: true } : {}),
    });
  }
  return statuses;
}

/** A link's identity, whichever side it came from. A named relation matches by its ends alone. */
const linkKey = ({ edgeType, source, target }: Pick<OntologyGraphEdge, "edgeType" | "source" | "target">) =>
  `${edgeType === "relation" ? "relation" : edgeType}|${source}|${target}`;

/** The link a parent or edge change adds or removes, in the graph's direction (a subclass edge runs child to parent). */
function linkOf(item: CompareItem): (Pick<OntologyGraphEdge, "edgeType" | "source" | "target" | "label"> & { change: "added" | "removed" }) | null {
  const added = item.change_type === "parent_added" || item.change_type === "edge_added";
  const removed = item.change_type === "parent_removed" || item.change_type === "edge_removed";
  const term = added ? item.after : removed ? item.before : null;
  if (!term || term.kind !== "iri") return null;
  const change = added ? "added" : "removed";
  const ends = { source: item.entity.iri, target: term.value, change } as const;
  if (item.change_type.startsWith("parent_")) return { ...ends, edgeType: "subClassOf" };
  if (item.property === SEE_ALSO) return { ...ends, edgeType: "seeAlso" };
  return { ...ends, edgeType: "relation", label: shortIri(item.property).split(":").pop()?.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase() };
}

/**
 * Lay a draft's changes over the graph around one class. `head` is the draft's
 * neighbourhood and `base` the neighbourhood it started from; either may be
 * missing (an added class has no base graph, a removed one no head graph).
 * Links and classes only the base holds come back as removed ghosts, so a
 * removed child stays on the canvas. Returns plain `GraphData`, so the view
 * and layout steps run on it unchanged.
 */
export function applyReviewOverlay({ head, base, items, focusId }: {
  head: GraphData | null;
  base: GraphData | null;
  items: CompareItem[];
  focusId: string;
}): GraphData | null {
  const primary = head ?? base;
  if (!primary) return null;
  const statuses = reviewStatuses(items);
  const nodes = new Map<string, OntologyGraphNode>(primary.nodes.map((node) => [node.id, node]));
  const edges = new Map<string, OntologyGraphEdge>(primary.edges.map((edge) => [linkKey(edge), edge]));
  const itemLinks = items.flatMap((item) => linkOf(item) ?? []);
  const changeOf = new Map(itemLinks.map((link) => [linkKey(link), link.change]));

  const ghostNode = (id: string, from?: OntologyGraphNode) => {
    if (nodes.has(id)) return;
    const named = items.find(({ entity }) => entity.iri === id)?.entity.label;
    nodes.set(id, {
      id,
      label: from?.label ?? named ?? shortIri(id),
      nodeType: id === focusId ? "focus" : from?.nodeType === "root" ? "root" : "class",
    });
  };

  if (head && base) {
    const baseKeys = new Set(base.edges.map(linkKey));
    const baseNodes = new Map(base.nodes.map((node) => [node.id, node]));
    // Only the draft holds it: added. A link to a class the base graph never loaded is not evidence either way.
    for (const [key, edge] of edges) {
      if (!baseKeys.has(key) && baseNodes.has(edge.source) && baseNodes.has(edge.target)) edges.set(key, { ...edge, change: "added" });
    }
    // Only the base holds it: a ghost, unless the draft's graph simply did not reach that far.
    for (const edge of base.edges) {
      const key = linkKey(edge);
      if (edges.has(key)) continue;
      const touchesFocus = edge.source === focusId || edge.target === focusId;
      const gone = statuses.get(edge.source)?.change === "removed" || statuses.get(edge.target)?.change === "removed";
      if (!touchesFocus && !gone && changeOf.get(key) !== "removed") continue;
      ghostNode(edge.source, baseNodes.get(edge.source));
      ghostNode(edge.target, baseNodes.get(edge.target));
      edges.set(key, { ...edge, change: "removed" });
    }
  } else if (!head) {
    // Only the base answered: the class is gone from the draft, and so is every link it had.
    for (const [key, edge] of edges) {
      if (edge.source === focusId || edge.target === focusId) edges.set(key, { ...edge, change: "removed" });
    }
  }

  // The changes themselves are the authority where the two graphs cannot say.
  for (const link of itemLinks) {
    const key = linkKey(link);
    const known = edges.get(key);
    if (known) {
      if (!known.change) edges.set(key, { ...known, change: link.change });
      continue;
    }
    if (link.change !== "removed" || (!nodes.has(link.source) && !nodes.has(link.target))) continue;
    ghostNode(link.source);
    ghostNode(link.target);
    edges.set(key, { id: `review:${key}`, edgeType: link.edgeType, source: link.source, target: link.target, label: link.label, change: "removed" });
  }

  return {
    nodes: [...nodes.values()].map((node) => {
      const review = statuses.get(node.id);
      return review ? { ...node, review } : node;
    }),
    edges: [...edges.values()],
  };
}
