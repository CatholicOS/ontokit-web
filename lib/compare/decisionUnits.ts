import { MAX_COMPARE_PAGE_SIZE, needsRenewal, type CompareBackend, type CompareFilters, type CompareItem, type ComparePair, type PreviewClosureMember } from "@/lib/api/compare";

/**
 * One count rule for review: a moved class's parent changes are one decision.
 * The tree API already counts this way; the review bar and the graph get item
 * lists and item totals, so they pass through here to say the same numbers.
 */

export interface UnitCounts {
  total: number;
  accepted: number;
  rejected: number;
  undecided: number;
}

export const MOVE_CHANGE_TYPES = ["parent_added", "parent_removed"] as const;

type State = "accepted" | "rejected" | "undecided";

const stateOf = ({ decision }: CompareItem): State =>
  decision && !needsRenewal(decision) && (decision.decision === "accepted" || decision.decision === "rejected") ? decision.decision : "undecided";

const isMoveMember = (item: CompareItem) => item.change_type === "parent_added" || item.change_type === "parent_removed";

/** The parent changes of each entity that both gains and loses a parent. */
function moves(items: CompareItem[]): CompareItem[][] {
  const byEntity = new Map<string, CompareItem[]>();
  for (const item of items) {
    if (!isMoveMember(item)) continue;
    const group = byEntity.get(item.entity.iri);
    if (group) group.push(item);
    else byEntity.set(item.entity.iri, [item]);
  }
  return [...byEntity.values()].filter((group) =>
    group.some(({ change_type }) => change_type === "parent_added") && group.some(({ change_type }) => change_type === "parent_removed"));
}

/** Which closure members belong to the selected parent move. Preview members omit the change type. */
export async function loadMoveClosureIds(
  backend: CompareBackend, pair: ComparePair, item: CompareItem, closure: PreviewClosureMember[],
): Promise<string[] | null> {
  const iri = item.entity.iri;
  const closureIds = new Set(closure.filter((member) => member.iri === iri).map(({ change_id }) => change_id));
  if (!closureIds.size) return [];

  const { base, head, base_sha, head_sha } = pair;
  const parents: CompareItem[] = [];
  let cursor: string | undefined;
  try {
    do {
      const page = await backend.compare({ base, head, entity: [iri], change_type: [...MOVE_CHANGE_TYPES], limit: MAX_COMPARE_PAGE_SIZE, cursor });
      if (page.base_sha !== base_sha || page.head_sha !== head_sha) return null;
      parents.push(...page.items);
      cursor = page.next_cursor ?? undefined;
    } while (cursor);
  } catch {
    return null;
  }
  const group = moves(parents).find((members) => members.some(({ change_id }) => change_id === item.change_id));
  return group?.map(({ change_id }) => change_id).filter((id) => closureIds.has(id)) ?? [];
}

/** A move is decided when every member carries the same decision. */
function moveState(group: CompareItem[]): State {
  const first = stateOf(group[0]);
  return group.every((item) => stateOf(item) === first) ? first : "undecided";
}

/** What to add to item counts so they count decisions. `items` may hold any changes. */
export function moveAdjustment(items: CompareItem[]): UnitCounts {
  const delta: UnitCounts = { total: 0, accepted: 0, rejected: 0, undecided: 0 };
  for (const group of moves(items)) {
    delta.total -= group.length - 1;
    for (const item of group) delta[stateOf(item)] -= 1;
    delta[moveState(group)] += 1;
  }
  return delta;
}

/** Decision counts for a list of changes. */
export function unitCounts(items: CompareItem[]): UnitCounts {
  const counts: UnitCounts = { total: items.length, accepted: 0, rejected: 0, undecided: 0 };
  for (const item of items) counts[stateOf(item)] += 1;
  const delta = moveAdjustment(items);
  return {
    total: counts.total + delta.total,
    accepted: counts.accepted + delta.accepted,
    rejected: counts.rejected + delta.rejected,
    undecided: counts.undecided + delta.undecided,
  };
}

const NO_MOVES: UnitCounts = { total: 0, accepted: 0, rejected: 0, undecided: 0 };
const MOVE_PAGE = 500;
const MAX_MOVE_PAGES = 20;

/**
 * Read the parent changes a scope holds and say how its item counts differ
 * from its decision counts. A scope that filters parent changes out, or keeps
 * only one kind, needs no read.
 */
export async function loadMoveAdjustment(backend: CompareBackend, pair: { base: string; head: string }, filters: CompareFilters = {}): Promise<UnitCounts> {
  const asked = filters.change_type ?? [];
  const types = asked.length ? MOVE_CHANGE_TYPES.filter((type) => asked.includes(type)) : [...MOVE_CHANGE_TYPES];
  if (types.length < 2) return NO_MOVES;
  const items: CompareItem[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_MOVE_PAGES; page += 1) {
    const response = await backend.compare({ ...filters, ...pair, change_type: [...types], limit: MOVE_PAGE, cursor });
    items.push(...response.items);
    cursor = response.next_cursor ?? undefined;
    if (!cursor) break;
  }
  return moveAdjustment(items);
}
