import type { CompareChangeType, CompareFilters, CompareItem, CompareOrigin, CompareDecisionFilter, CompareEntityType } from "@/lib/api/compare";

export const CHANGE_TYPE_LABELS: Record<CompareChangeType, string> = {
  entity_added: "Entity added",
  entity_removed: "Entity removed",
  label_added: "Label added",
  label_changed: "Label changed",
  label_removed: "Label removed",
  definition_added: "Definition added",
  definition_changed: "Definition changed",
  definition_removed: "Definition removed",
  annotation_added: "Annotation added",
  annotation_changed: "Annotation changed",
  annotation_removed: "Annotation removed",
  parent_added: "Parent added",
  parent_removed: "Parent removed",
  edge_added: "Edge added",
  edge_removed: "Edge removed",
  axiom_added: "Axiom added",
  axiom_removed: "Axiom removed",
};

export const ORIGIN_FILTER_LABELS: Record<CompareOrigin, string> = { human: "Human", ai: "AI", ai_edited: "AI edited" };
export const ENTITY_TYPE_FILTER_LABELS: Record<CompareEntityType, string> = {
  class: "Classes",
  object_property: "Object properties",
  datatype_property: "Datatype properties",
  annotation_property: "Annotation properties",
  property: "Properties",
  individual: "Individuals",
};
export const DECISION_FILTER_LABELS: Record<CompareDecisionFilter, string> = { undecided: "Undecided", pending: "Pending", accepted: "Accepted", rejected: "Rejected" };

const PREFIXES: Array<[string, string]> = [
  ["http://www.w3.org/2000/01/rdf-schema#", "rdfs:"],
  ["http://www.w3.org/1999/02/22-rdf-syntax-ns#", "rdf:"],
  ["http://www.w3.org/2002/07/owl#", "owl:"],
  ["http://www.w3.org/2004/02/skos/core#", "skos:"],
  ["http://purl.org/dc/terms/", "dcterms:"],
];

export function shortIri(iri: string) {
  for (const [namespace, prefix] of PREFIXES) {
    if (iri.startsWith(namespace)) return `${prefix}${iri.slice(namespace.length)}`;
  }
  const split = Math.max(iri.lastIndexOf("#"), iri.lastIndexOf("/"));
  return split > 0 && split < iri.length - 1 ? iri.slice(split + 1) : iri;
}

const displayNames = typeof Intl !== "undefined" && "DisplayNames" in Intl
  ? new Intl.DisplayNames(["en"], { type: "language" })
  : undefined;

export function languageName(tag: string) {
  try {
    const name = displayNames?.of(tag);
    return name && name !== tag ? name : tag;
  } catch {
    return tag;
  }
}

export function changeTarget(item: CompareItem) {
  return item.change_type.split("_")[0];
}

/** Reviewers may rewrite proposed literal values; IRIs and structural changes are accept-or-reject only. */
export function isEditable(item: CompareItem) {
  return item.after?.kind === "literal"
    && /^(label|definition|annotation)_(added|changed)$/.test(item.change_type);
}

export function canRevise(item: CompareItem) {
  return isEditable(item);
}

/** Plain-language scope for bulk actions, e.g. "Spanish, label added changes from AI". */
export function describeFilters(filters: Required<CompareFilters>) {
  const parts: string[] = [];
  if (filters.language.length) parts.push(filters.language.map(languageName).join(" or "));
  if (filters.change_type.length) parts.push(filters.change_type.map((type) => CHANGE_TYPE_LABELS[type].toLowerCase()).join(" or "));
  if (filters.entity_type.length) parts.push(`on ${filters.entity_type.map((type) => (ENTITY_TYPE_FILTER_LABELS[type] ?? type).toLowerCase()).join(" or ")}`);
  if (filters.origin.length) parts.push(`from ${filters.origin.map((origin) => ORIGIN_FILTER_LABELS[origin]).join(" or ")}`);
  if (filters.decision.length) parts.push(`now ${filters.decision.map((decision) => DECISION_FILTER_LABELS[decision].toLowerCase()).join(" or ")}`);
  return parts.join(", ");
}

export function changeControlLabel(item: CompareItem) {
  const details = [
    CHANGE_TYPE_LABELS[item.change_type],
    item.language ? languageName(item.language) : null,
    item.property ? shortIri(item.property) : null,
  ].filter(Boolean).join(", ");
  return `${details} on ${item.entity.label || shortIri(item.entity.iri)}`;
}

export function changeSummary(item: CompareItem) {
  const label = item.entity.label ?? shortIri(item.entity.iri);
  const language = item.language ? ` (${languageName(item.language)})` : "";
  return `${CHANGE_TYPE_LABELS[item.change_type]}${language} on ${label}`;
}

export function countLabel(count: number, singular: string, plural = `${singular}s`) {
  return `${count.toLocaleString("en-US")} ${count === 1 ? singular : plural}`;
}

/** Sentence-case words for an API entity type such as `object_property`. */
export function entityTypeLabel(type: string | null | undefined): string {
  const words = (type ?? "").replaceAll("_", " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : "";
}
