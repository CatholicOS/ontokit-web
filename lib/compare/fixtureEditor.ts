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
}

export function createDemoEditor(nodes = buildDemoHierarchy(), items = buildDemoItems()): DemoEditor {
  const byIri = new Map(nodes.map((node) => [node.iri, node]));
  const parentsOf = (node: FixtureNode, side: DemoSide) => node[side];
  const childrenOf = (parent: string | null, side: DemoSide) => nodes.filter((node) => {
    const parents = parentsOf(node, side);
    return node.kind === "class" && parents !== null && (parent === null ? parents.length === 0 : parents.includes(parent));
  });
  const label = (iri: string) => byIri.get(iri)?.label ?? local(iri);

  return {
    nodes,
    label,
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
