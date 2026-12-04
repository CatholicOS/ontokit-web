import type { CompareItem } from "@/lib/api/compare";
import { PROPERTY, buildDemoHierarchy, buildDemoItems, type FixtureNode } from "./fixtures";

/**
 * The demo ontology as the editor's own reads see it, on either side of the
 * comparison. The fixture hierarchy and the fixture changes are the one source:
 * a side's values are the seed values with the changes applied (head) or not
 * (base), so the detail pane and the review rows can never disagree.
 */

export type DemoSide = "base" | "head";

interface Literal { value: string; lang: string }

/** Values the base side holds that no fixture change states outright. */
const BASE_DEFINITIONS: Record<string, string> = {
  Contract: "An agreement that the law will enforce.",
  Tenant: "A party that occupies property under a lease.",
  Landlord: "A party that grants a lease.",
  Arbitration: "Dispute resolution by a private decision maker whose award binds the parties.",
  Mediation: "Dispute resolution in which a neutral helps the parties reach their own agreement.",
  CourtDecision: "A court's ruling on a dispute.",
  SecurityDeposit: "Money a tenant pays to secure performance of the lease.",
  LatePaymentFee: "A charge for rent paid after its due date.",
};

const PROPERTY_LABELS: Record<string, string> = {
  [PROPERTY.definition]: "Definition", [PROPERTY.altLabel]: "Alternative label", [PROPERTY.seeAlso]: "See also", [PROPERTY.related]: "Related",
};

const local = (iri: string) => iri.slice(iri.lastIndexOf("/") + 1);

function sideValues(items: CompareItem[], iri: string, property: string, side: DemoSide, seed: Literal[]): Literal[] {
  const values = [...seed];
  for (const item of items) {
    if (item.entity.iri !== iri || item.property !== property) continue;
    const before = item.before && { value: item.before.value, lang: item.before.language ?? "" };
    const after = item.after && { value: item.after.value, lang: item.after.language ?? "" };
    const same = (left: Literal, right: Literal) => left.value === right.value && left.lang === right.lang;
    // The seed is the unchanged part; each change adds its own side's value.
    const own = side === "base" ? before : after;
    if (own && !values.some((value) => same(value, own))) values.push(own);
  }
  return values;
}

export interface DemoEditor {
  nodes: FixtureNode[];
  /** Class rows under `parent` (or the roots) on one side. */
  children(parent: string | null, side: DemoSide): Array<{ iri: string; label: string; child_count: number }>;
  /** The class detail read, or null when the class does not exist on that side. */
  classDetail(iri: string, side: DemoSide): Record<string, unknown> | null;
  label(iri: string): string;
  /** Every ancestor of a class on one side, nearest first. */
  ancestors(iri: string, side: DemoSide): Array<{ iri: string; label: string; child_count: number }>;
  /** The graph route's answer around a class: its lineage, its children, and its links. Null when the class is not on that side. */
  graph(iri: string, side: DemoSide): DemoGraph | null;
}

export interface DemoGraph {
  focus_iri: string;
  focus_label: string;
  nodes: Array<{ id: string; iri: string; label: string; node_type: "focus" | "root" | "class"; child_count: number }>;
  /** A subclass edge runs from parent to child, as the API sends it. */
  edges: Array<{ id: string; source: string; target: string; edge_type: string; label: string | null }>;
}

export function createDemoEditor(nodes = buildDemoHierarchy(), items = buildDemoItems()): DemoEditor {
  const byIri = new Map(nodes.map((node) => [node.iri, node]));
  const parentsOf = (node: FixtureNode, side: DemoSide) => node[side];
  const childrenOf = (parent: string | null, side: DemoSide) => nodes.filter((node) => {
    const parents = parentsOf(node, side);
    return node.kind === "class" && parents !== null && (parent === null ? parents.length === 0 : parents.includes(parent));
  });
  const label = (iri: string) => byIri.get(iri)?.label ?? local(iri);

  const ancestorsOf = (iri: string, side: DemoSide) => {
    const found: string[] = [];
    const walk = (current: string) => {
      for (const parent of byIri.get(current)?.[side] ?? []) {
        if (found.includes(parent)) continue;
        found.push(parent);
        walk(parent);
      }
    };
    walk(iri);
    return found;
  };
  /** Class-to-class links one side holds: the fixture's link changes, each on the side that has it. */
  const linksOf = (iri: string, side: DemoSide) => items.flatMap((item) => {
    const term = side === "head" ? item.after : item.before;
    if (item.entity.iri !== iri || !/^edge_/.test(item.change_type) || !term || !byIri.has(term.value)) return [];
    return [{ target: term.value, seeAlso: item.property === PROPERTY.seeAlso }];
  });

  return {
    nodes,
    label,
    ancestors: (iri, side) => ancestorsOf(iri, side).map((ancestor) => (
      { iri: ancestor, label: label(ancestor), child_count: childrenOf(ancestor, side).length })),
    graph(iri, side) {
      const focus = byIri.get(iri);
      if (!focus || focus.kind !== "class" || !parentsOf(focus, side)) return null;
      const links = linksOf(iri, side);
      const ids = new Set([iri, ...ancestorsOf(iri, side), ...childrenOf(iri, side).map((child) => child.iri), ...links.map(({ target }) => target)]);
      const edges: DemoGraph["edges"] = [];
      for (const id of ids) {
        for (const parent of byIri.get(id)?.[side] ?? []) {
          if (ids.has(parent) && (id === iri || !links.some(({ target }) => target === id))) {
            edges.push({ id: `subClassOf:${parent}:${id}`, source: parent, target: id, edge_type: "subClassOf", label: null });
          }
        }
      }
      for (const { target, seeAlso } of links) {
        edges.push({ id: `${seeAlso ? "seeAlso" : "related"}:${iri}:${target}`, source: iri, target, edge_type: seeAlso ? "seeAlso" : PROPERTY.related, label: seeAlso ? null : "related" });
      }
      return {
        focus_iri: iri,
        focus_label: focus.label,
        nodes: [...ids].map((id) => ({
          id, iri: id, label: label(id),
          node_type: id === iri ? "focus" : (byIri.get(id)?.[side]?.length ?? 0) === 0 ? "root" : "class",
          child_count: childrenOf(id, side).length,
        })),
        edges,
      };
    },
    children: (parent, side) => childrenOf(parent, side)
      .map((node) => ({ iri: node.iri, label: node.label, child_count: childrenOf(node.iri, side).length }))
      .sort((left, right) => left.label.localeCompare(right.label)),
    classDetail(iri, side) {
      const node = byIri.get(iri);
      const parents = node && parentsOf(node, side);
      if (!node || !parents) return null;
      // A base-side label is the node's own unless a change says the base read differently.
      const renamed = items.some((item) => item.entity.iri === iri && item.property === PROPERTY.label
        && item.before?.language === "en" && item.change_type !== "label_added");
      const added = items.some((item) => item.entity.iri === iri && item.change_type === "entity_added");
      const labels = sideValues(items, iri, PROPERTY.label, side, renamed || added ? [] : [{ value: node.label, lang: "en" }]);
      const seedDefinition = BASE_DEFINITIONS[local(iri)];
      const annotation = (property: string, seed: Literal[] = []) => {
        const values = sideValues(items, iri, property, side, seed);
        return values.length ? [{ property_iri: property, property_label: PROPERTY_LABELS[property] ?? local(property), values }] : [];
      };
      return {
        iri,
        labels,
        comments: [],
        deprecated: false,
        parent_iris: parents,
        parent_labels: Object.fromEntries(parents.map((parent) => [parent, label(parent)])),
        equivalent_iris: [],
        disjoint_iris: [],
        child_count: childrenOf(iri, side).length,
        instance_count: 0,
        is_defined: true,
        annotations: [
          ...annotation(PROPERTY.definition, seedDefinition ? [{ value: seedDefinition, lang: "en" }] : []),
          ...annotation(PROPERTY.altLabel),
          ...annotation(PROPERTY.seeAlso),
          ...annotation(PROPERTY.related),
        ],
      };
    },
  };
}
