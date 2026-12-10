import type { CompareChangeType, CompareItem, CompareOrigin, CompareDecisionFilter, CompareEntityType, NormalizedCompareFilters } from "@/lib/api/compare";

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
export const DECISION_FILTER_LABELS: Record<CompareDecisionFilter, string> = { undecided: "Undecided", pending: "Pending", accepted: "Accepted", rejected: "Rejected", needs_renewal: "Needs renewal" };

const PREFIXES: Array<[string, string]> = [
  ["http://www.w3.org/2000/01/rdf-schema#", "rdfs:"],
  ["http://www.w3.org/1999/02/22-rdf-syntax-ns#", "rdf:"],
  ["http://www.w3.org/2002/07/owl#", "owl:"],
  ["http://www.w3.org/2004/02/skos/core#", "skos:"],
  ["http://www.w3.org/2001/XMLSchema#", "xsd:"],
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
export function describeFilters(filters: NormalizedCompareFilters) {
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

export function nameList(labels: string[]) {
  const unique = [...new Set(labels)];
  const shown = unique.slice(0, 3).join(", ");
  return unique.length > 3 ? `${shown}, and ${countLabel(unique.length - 3, "other")}` : shown;
}

/** The words a decision confirmation shows, using the API's preview to count review decisions. */
export function confirmationCopy(confirmation: {
  kind: "single" | "bulk";
  item?: CompareItem;
  decision: "accepted" | "rejected" | "pending";
  preview: import("@/lib/api/compare").DecisionPreview;
  scope?: string;
  overwrite: boolean;
  filters?: { subtree?: string };
  again?: "refs_moved" | "count_changed" | "closure_changed";
  moveDelta?: number;
  moveClosureIds?: string[] | null;
  orphan?: { policy: "reject_descendants" | "reparent" | "leave_undecided" };
}, { closure: withClosure = true }: { /** False where the caller states the dependent changes in its own words. */ closure?: boolean } = {}) {
  const { decision, preview, moveClosureIds } = confirmation;
  const verb = decision === "accepted" ? "Accept" : decision === "rejected" ? "Reject" : "Clear decisions on";
  // Counts are decisions: a move's parent changes count once (moveDelta is zero or negative).
  // The API's `will_change` already includes the closure, so the direct part is what is left.
  const selected = Math.max(0, preview.will_change - preview.closure.length);
  const direct = Math.max(selected ? 1 : 0, selected + (confirmation.moveDelta ?? 0));
  const linkedChanges = moveClosureIds?.length
    ? preview.closure.filter(({ change_id }) => !moveClosureIds.includes(change_id))
    : preview.closure;
  const total = direct + linkedChanges.length;
  const changes = moveClosureIds === null ? "changes" : countLabel(total, "change");
  const lines: string[] = [];
  if (confirmation.again === "refs_moved") lines.push("The draft changed after you confirmed. Check the counts, then confirm again.");
  else if (confirmation.again) lines.push("The counts changed after you confirmed. Check them, then confirm again.");
  if (confirmation.kind === "bulk") {
    lines.push(confirmation.scope ? `Covers ${countLabel(direct, "change")} matching ${confirmation.scope}.` : `Covers ${countLabel(direct, "change")}.`);
  }
  if (moveClosureIds === null) lines.push("Could not verify the number of changes in this parent move.");
  else if (linkedChanges.length && withClosure) {
    const rejectingAddition = decision === "rejected" && confirmation.item?.change_type === "entity_added";
    const linked = countLabel(linkedChanges.length, rejectingAddition ? "dependent change" : "linked change");
    const also = decision === "accepted" ? "Also accepts" : decision === "rejected" ? "Also rejects" : "Also clears";
    lines.push(`${also} ${linked} on ${nameList(linkedChanges.map(({ label }) => label))}.`);
  }
  if (preview.reverses_rejections.length) lines.push(`Reverses your rejection of ${nameList(preview.reverses_rejections.map(({ label }) => label))}.`);
  if (preview.overrides_acceptances.length) lines.push(`Replaces ${countLabel(preview.overrides_acceptances.length, "acceptance")} you already made on those changes.`);
  if (confirmation.overwrite && decision !== "pending") lines.push(`Replaces ${countLabel(preview.will_overwrite, "earlier decision")}.`);
  else if (confirmation.kind === "bulk" && decision !== "pending") lines.push("Earlier decisions and edits stay as they are.");
  if (confirmation.orphan && preview.orphans?.length) {
    const left = countLabel(preview.orphans.length, "class", "classes");
    const does = confirmation.orphan.policy === "reject_descendants" ? "rejects them too"
      : confirmation.orphan.policy === "reparent" ? "moves each under its suggested parent"
      : "flags them “Needs parent”";
    lines.push(`Leaves ${left} without a parent. Your saved choice ${does}.`);
  }
  if (confirmation.filters?.subtree && preview.multi_parent_entities) {
    lines.push(`${countLabel(preview.multi_parent_entities, "class", "classes")} here also ${preview.multi_parent_entities === 1 ? "sits" : "sit"} under another parent.`);
  }
  return { title: `${verb} ${changes}?`, lines, confirmLabel: `${verb} ${changes}`, total };
}

/** Review's Graph view with a property or an individual in hand: the graph draws classes only, and says so. */
export function graphOffClassesMessage(kind: "property" | "individual", label: string | undefined) {
  const noun = kind === "property" ? "a property" : "an individual";
  return {
    title: "Graph draws classes",
    body: label
      ? `${label} is ${noun}, so it has no class graph. Its changes show beside this pane. Open Classes to draw a class.`
      : `Select ${noun} in the list to see its changes here, or open Classes to draw a class.`,
  };
}
