import { needsRenewal, type CompareItem } from "@/lib/api/compare";
import type { EntityTreeNode, ReviewRowInfo } from "@/lib/ontology/types";

export const isUndecided = (item: CompareItem) => !item.decision || item.decision.decision === "pending" || needsRenewal(item.decision);

/** Individuals in the order the review list shows them: by label, each one's changes in the API's order. */
export function orderIndividualChanges(items: readonly CompareItem[]): CompareItem[] {
  const name = (item: CompareItem) => item.entity.label ?? item.entity.iri;
  return items
    .map((item, index) => ({ item, index }))
    .sort((left, right) => name(left.item).localeCompare(name(right.item)) || left.item.entity.iri.localeCompare(right.item.entity.iri) || left.index - right.index)
    .map(({ item }) => item);
}

/**
 * Previous and Next among individuals. The API walks the class and property
 * hierarchies only; individuals have none, so the list the tab already holds
 * is walked here. Undecided changes unless the filters name a decision; an
 * anchor from another tab starts at the edge.
 */
export function stepIndividualChange(
  items: readonly CompareItem[], direction: "next" | "prev", after: string | undefined, anyDecision: boolean,
): CompareItem | null {
  const ordered = orderIndividualChanges(items);
  const wanted = (item: CompareItem) => anyDecision || isUndecided(item);
  const anchor = after ? ordered.findIndex(({ change_id }) => change_id === after) : -1;
  if (direction === "next") return ordered.slice(anchor + 1).find(wanted) ?? null;
  return ordered.slice(0, anchor < 0 ? ordered.length : anchor).reverse().find(wanted) ?? null;
}

/** One row per changed individual, with the counts and decision split a class or property row carries. */
export function individualRows(items: readonly CompareItem[]): EntityTreeNode[] {
  const rows = new Map<string, EntityTreeNode & { review: ReviewRowInfo }>();
  for (const item of items) {
    let row = rows.get(item.entity.iri);
    if (!row) {
      row = {
        iri: item.entity.iri, label: item.entity.label ?? item.entity.iri, children: [], isExpanded: false, isLoading: false,
        hasChildren: false, entityType: "individual",
        review: { status: "changed", ghost: false, movedFrom: [], movedTo: [], matching: 0, undecided: 0, selfMatching: 0, selfUndecided: 0, accepted: 0, rejected: 0, ai: false },
      };
      rows.set(item.entity.iri, row);
    }
    const info = row.review;
    if (item.change_type === "entity_added") info.status = "added";
    if (item.change_type === "entity_removed") { info.status = "removed"; info.ghost = true; }
    info.matching += 1;
    info.selfMatching += 1;
    if (isUndecided(item)) { info.undecided += 1; info.selfUndecided += 1; }
    else if (item.decision?.decision === "accepted") info.accepted = (info.accepted ?? 0) + 1;
    else info.rejected = (info.rejected ?? 0) + 1;
    if (item.origin !== "human") info.ai = true;
  }
  return [...rows.values()].sort((left, right) => left.label.localeCompare(right.label));
}
