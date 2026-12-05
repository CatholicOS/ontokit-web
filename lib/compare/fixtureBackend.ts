import {
  COMPARE_CHANGE_TYPES,
  COMPARE_PAGE_SIZE,
  MAX_COMPARE_PAGE_SIZE,
  MAX_DECISION_BATCH,
  NEEDS_RENEWAL,
  needsRenewal,
  normalizeCompareFilters,
  validateMarks,
  validateRevisionRequest,
  type ApplyLeftOutReason,
  type CompareBackend,
  type CompareDecision,
  type CompareDecisionState,
  type CompareItem,
  type CompareResponse,
  type ComparePair,
  type ComparePullRequestRef,
  type CompareRefs,
  type CompareTreeKind,
  type CompareTreeNode,
  type DecisionCounts,
  type DecisionMark,
  type DecisionPreview,
  type DecisionPreviewRequest,
  type DecisionResult,
  type DecisionWriteOptions,
  type NormalizedCompareFilters,
  type Orphan,
  type OrphanCascade,
  type PreviewClosureMember,
  type StoredDecision,
} from "@/lib/api/compare";
import { ApiError } from "@/lib/api/client";
import { changeId, fixtureFingerprint } from "./changeId";
import { isEditable, shortIri } from "./format";
import {
  COMPARE_DEMO_BASE,
  COMPARE_DEMO_HEAD,
  COMPARE_DEMO_LARGE_PROJECT_ID,
  COMPARE_DEMO_ORPHANS_PROJECT_ID,
  COMPARE_DEMO_PROJECT_ID,
  buildDemoHierarchy,
  buildDemoItems,
  buildLargeItems,
  buildOrphanDemoHierarchy,
  buildOrphanDemoItems,
  demoRevisionFor,
  type FixtureNode,
} from "./fixtures";

/**
 * In-memory stand-in for the compare API, used by the dev demo projects and the
 * web tests. It implements the review contracts the plan states, so it doubles
 * as their executable spec: stable change IDs, filter semantics (entity and
 * subtree included), cursor paging, the pruned tree with roll-up counts, review
 * order, decision preview with dependency and move closure, the undecided-only
 * bulk default with its overwrite guard, per-change decision state, supersede on
 * revise, a 409 when a caller writes against refs that moved, and the orphan
 * policies: a write that would leave a class without a parent answers 409
 * `orphans_need_decision` until the caller names what happens to it.
 */

interface Options {
  items: CompareItem[];
  /** Parents on both sides. Omit to derive a hierarchy from the items' parent changes. */
  hierarchy?: FixtureNode[];
  base?: string;
  head?: string;
  latencyMs?: number;
}

export interface FixtureBackend extends CompareBackend {
  requestRevision: NonNullable<CompareBackend["requestRevision"]>;
  /** Test hook: commit a new value for one change to the head outside revise, as another editor would. */
  editHead(changeId: string, value: string): CompareItem;
  /** Test hook: the next `reparent` write fails as a draft write would (503), storing nothing. */
  failNextReparent(): void;
}

type Mark = StoredDecision & { fingerprint: string };
type Viewed = CompareItem;

const SUBCLASS_OF = "http://www.w3.org/2000/01/rdf-schema#subClassOf";
const CHANGE_ORDER = new Map(COMPARE_CHANGE_TYPES.map((type, index) => [type, index]));
const GHOST = "ghost:";

function apiError(status: number, detail: unknown) {
  return new ApiError(status, "", JSON.stringify({ detail }));
}

function badRequest(message: string) {
  return apiError(422, message);
}

function kindOf(type: string | null): FixtureNode["kind"] {
  if (type === "individual") return "individual";
  return type?.includes("property") ? "property" : "class";
}

/** Without an explicit hierarchy, place entities by the parent changes the items carry. */
function deriveHierarchy(items: CompareItem[]): FixtureNode[] {
  const nodes = new Map<string, FixtureNode>();
  const node = (iri: string, label: string, kind: FixtureNode["kind"]) => {
    let found = nodes.get(iri);
    if (!found) {
      found = { iri, label, kind, base: [], head: [] };
      nodes.set(iri, found);
    }
    return found;
  };
  for (const item of items) {
    if (item.entity.type === null) continue;
    const own = node(item.entity.iri, item.entity.label || shortIri(item.entity.iri), kindOf(item.entity.type));
    own.label = item.entity.label || own.label;
    if (item.change_type === "entity_added") own.base = null;
    if (item.change_type === "entity_removed") own.head = null;
  }
  for (const item of items) {
    const own = nodes.get(item.entity.iri);
    if (!own) continue;
    const parent = item.change_type === "parent_added" ? item.after?.value : item.change_type === "parent_removed" ? item.before?.value : undefined;
    if (!parent) continue;
    node(parent, shortIri(parent), own.kind);
    const side = item.change_type === "parent_added" ? own.head : own.base;
    if (side && !side.includes(parent)) side.push(parent);
  }
  return [...nodes.values()];
}

export function createFixtureBackend({ items, hierarchy, base = COMPARE_DEMO_BASE, head = COMPARE_DEMO_HEAD, latencyMs = 0 }: Options): FixtureBackend {
  let dataset = [...items].sort((left, right) =>
    (left.entity.label ?? left.entity.iri).localeCompare(right.entity.label ?? right.entity.iri)
      || left.entity.iri.localeCompare(right.entity.iri)
      || (CHANGE_ORDER.get(left.change_type) ?? 0) - (CHANGE_ORDER.get(right.change_type) ?? 0)
      || (left.language ?? "").localeCompare(right.language ?? ""));
  const nodes = new Map((hierarchy ?? deriveHierarchy(items)).map((node) => [node.iri, { ...node, base: node.base && [...node.base], head: node.head && [...node.head] }]));
  const marks = new Map<string, Mark>();
  /** Classes a `leave_undecided` write flagged; the flag shows only while the class still lacks a parent. */
  const flagged = new Set<string>();
  let reparentFails = false;
  let headRevision = 1;
  let revisionRound = 0;
  let openPullRequest: (ComparePullRequestRef & { applied: number; commit_sha: string }) | undefined;
  const baseSha = "b".repeat(40);
  const headSha = () => headRevision.toString(16).padStart(40, "a");

  const wait = <T>(value: () => T) => new Promise<T>((resolve, reject) => {
    setTimeout(() => {
      try { resolve(value()); } catch (error) { reject(error); }
    }, latencyMs);
  });

  // ---- Hierarchy and placement (KTD3) -------------------------------------

  interface Structure {
    byId: Map<string, CompareItem>;
    byEntity: Map<string, CompareItem[]>;
    dependents: Map<string, CompareItem[]>;
    /** Both parent changes of every move; they sit on the moved-from ghost. */
    moveIds: Set<string>;
    oldParents: Map<string, string[]>;
    children: Map<string, string[]>;
  }
  let structureFor: CompareItem[] | undefined;
  let cached: Structure;

  const depsOf = (item: CompareItem) => item.depends_on_ids ?? (item.depends_on ? [item.depends_on] : []);
  const labelOf = (key: string) => nodes.get(key.replace(GHOST, ""))?.label ?? shortIri(key.replace(GHOST, ""));

  function structure(): Structure {
    if (structureFor === dataset) return cached;
    const byId = new Map<string, CompareItem>();
    const byEntity = new Map<string, CompareItem[]>();
    const dependents = new Map<string, CompareItem[]>();
    for (const item of dataset) {
      byId.set(item.change_id, item);
      const own = byEntity.get(item.entity.iri);
      if (own) own.push(item); else byEntity.set(item.entity.iri, [item]);
      for (const dependency of depsOf(item)) {
        const list = dependents.get(dependency);
        if (list) list.push(item); else dependents.set(dependency, [item]);
      }
    }
    const moveIds = new Set<string>();
    const oldParents = new Map<string, string[]>();
    for (const [iri, own] of byEntity) {
      const removed = own.filter((item) => item.change_type === "parent_removed");
      const added = own.filter((item) => item.change_type === "parent_added");
      if (!removed.length || !added.length || nodes.get(iri)?.base === null || nodes.get(iri)?.head === null) continue;
      for (const item of [...removed, ...added]) moveIds.add(item.change_id);
      oldParents.set(iri, removed.flatMap((item) => item.before ? [item.before.value] : []));
    }
    const children = new Map<string, string[]>();
    const place = (parent: string, key: string) => {
      const list = children.get(parent);
      if (list) list.push(key); else children.set(parent, [key]);
    };
    for (const node of nodes.values()) {
      if (node.kind === "individual") continue;
      const parents = node.head ?? node.base ?? [];
      if (!parents.length) place(`root:${node.kind}`, node.iri);
      for (const parent of parents) place(parent, node.iri);
      for (const parent of oldParents.get(node.iri) ?? []) place(parent, `${GHOST}${node.iri}`);
    }
    for (const list of children.values()) list.sort((left, right) => labelOf(left).localeCompare(labelOf(right)) || left.localeCompare(right));
    structureFor = dataset;
    cached = { byId, byEntity, dependents, moveIds, oldParents, children };
    return cached;
  }

  /** The tree node a change counts on: the moved-from ghost for a move's parent changes, else its entity. */
  const nodeKey = (item: CompareItem) => structure().moveIds.has(item.change_id) ? `${GHOST}${item.entity.iri}` : item.entity.iri;

  /** A node and its distinct descendants; the visited set ends cycles and counts shared children once. */
  function descendants(key: string) {
    const seen = new Set<string>([key]);
    const stack = [key];
    while (stack.length) {
      for (const child of structure().children.get(stack.pop()!) ?? []) {
        if (!seen.has(child)) { seen.add(child); stack.push(child); }
      }
    }
    return seen;
  }

  function kindParam(kind: CompareTreeKind | undefined): CompareTreeKind {
    if (kind !== undefined && kind !== "class" && kind !== "property") throw badRequest("Unknown kind.");
    return kind ?? "class";
  }

  // ---- Marks, state, and filters ------------------------------------------

  /** KTD7: for each added class a change depends on, the IDs of every change on that class. */
  function fingerprint(item: CompareItem) {
    const { byId, byEntity } = structure();
    return JSON.stringify(depsOf(item).map((dependency) => {
      const added = byId.get(dependency);
      return added ? (byEntity.get(added.entity.iri) ?? []).map(({ change_id }) => change_id).sort() : null;
    }));
  }

  function stateOf(mark: Mark): CompareDecisionState {
    if (mark.superseded_by) return "superseded";
    const item = structure().byId.get(mark.change_id);
    return item && fingerprint(item) === mark.fingerprint ? "current" : "stale";
  }

  function view(entry: CompareItem): Viewed {
    const mark = marks.get(entry.change_id);
    const replaced = [...supersededBy.get(entry.change_id) ?? []][0];
    const supersedes = replaced ? { change_id: replaced.change_id, decision: replaced.decision, edited_value: replaced.edited_value } : undefined;
    const flag = needsParent(entry.entity.iri) ? { needs_parent: true } : {};
    if (!mark) return supersedes || flag.needs_parent ? { ...entry, ...(supersedes ? { supersedes } : {}), ...flag } : entry;
    const { decision, edited_value, comment, user_id, updated_at } = mark;
    return { ...entry, ...(supersedes ? { supersedes } : {}), ...flag, decision: { decision, edited_value, comment, user_id, updated_at, state: stateOf(mark) } };
  }
  const supersededBy = new Map<string, Set<Mark>>();

  // ---- Orphans: classes a decision leaves without a parent ----------------

  const rejectedNow = (id: string) => {
    const mark = marks.get(id);
    return !!mark && mark.decision === "rejected" && !mark.superseded_by;
  };
  const acceptedNow = (id: string) => {
    const mark = marks.get(id);
    return !!mark && mark.decision === "accepted" && !mark.superseded_by;
  };
  const declarationOf = (iri: string) => structure().byEntity.get(iri)?.find((item) => item.change_type === "entity_added");
  const linkOf = (iri: string, parent: string) =>
    structure().byEntity.get(iri)?.find((item) => item.change_type === "parent_added" && item.after?.value === parent);

  /**
   * The parents a class keeps. `rejected` says which changes count as rejected.
   * With `accepted`, a draft link counts only once it is accepted: the rule for
   * what would reach the pull request.
   */
  function survivingParents(iri: string, rejected: (id: string) => boolean, accepted?: (id: string) => boolean) {
    return (nodes.get(iri)?.head ?? []).filter((parent) => {
      const target = nodes.get(parent);
      if (!target || target.head === null) return false;
      const declared = declarationOf(parent);
      if (declared && rejected(declared.change_id)) return false;
      const link = linkOf(iri, parent);
      if (!link) return true;
      return accepted ? accepted(link.change_id) : !rejected(link.change_id);
    });
  }

  /** A flag stands while the class is still in the draft, undismissed, and without a parent. */
  function needsParent(iri: string) {
    if (!flagged.has(iri)) return false;
    const declared = declarationOf(iri);
    return !(declared && rejectedNow(declared.change_id)) && survivingParents(iri, rejectedNow).length === 0;
  }

  function classDescendants(iri: string) {
    const seen = descendants(iri);
    seen.delete(iri);
    return [...seen].filter((key) => !key.startsWith(GHOST));
  }

  /** Classes the planned write would strand. An accept strands a class whose every parent was rejected away. */
  function orphansOf(decision: CompareDecision, planned: Viewed[]): Orphan[] {
    if (decision === "pending") return [];
    const ids = new Set(planned.map(({ change_id }) => change_id));
    const rejected = (id: string) => (decision === "rejected" && ids.has(id)) || (rejectedNow(id) && !(decision === "accepted" && ids.has(id)));
    const accepted = (id: string) => (decision === "accepted" && ids.has(id)) || (acceptedNow(id) && !ids.has(id));
    const gone = (iri: string) => {
      const declared = declarationOf(iri);
      return !!declared && rejected(declared.change_id);
    };
    const found: string[] = [];
    if (decision === "rejected") {
      for (const node of nodes.values()) {
        if (node.kind !== "class" || !node.head?.length || gone(node.iri)) continue;
        // As the API: a class is stranded when its parent class goes, or when its own last parent link is rejected.
        // Rejecting a move as a unit restores the base placement, so the class keeps a parent.
        const restored = (structure().byEntity.get(node.iri) ?? []).some((item) =>
          item.change_type === "parent_removed" && rejected(item.change_id) && !!item.before && !gone(item.before.value));
        if (restored) continue;
        if (survivingParents(node.iri, rejectedNow).length > 0 && survivingParents(node.iri, rejected).length === 0) found.push(node.iri);
      }
    } else {
      for (const iri of new Set(planned.map(({ entity }) => entity.iri))) {
        const node = nodes.get(iri);
        if (node?.kind !== "class" || !node.head?.length || gone(iri)) continue;
        // Only a rejected parent class strands an accepted class; a link that waits for its own decision does not.
        if (node.head.every((parent) => gone(parent)) && survivingParents(iri, rejected, accepted).length === 0) found.push(iri);
      }
    }
    return found.sort((left, right) => labelOf(left).localeCompare(labelOf(right))).map((iri): Orphan => {
      const node = nodes.get(iri)!;
      const suggestions = new Map<string, Orphan["suggested_parents"][number]>();
      const offer = (parent: string, reason: string) => {
        const target = nodes.get(parent);
        if (!target || target.head === null || parent === iri || suggestions.has(parent) || gone(parent)) return;
        suggestions.set(parent, { iri: parent, label: target.label, reason });
      };
      for (const lost of [...(node.head ?? [])].sort()) {
        const link = linkOf(iri, lost);
        if (!gone(lost) && !(link && rejected(link.change_id))) continue;
        for (const above of [...(nodes.get(lost)?.head ?? [])].sort()) offer(above, "parent of the rejected class");
      }
      for (const parent of [...(node.base ?? [])].sort()) offer(parent, "parent in the base ontology");
      return {
        iri, label: node.label,
        change_ids: (structure().byEntity.get(iri) ?? []).map(({ change_id }) => change_id),
        added_in_draft: node.base === null,
        descendant_count: classDescendants(iri).length,
        surviving_parents: [],
        suggested_parents: [...suggestions.values()],
      };
    });
  }

  /** The changes `reject_descendants` would add to a planned rejection, and the decisions among them it would overturn. */
  function cascadeItems(orphans: Orphan[], planned: Viewed[]) {
    const taken = new Set(planned.map(({ change_id }) => change_id));
    const found: CompareItem[] = [];
    for (const orphan of orphans) {
      if (!orphan.added_in_draft) continue;
      for (const iri of [orphan.iri, ...classDescendants(orphan.iri).filter((inner) => nodes.get(inner)?.base === null)]) {
        for (const item of structure().byEntity.get(iri) ?? []) {
          if (taken.has(item.change_id) || rejectedNow(item.change_id)) continue;
          taken.add(item.change_id);
          found.push(item);
        }
      }
    }
    return found;
  }
  function cascadeOf(decision: CompareDecision, orphans: Orphan[], planned: Viewed[]): OrphanCascade | undefined {
    // As the API: no cascade for an acceptance, or when an orphan is a class the ontology already holds.
    if (decision !== "rejected" || !orphans.length || orphans.some((orphan) => !orphan.added_in_draft)) return undefined;
    const items = cascadeItems(orphans, planned);
    return { changes: items.length, will_overwrite: { accepted: items.filter((item) => acceptedNow(item.change_id)).length, rejected: 0 } };
  }

  const orphanConflict = (orphans: Orphan[], cascade?: OrphanCascade) => apiError(409, { code: "orphans_need_decision", orphans, ...(cascade ? { cascade } : {}) });
  const invalidParent = (message: string) => apiError(422, { code: "invalid_orphan_parent", message });

  /**
   * Carry out the caller's policy for the orphans a planned write leaves. Returns the extra
   * marks to store with the write and, for `reparent`, a step that commits the new links.
   */
  function resolveOrphans(decision: CompareDecision, planned: Viewed[], options: DecisionWriteOptions | undefined) {
    const orphans = orphansOf(decision, planned);
    const none = { extra: [] as DecisionMark[], commit: undefined as (() => number) | undefined };
    if (options?.orphan_parent !== undefined && options.orphan_policy !== "reparent") throw badRequest("orphan_parent needs orphan_policy reparent.");
    if (!orphans.length) return none;
    const policy = options?.orphan_policy;
    if (!policy || (decision === "accepted" && policy !== "reparent")) throw orphanConflict(orphans, cascadeOf(decision, orphans, planned));
    const taken = new Set(planned.map(({ change_id }) => change_id));
    const extra: DecisionMark[] = [];
    const add = (item: CompareItem | undefined, mark: CompareDecision) => {
      if (!item || taken.has(item.change_id)) return;
      taken.add(item.change_id);
      extra.push({ change_id: item.change_id, decision: mark });
    };
    if (policy === "reject_descendants") {
      const existing = orphans.filter((orphan) => !orphan.added_in_draft);
      if (existing.length) throw orphanConflict(existing);
      const cascade = cascadeItems(orphans, planned);
      // Overturning an acceptance the reviewer already made needs their say-so.
      const overturned = cascade.filter((item) => acceptedNow(item.change_id)).length;
      if (overturned && !options?.overwrite) throw apiError(409, {
        code: "count_mismatch", will_overwrite: 0,
        cascade: { changes: cascade.length, will_overwrite: { accepted: overturned, rejected: 0 } },
      });
      for (const item of cascade) add(item, "rejected");
      return { extra, commit: undefined };
    }
    if (policy === "leave_undecided") {
      for (const orphan of orphans) {
        for (const item of structure().byEntity.get(orphan.iri) ?? []) if (acceptedNow(item.change_id)) add(item, "pending");
      }
      return { extra, commit: () => { for (const orphan of orphans) flagged.add(orphan.iri); return 0; } };
    }
    const targets = orphans.map((orphan) => {
      const parent = options?.orphan_parent ?? orphan.suggested_parents[0]?.iri;
      if (!parent) throw invalidParent(`Choose a parent for ${orphan.label}.`);
      const target = nodes.get(parent);
      const declared = declarationOf(parent);
      if (!target || target.kind !== "class" || target.head === null || (declared && (rejectedNow(declared.change_id) || planned.some((entry) => decision === "rejected" && entry.change_id === declared.change_id)))) {
        throw invalidParent("The parent must be a class that stays in the ontology.");
      }
      if (parent === orphan.iri || classDescendants(orphan.iri).includes(parent)) throw invalidParent(`${target.label} sits under ${orphan.label}, so it cannot be its parent.`);
      return { orphan, parent };
    });
    if (reparentFails) {
      reparentFails = false;
      throw apiError(503, "The draft could not be reparented; try again");
    }
    for (const { orphan } of targets) if (orphan.added_in_draft) add(declarationOf(orphan.iri), "accepted");
    return {
      extra,
      commit: () => {
        // The new link is a human change on the draft, accepted as it lands.
        const links: CompareItem[] = [];
        for (const { orphan, parent } of targets) {
          const node = nodes.get(orphan.iri)!;
          const declared = declarationOf(orphan.iri);
          const existing = linkOf(orphan.iri, parent);
          if (existing) { links.push(existing); continue; }
          node.head = [...(node.head ?? []), parent];
          links.push({
            change_id: changeId(orphan.iri, "parent_added", SUBCLASS_OF, null, parent),
            entity: { iri: orphan.iri, type: "class", label: orphan.label },
            change_type: "parent_added", property: SUBCLASS_OF, language: null, before: null,
            after: { kind: "iri", value: parent, language: null, datatype: null },
            origin: "human", batch_id: null, decision: null,
            depends_on: declared?.change_id ?? null, ...(declared ? { depends_on_ids: [declared.change_id] } : {}),
          });
          flagged.delete(orphan.iri);
        }
        const known = new Set(dataset.map(({ change_id }) => change_id));
        dataset = [...dataset, ...links.filter(({ change_id }) => !known.has(change_id))];
        headRevision += 1;
        return store(links.map(({ change_id }) => ({ change_id, decision: "accepted" as const })));
      },
    };
  }

  /** Store a write with its orphan policy applied; a `reparent` moves the head and reports it. */
  function commit(changes: DecisionMark[], closureCount: number, resolved: ReturnType<typeof resolveOrphans>): DecisionResult {
    const updated = store([...changes, ...resolved.extra]);
    const before = headRevision;
    const links = resolved.commit?.() ?? 0;
    return {
      updated: updated + links,
      closure_applied: closureCount + resolved.extra.length + links,
      ...(headRevision !== before ? { head_sha: headSha() } : {}),
    };
  }

  const isUndecided = (entry: Viewed) => !entry.decision || entry.decision.decision === "pending";
  /** A decision counts only while its mark is current. */
  const holds = (entry: Viewed, decision: CompareDecision) => entry.decision?.decision === decision && !needsRenewal(entry.decision);

  function matcher(filters: NormalizedCompareFilters) {
    const subtree = filters.subtree === undefined ? undefined
      : nodes.has(filters.subtree) ? descendants(filters.subtree) : new Set<string>();
    return (entry: Viewed) => {
      const decision = entry.decision?.decision ?? "undecided";
      return (!filters.change_type.length || filters.change_type.includes(entry.change_type))
        && (!filters.language.length || filters.language.some((tag) => tag.toLowerCase() === entry.language))
        && (!filters.origin.length || filters.origin.includes(entry.origin))
        && (!filters.entity_type.length || (entry.entity.type !== null && filters.entity_type.includes(entry.entity.type)))
        && (!filters.entity.length || filters.entity.includes(entry.entity.iri))
        && (!subtree || subtree.has(nodeKey(entry)) || subtree.has(entry.entity.iri))
        && (!filters.decision.length || filters.decision.some((wanted) =>
          wanted === "undecided" ? isUndecided(entry)
            : wanted === NEEDS_RENEWAL ? needsRenewal(entry.decision) || !!entry.supersedes
            : wanted === decision));
    };
  }

  function checkRefs(refs: Pick<ComparePair, "base" | "head">) {
    if (refs.base !== base || refs.head !== head) throw apiError(404, "Unknown base or head.");
  }

  function checkPair(pair: ComparePair) {
    checkRefs(pair);
    if (!baseSha.startsWith(pair.base_sha) || !headSha().startsWith(pair.head_sha)) {
      throw apiError(409, {
        message: "The compared refs moved; reload the comparison before deciding.",
        base_sha: baseSha, head_sha: headSha(),
      });
    }
  }

  // ---- Decisions: selection, closure, preview, and write (KTD5, KTD6) -----

  interface Plan {
    selected: Viewed[];
    closure: Viewed[];
    willOverwrite: number;
  }

  function select(request: DecisionPreviewRequest): Viewed[] {
    const { byId } = structure();
    if (request.change_ids) {
      if (request.change_ids.length < 1 || request.change_ids.length > MAX_DECISION_BATCH) throw badRequest(`Choose between 1 and ${MAX_DECISION_BATCH} changes.`);
      return request.change_ids.map((id) => {
        const item = byId.get(id);
        if (!item) throw badRequest(`Unknown change ${id}.`);
        return view(item);
      });
    }
    const filters = normalizeCompareFilters(request.filters ?? {});
    if (request.overwrite && !filters.decision.some((value) => value === "accepted" || value === "rejected")) {
      throw badRequest("Overwriting decisions needs a decision filter that names accepted or rejected.");
    }
    const matching = dataset.map(view).filter(matcher(filters));
    // Without overwrite, a bulk write touches only changes with no standing decision.
    return request.overwrite ? matching : matching.filter((entry) => isUndecided(entry) || needsRenewal(entry.decision));
  }

  /** One closure rule for single and bulk writes: needed added classes, dependents of a rejected class, and both halves of a move. */
  function closureOf(decision: CompareDecision, selected: Viewed[]) {
    const { byId, byEntity, dependents, moveIds } = structure();
    const chosen = new Set(selected.map(({ change_id }) => change_id));
    const closure: Viewed[] = [];
    const queue = [...selected];
    const pull = (item: CompareItem | undefined) => {
      if (!item || chosen.has(item.change_id)) return;
      const viewed = view(item);
      if (decision === "pending" ? isUndecided(viewed) : holds(viewed, decision)) return;
      chosen.add(item.change_id);
      closure.push(viewed);
      queue.push(viewed);
    };
    while (queue.length) {
      const item = queue.pop()!;
      if (decision === "accepted") for (const dependency of depsOf(item)) pull(byId.get(dependency));
      if (decision === "rejected" && item.change_type === "entity_added") for (const dependent of dependents.get(item.change_id) ?? []) pull(dependent);
      if (moveIds.has(item.change_id)) {
        for (const half of byEntity.get(item.entity.iri) ?? []) if (moveIds.has(half.change_id)) pull(half);
      }
    }
    return closure;
  }

  function plan(request: DecisionPreviewRequest): Plan {
    const selected = select(request);
    const decided = (entry: Viewed) => !isUndecided(entry) && !needsRenewal(entry.decision);
    return {
      selected,
      closure: closureOf(request.decision, selected),
      willOverwrite: request.change_ids || request.overwrite ? selected.filter(decided).length : 0,
    };
  }

  const member = (entry: Viewed): PreviewClosureMember => ({
    change_id: entry.change_id, iri: entry.entity.iri, label: entry.entity.label || shortIri(entry.entity.iri),
    current_decision: entry.decision?.decision ?? null,
  });

  function preview(request: DecisionPreviewRequest): DecisionPreview {
    const { selected, closure, willOverwrite } = plan(request);
    const multiParent = new Set<string>();
    for (const entry of selected) {
      if ((nodes.get(entry.entity.iri)?.head?.length ?? 0) > 1) multiParent.add(entry.entity.iri);
    }
    const orphans = orphansOf(request.decision, [...selected, ...closure]);
    const cascade = cascadeOf(request.decision, orphans, [...selected, ...closure]);
    return {
      // As the API counts: every planned write, the closure included.
      will_change: selected.length + closure.length,
      will_overwrite: willOverwrite,
      closure: closure.map(member),
      reverses_rejections: request.decision === "accepted" ? closure.filter((entry) => holds(entry, "rejected")).map(member) : [],
      overrides_acceptances: request.decision === "rejected"
        ? closure.filter((entry) => holds(entry, "accepted")).map(({ change_id, entity, decision }) => ({ change_id, iri: entity.iri, current_decision: decision!.decision }))
        : [],
      multi_parent_entities: multiParent.size,
      orphans,
      ...(cascade ? { cascade } : {}),
    };
  }

  function guardClosure(decision: CompareDecision, closure: Viewed[], reverse: boolean | undefined) {
    const rejected = decision === "accepted" ? closure.filter((entry) => holds(entry, "rejected")) : [];
    if (rejected.length && !reverse) {
      throw apiError(409, {
        code: "closure_rejected",
        reverses_rejections: rejected.map(member),
      });
    }
  }

  function store(changes: DecisionMark[]) {
    const { byId } = structure();
    const updates = new Map<string, Mark>();
    for (const change of changes) {
      const { change_id, decision, edited_value, comment } = change;
      const item = byId.get(change_id);
      if (!item) throw badRequest(`Unknown change ${change_id}.`);
      if (edited_value != null && (decision !== "accepted" || !isEditable(item))) {
        throw badRequest("Only an accepted literal change can carry an edited value.");
      }
      updates.set(change_id, {
        change_id, decision,
        edited_value: edited_value != null && item.after ? { ...item.after, value: edited_value } : null,
        comment: comment ?? null, user_id: "demo-reviewer", updated_at: new Date().toISOString(),
        base_sha: baseSha, head_sha: headSha(), state: "current", orphaned: false,
        fingerprint: fingerprint(item),
      });
    }
    for (const [id, mark] of updates) marks.set(id, mark);
    return updates.size;
  }

  // ---- Tree, locate, and review order -------------------------------------

  function statusOf(key: string): CompareTreeNode["status"] {
    if (key.startsWith(GHOST)) return "moved_from";
    const { byEntity, oldParents } = structure();
    const node = nodes.get(key);
    const own = byEntity.get(key) ?? [];
    if (node?.base === null || own.some((item) => item.change_type === "entity_added")) return "added";
    if (node?.head === null || own.some((item) => item.change_type === "entity_removed")) return "removed";
    if (oldParents.has(key)) return "moved";
    return own.length ? "changed" : "unchanged";
  }

  /** Pre-order over the placed hierarchy, children by label; each node once, at its first place. */
  function reviewOrder(kind: CompareTreeKind) {
    const { children } = structure();
    const order: string[] = [];
    const paths = new Map<string, string[]>();
    const walk = (key: string, path: string[]) => {
      if (paths.has(key)) return;
      const own = [...path, key.replace(GHOST, "")];
      paths.set(key, own);
      order.push(key);
      for (const child of children.get(key) ?? []) walk(child, own);
    };
    for (const root of children.get(`root:${kind}`) ?? []) walk(root, []);
    return { order, paths };
  }

  return {
    compare: (query) => wait((): CompareResponse => {
      checkRefs(query);
      const filters = normalizeCompareFilters(query);
      const viewed = dataset.map(view);
      const matching = viewed.filter(matcher(filters));
      const { language, subtree, ...otherFilters } = filters;
      const filterId = fixtureFingerprint(JSON.stringify([
        ...Object.values(otherFilters).map((values) => [...values].sort()),
        language.map((tag) => tag.toLowerCase()).sort(),
        subtree ?? null,
      ]));
      const membership = filters.origin.length || filters.decision.length
        ? fixtureFingerprint(matching.map(({ change_id }) => change_id).join(""))
        : null;
      let offset = 0;
      if (query.cursor) {
        let cursor: { offset: number; base: string; head: string; filter: string; membership: string | null };
        try {
          cursor = JSON.parse(atob(query.cursor));
        } catch {
          throw badRequest("The cursor is not valid.");
        }
        if (!Number.isInteger(cursor?.offset) || cursor.offset < 0) throw badRequest("The cursor is not valid.");
        // The contract answers a cursor reused under other filters with 409, as for moved refs.
        if (cursor.filter !== filterId) throw apiError(409, "The cursor belongs to different filters; restart from the first page.");
        if (cursor.base !== baseSha || cursor.head !== headSha()) {
          throw apiError(409, "The compared refs moved since the first page; restart from the first page.");
        }
        if (cursor.membership !== membership) {
          throw apiError(409, "The matching changes shifted since the first page; restart from the first page.");
        }
        offset = cursor.offset;
      }
      const limit = Math.min(query.limit ?? COMPARE_PAGE_SIZE, MAX_COMPARE_PAGE_SIZE);
      const page = matching.slice(offset, offset + limit);

      const by_change_type: CompareResponse["summary"]["by_change_type"] = {};
      const by_language: Record<string, number> = {};
      const by_origin: CompareResponse["summary"]["by_origin"] = {};
      const by_decision: DecisionCounts = {};
      const entities = new Set<string>();
      for (const entry of viewed) {
        by_change_type[entry.change_type] = (by_change_type[entry.change_type] ?? 0) + 1;
        if (entry.language) by_language[entry.language] = (by_language[entry.language] ?? 0) + 1;
        by_origin[entry.origin] = (by_origin[entry.origin] ?? 0) + 1;
        // Stale and superseded marks sit in no bucket, as the API counts them.
        if (!needsRenewal(entry.decision)) {
          const decision = entry.decision?.decision ?? "undecided";
          by_decision[decision] = (by_decision[decision] ?? 0) + 1;
        }
        entities.add(entry.entity.iri);
      }
      const pull_request = openPullRequest
        ? { id: openPullRequest.id, number: openPullRequest.number, branch: openPullRequest.branch, status: openPullRequest.status }
        : null;
      return {
        base, head, base_sha: baseSha, head_sha: headSha(),
        summary: {
          by_change_type, by_language, by_origin,
          by_decision,
          entities_changed: entities.size,
          total_changes: viewed.length,
          needs_renewal: viewed.filter(matcher(normalizeCompareFilters({ decision: [NEEDS_RENEWAL] }))).length,
          pull_request,
        },
        total: matching.length,
        items: page,
        next_cursor: offset + limit < matching.length ? btoa(JSON.stringify({ offset: offset + limit, base: baseSha, head: headSha(), filter: filterId, membership })) : null,
      };
    }),

    tree: ({ base: queryBase, head: queryHead, kind, parent, ...rest }) => wait(() => {
      checkRefs({ base: queryBase, head: queryHead });
      const treeKind = kindParam(kind);
      if (parent !== undefined && nodes.get(parent)?.kind !== treeKind) throw apiError(404, "Unknown parent.");
      const { children } = structure();
      // A move's parent changes count as one decision unit on the class's own row; its ghost carries no counts.
      const { moveIds } = structure();
      const units = new Map<string, Map<string, Viewed[]>>();
      const liveGhosts = new Set<string>();
      const unplaced = { matching: 0, undecided: 0 };
      for (const entry of dataset.map(view).filter(matcher(normalizeCompareFilters(rest)))) {
        if (entry.entity.type === null || !nodes.has(entry.entity.iri)) {
          unplaced.matching += 1;
          if (isUndecided(entry)) unplaced.undecided += 1;
          continue;
        }
        const move = moveIds.has(entry.change_id);
        if (move) liveGhosts.add(`${GHOST}${entry.entity.iri}`);
        const own = units.get(entry.entity.iri) ?? new Map<string, Viewed[]>();
        const unit = move ? "move" : entry.change_id;
        own.set(unit, [...(own.get(unit) ?? []), entry]);
        units.set(entry.entity.iri, own);
      }
      const flaggedRows = new Set([...units.keys()].filter(needsParent));
      const tally = new Map<string, Record<"matching" | "undecided" | "accepted" | "rejected" | "ai", number>>();
      for (const [key, own] of units) {
        const count = { matching: 0, undecided: 0, accepted: 0, rejected: 0, ai: 0 };
        for (const members of own.values()) {
          count.matching += 1;
          if (members.some(isUndecided)) count.undecided += 1;
          else if (members.every((member) => holds(member, "accepted"))) count.accepted += 1;
          else if (members.every((member) => holds(member, "rejected"))) count.rejected += 1;
          if (members.some((member) => member.origin === "ai" || member.origin === "ai_edited")) count.ai += 1;
        }
        tally.set(key, count);
      }
      const listed: CompareTreeNode[] = [];
      for (const key of children.get(parent ?? `root:${treeKind}`) ?? []) {
        const self = tally.get(key);
        const counts = {
          matching: 0, undecided: 0, accepted: 0, rejected: 0, ai: 0,
          self_matching: self?.matching ?? 0, self_undecided: self?.undecided ?? 0,
          self_accepted: self?.accepted ?? 0, self_rejected: self?.rejected ?? 0, self_ai: self?.ai ?? 0,
          needs_parent: 0, self_needs_parent: flaggedRows.has(key) ? 1 : 0,
        };
        let holdsGhost = false;
        for (const inner of descendants(key)) {
          const below = tally.get(inner);
          holdsGhost ||= liveGhosts.has(inner);
          if (flaggedRows.has(inner)) counts.needs_parent += 1;
          if (!below) continue;
          counts.matching += below.matching;
          counts.undecided += below.undecided;
          counts.accepted += below.accepted;
          counts.rejected += below.rejected;
          counts.ai += below.ai;
        }
        if (!counts.matching && !holdsGhost) continue;
        const iri = key.replace(GHOST, "");
        const node = nodes.get(iri)!;
        const ghost = key.startsWith(GHOST);
        const status = statusOf(key);
        listed.push({
          iri, label: node.label,
          entity_type: structure().byEntity.get(iri)?.[0]?.entity.type ?? node.kind,
          status,
          moved_from: status === "moved" ? structure().oldParents.get(iri) ?? [] : [],
          moved_to: ghost ? node.head ?? [] : [],
          has_children: !ghost && [...descendants(key)].some((inner) => inner !== key && (tally.has(inner) || liveGhosts.has(inner))),
          counts,
        });
      }
      return { base_sha: baseSha, head_sha: headSha(), parent: parent ?? null, nodes: listed, ...(parent === undefined ? { unplaced } : {}) };
    }),

    locate: ({ base: queryBase, head: queryHead, entity, kind }) => wait(() => {
      checkRefs({ base: queryBase, head: queryHead });
      const treeKind = kindParam(kind);
      if (nodes.get(entity)?.kind !== treeKind) throw apiError(404, "Unknown entity.");
      const paths: string[][] = [];
      const climb = (iri: string, below: string[]) => {
        if (paths.length >= 10 || below.includes(iri)) return;
        const node = nodes.get(iri);
        const parents = [...new Set([...(node?.head ?? []), ...(node?.base ?? [])])];
        if (!parents.length) { paths.push([iri, ...below]); return; }
        for (const parent of parents) climb(parent, [iri, ...below]);
      };
      climb(entity, []);
      return { paths };
    }),

    next: ({ base: queryBase, head: queryHead, kind, after, direction, ...rest }) => wait(() => {
      checkRefs({ base: queryBase, head: queryHead });
      if (direction !== undefined && direction !== "next" && direction !== "prev") throw badRequest("Unknown direction.");
      const filters = normalizeCompareFilters(rest);
      const matches = matcher(filters.decision.length ? filters : { ...filters, decision: ["undecided"] });
      const { order, paths } = reviewOrder(kindParam(kind));
      const byNode = new Map<string, CompareItem[]>();
      for (const item of dataset) {
        const list = byNode.get(nodeKey(item));
        if (list) list.push(item); else byNode.set(nodeKey(item), [item]);
      }
      const sequence = order.flatMap((key) => (byNode.get(key) ?? []).map((item) => ({ key, item })));
      const backward = direction === "prev";
      const position = after === undefined ? -1 : sequence.findIndex(({ item }) => item.change_id === after);
      // The contract: an unknown anchor finds nothing; it does not restart from the top.
      if (after !== undefined && position < 0) return { change: null, path: [] };
      const candidates = position < 0
        ? (backward ? [...sequence].reverse() : sequence)
        : backward ? sequence.slice(0, position).reverse() : sequence.slice(position + 1);
      for (const { key, item } of candidates) {
        const viewed = view(item);
        if (matches(viewed)) return { change: viewed, path: paths.get(key) ?? [] };
      }
      return { change: null, path: [] };
    }),

    previewDecisions: (pair, request) => wait(() => {
      checkPair(pair);
      return preview(request);
    }),

    setDecisions: (pair, decisions, options) => wait(() => {
      checkPair(pair);
      validateMarks(decisions);
      const named = new Set(decisions.map(({ change_id }) => change_id));
      const extra: DecisionMark[] = [];
      const resolved = { extra: [] as DecisionMark[] };
      const steps: Array<() => number> = [];
      for (const decision of ["accepted", "rejected", "pending"] as const) {
        const ids = decisions.filter((mark) => mark.decision === decision).map(({ change_id }) => change_id);
        if (!ids.length) continue;
        const closure = closureOf(decision, select({ decision, change_ids: ids })).filter(({ change_id }) => !named.has(change_id));
        guardClosure(decision, closure, options?.reverse_rejections);
        extra.push(...closure.map(({ change_id }) => ({ change_id, decision })));
        const policy = resolveOrphans(decision, [...select({ decision, change_ids: ids }), ...closure], options);
        resolved.extra.push(...policy.extra.filter(({ change_id }) => !named.has(change_id)));
        if (policy.commit) steps.push(policy.commit);
      }
      return commit([...decisions, ...extra], extra.length, { extra: resolved.extra, commit: steps.length ? () => steps.reduce((total, step) => total + step(), 0) : undefined });
    }),

    setDecisionsByFilter: (pair, decision, filters, options) => wait(() => {
      checkPair(pair);
      const { selected, closure, willOverwrite } = plan({ decision, filters, overwrite: options?.overwrite });
      if (options?.overwrite && options.expected_count !== willOverwrite) {
        throw apiError(409, {
          code: "count_mismatch",
          will_overwrite: willOverwrite,
        });
      }
      guardClosure(decision, closure, options?.reverse_rejections);
      const comment = options?.comment;
      const resolved = resolveOrphans(decision, [...selected, ...closure], options);
      const result = commit([...selected, ...closure].map(({ change_id }) => ({ change_id, decision, comment })), closure.length, resolved);
      return result;
    }),

    listDecisions: (query) => wait(() => {
      checkRefs(query);
      const { limit = COMPARE_PAGE_SIZE, cursor } = query;
      if (limit < 1 || limit > MAX_COMPARE_PAGE_SIZE || !Number.isInteger(limit)
        || (cursor !== undefined && !/^[0-9a-f]{32}$/.test(cursor))) {
        throw badRequest("Invalid decision page.");
      }
      const { byId } = structure();
      const rows = [...marks.values()]
        .filter((mark) => cursor === undefined || mark.change_id > cursor)
        .sort((a, b) => a.change_id.localeCompare(b.change_id))
        .slice(0, limit + 1);
      const items = rows.slice(0, limit).map(({ fingerprint: _fingerprint, ...mark }) => ({
        ...mark, state: stateOf(marks.get(mark.change_id)!), orphaned: !byId.has(mark.change_id),
      }));
      return {
        base, head, base_sha: baseSha, head_sha: headSha(), items,
        next_cursor: rows.length > limit ? items[items.length - 1].change_id : null,
      };
    }),

    createPullRequest: (pair) => wait(() => {
      checkPair(pair);
      const viewed = dataset.map(view);
      const left_out: Record<ApplyLeftOutReason, number> = {
        undecided: viewed.filter(isUndecided).length,
        stale: viewed.filter((entry) => entry.decision?.decision === "accepted" && entry.decision.state === "stale").length,
        superseded: [...marks.values()].filter((mark) => mark.decision === "accepted" && mark.superseded_by).length,
        dependency_left_out: 0,
        needs_parent: [...flagged].filter(needsParent).length,
      };
      // R24: only current acceptances reach the pull request, and only with the added classes they need.
      // A class without a parent never reaches the pull request, and neither does anything on it.
      let accepted = viewed.filter((entry) => holds(entry, "accepted") && !entry.needs_parent);
      for (;;) {
        const ids = new Set(accepted.map(({ change_id }) => change_id));
        const kept = accepted.filter((entry) => depsOf(entry).every((dependency) => ids.has(dependency)));
        left_out.dependency_left_out += accepted.length - kept.length;
        if (kept.length === accepted.length) break;
        accepted = kept;
      }
      if (!accepted.length && left_out.needs_parent) throw apiError(422, { message: "No changes are eligible to apply", left_out });
      if (!accepted.length) throw badRequest("No changes are accepted");
      const already_existed = openPullRequest !== undefined;
      openPullRequest = {
        id: openPullRequest?.id ?? "00000000-0000-4000-8000-000000000001",
        number: openPullRequest?.number ?? 41,
        branch: openPullRequest?.branch ?? `review/${head.replaceAll("/", "-")}-1`,
        status: "open",
        applied: accepted.length,
        commit_sha: (already_existed ? 2 : 1).toString(16).padStart(40, "c"),
      };
      return {
        pull_request_number: openPullRequest.number, applied: accepted.length,
        branch: openPullRequest.branch, commit_sha: openPullRequest.commit_sha,
        pull_request_id: openPullRequest.id, already_existed, left_out,
      };
    }),

    revise: (pair, target) => wait(() => {
      checkPair(pair);
      const entry = structure().byId.get(target);
      if (!entry) throw apiError(404, "This change no longer exists.");
      if (entry.origin === "human" || !isEditable(entry)) {
        throw apiError(422, { code: "not_revisable", message: "Only added or changed AI literals can be revised." });
      }
      revisionRound += 1;
      const replacement = replace(entry, demoRevisionFor(view(entry), revisionRound), `revise-${revisionRound}`, true);
      const superseded = marks.get(entry.change_id);
      return {
        head_sha: headSha(), change: view(replacement),
        supersedes: { change_id: entry.change_id, decision: superseded?.superseded_by ? superseded.decision : null },
      };
    }),

    requestRevision: (pair, changeIds, instruction) => wait(() => {
      checkPair(pair);
      validateRevisionRequest(changeIds, instruction);
      const selected = new Set(changeIds);
      const targets = dataset.filter((entry) => selected.has(entry.change_id));
      if (targets.length !== selected.size) throw badRequest("Some selected changes no longer exist. Reload and select again.");
      const editable = targets.filter(isEditable);
      if (!editable.length) throw badRequest("The AI can only revise changes that propose a value.");

      revisionRound += 1;
      const batch_id = `revise-${revisionRound}`;
      const revised = editable.map((entry) => replace(entry, demoRevisionFor(view(entry), revisionRound), batch_id, true, false));
      headRevision += 1;
      return { batch_id, head_sha: headSha(), items: revised, replaced_change_ids: editable.map(({ change_id }) => change_id) };
    }),

    editHead: (target, value) => {
      const entry = structure().byId.get(target);
      if (!entry) throw badRequest(`Unknown change ${target}.`);
      return replace(entry, value, entry.batch_id, false);
    },

    failNextReparent: () => { reparentFails = true; },

    listRefs: () => wait((): CompareRefs => ({ refs: [base, head], default_base: base, suggested_head: head })),
  };

  /** Swap one change's proposed value on the head. Only a revise links the old mark to the new proposal. */
  function replace(entry: CompareItem, value: string, batch_id: string | null, revise: boolean, moveHead = true) {
    const next: CompareItem = {
      ...entry,
      change_id: changeId(entry.entity.iri, entry.change_type, entry.property, entry.language, value),
      after: entry.after ? { ...entry.after, value } : null,
      ...(revise ? { origin: "ai" as const } : {}),
      batch_id,
      decision: null,
    };
    const mark = marks.get(entry.change_id);
    if (revise && mark && mark.decision !== "pending" && next.change_id !== entry.change_id) {
      mark.superseded_by = next.change_id;
      supersededBy.set(next.change_id, new Set([mark]));
    }
    dataset = dataset.map((candidate) => candidate === entry ? next : candidate);
    if (moveHead) headRevision += 1;
    return next;
  }
}

const backends = new Map<string, FixtureBackend>();

export function isCompareDemoProject(projectId: string) {
  return process.env.NODE_ENV !== "production"
    && (projectId === COMPARE_DEMO_PROJECT_ID || projectId === COMPARE_DEMO_LARGE_PROJECT_ID || projectId === COMPARE_DEMO_ORPHANS_PROJECT_ID);
}

/** One backend per demo project for the life of the page, so decisions survive refetches. */
export function demoBackend(projectId: string) {
  let backend = backends.get(projectId);
  if (!backend) {
    backend = createFixtureBackend(projectId === COMPARE_DEMO_LARGE_PROJECT_ID
      ? { items: buildLargeItems(), latencyMs: 60 }
      : projectId === COMPARE_DEMO_ORPHANS_PROJECT_ID
      ? { items: buildOrphanDemoItems(), hierarchy: buildOrphanDemoHierarchy(), latencyMs: 120 }
      : { items: buildDemoItems(), hierarchy: buildDemoHierarchy(), latencyMs: 250 });
    backends.set(projectId, backend);
  }
  return backend;
}
