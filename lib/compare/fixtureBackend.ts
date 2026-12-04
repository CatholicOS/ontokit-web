import {
  COMPARE_CHANGE_TYPES,
  COMPARE_PAGE_SIZE,
  MAX_COMPARE_PAGE_SIZE,
  normalizeCompareFilters,
  validateMarks,
  validateRevisionRequest,
  type CompareBackend,
  type CompareFilters,
  type CompareItem,
  type CompareResponse,
  type ComparePair,
  type CompareRefs,
  type DecisionCounts,
  type DecisionMark,
  type StoredDecision,
} from "@/lib/api/compare";
import { ApiError } from "@/lib/api/client";
import { changeId, fixtureFingerprint } from "./changeId";
import { isEditable } from "./format";
import {
  COMPARE_DEMO_BASE,
  COMPARE_DEMO_HEAD,
  COMPARE_DEMO_LARGE_PROJECT_ID,
  COMPARE_DEMO_PROJECT_ID,
  buildDemoItems,
  buildLargeItems,
  demoRevisionFor,
} from "./fixtures";

/**
 * In-memory stand-in for the compare API, used by the dev demo projects and the
 * browser tests until the API units land. It enforces the same rules the API
 * contract states: stable change IDs, filter semantics, cursor paging, and a
 * 409 when a caller decides against a head that has moved.
 */

interface Options {
  items: CompareItem[];
  base?: string;
  head?: string;
  latencyMs?: number;
}

const CHANGE_ORDER = new Map(COMPARE_CHANGE_TYPES.map((type, index) => [type, index]));

function apiError(status: number, detail: unknown) {
  return new ApiError(status, "", JSON.stringify({ detail }));
}

function badRequest(message: string) {
  return apiError(422, message);
}

export function createFixtureBackend({ items, base = COMPARE_DEMO_BASE, head = COMPARE_DEMO_HEAD, latencyMs = 0 }: Options): CompareBackend {
  let dataset = [...items].sort((left, right) =>
    (left.entity.label ?? left.entity.iri).localeCompare(right.entity.label ?? right.entity.iri)
      || left.entity.iri.localeCompare(right.entity.iri)
      || (CHANGE_ORDER.get(left.change_type) ?? 0) - (CHANGE_ORDER.get(right.change_type) ?? 0)
      || (left.language ?? "").localeCompare(right.language ?? ""));
  const marks = new Map<string, StoredDecision>();
  let headRevision = 1;
  let revisionRound = 0;
  let pullRequests = 0;
  const baseSha = "b".repeat(40);
  const headSha = () => headRevision.toString(16).padStart(40, "a");

  const wait = <T>(value: () => T) => new Promise<T>((resolve, reject) => {
    setTimeout(() => {
      try { resolve(value()); } catch (error) { reject(error); }
    }, latencyMs);
  });

  function view(entry: CompareItem): CompareItem {
    const mark = marks.get(entry.change_id);
    if (!mark) return entry;
    const { decision, edited_value, comment, user_id, updated_at, base_sha, head_sha } = mark;
    return { ...entry, decision: { decision, edited_value, comment, user_id, updated_at, stale: base_sha !== baseSha || head_sha !== headSha() } };
  }

  function matches(entry: CompareItem, filters: Required<CompareFilters>) {
    const decision = entry.decision?.decision ?? "undecided";
    return (!filters.change_type.length || filters.change_type.includes(entry.change_type))
      && (!filters.language.length || filters.language.some((tag) => tag.toLowerCase() === entry.language))
      && (!filters.origin.length || filters.origin.includes(entry.origin))
      && (!filters.entity_type.length || (entry.entity.type !== null && filters.entity_type.includes(entry.entity.type)))
      && (!filters.decision.length || filters.decision.includes(decision));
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

  function store(changes: DecisionMark[], items: Map<string, CompareItem>) {
    const updates = new Map<string, StoredDecision>();
    for (const change of changes) {
      const { change_id, decision, edited_value, comment } = change;
      const item = items.get(change_id);
      if (!item) throw badRequest(`Unknown change ${change_id}.`);
      if (edited_value != null && (decision !== "accepted" || !isEditable(item))) {
        throw badRequest("Only an accepted literal change can carry an edited value.");
      }
      updates.set(change_id, {
        change_id, decision,
        edited_value: edited_value != null && item.after ? { ...item.after, value: edited_value } : null,
        comment: comment ?? null, user_id: "demo-reviewer", updated_at: new Date().toISOString(),
        base_sha: baseSha, head_sha: headSha(), stale: false, orphaned: false,
      });
    }
    for (const [id, mark] of updates) marks.set(id, mark);
    return { updated: updates.size };
  }

  return {
    compare: (query) => wait((): CompareResponse => {
      checkRefs(query);
      const filters = normalizeCompareFilters(query);
      const viewed = dataset.map(view);
      const matching = viewed.filter((entry) => matches(entry, filters));
      const { language, ...otherFilters } = filters;
      const filterId = fixtureFingerprint(JSON.stringify([
        ...Object.values(otherFilters).map((values) => [...values].sort()),
        language.map((tag) => tag.toLowerCase()).sort(),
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
        if (cursor.filter !== filterId) throw badRequest("The cursor belongs to different filters.");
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
        const decision = entry.decision?.decision ?? "undecided";
        by_decision[decision] = (by_decision[decision] ?? 0) + 1;
        entities.add(entry.entity.iri);
      }
      return {
        base, head, base_sha: baseSha, head_sha: headSha(),
        summary: {
          by_change_type, by_language, by_origin,
          by_decision,
          entities_changed: entities.size,
          total_changes: viewed.length,
        },
        total: matching.length,
        items: page,
        next_cursor: offset + limit < matching.length ? btoa(JSON.stringify({ offset: offset + limit, base: baseSha, head: headSha(), filter: filterId, membership })) : null,
      };
    }),

    setDecisions: (pair, decisions) => wait(() => {
      checkPair(pair);
      validateMarks(decisions);
      return store(decisions, new Map(dataset.map((entry) => [entry.change_id, entry])));
    }),

    setDecisionsByFilter: (pair, decision, filters, comment) => wait(() => {
      checkPair(pair);
      const normalized = normalizeCompareFilters(filters);
      const matching = dataset.filter((entry) => matches(view(entry), normalized));
      return store(matching.map(({ change_id }) => ({ change_id, decision, comment })),
        new Map(matching.map((entry) => [entry.change_id, entry])));
    }),

    listDecisions: (query) => wait(() => {
      checkRefs(query);
      const { limit = COMPARE_PAGE_SIZE, cursor } = query;
      if (limit < 1 || limit > MAX_COMPARE_PAGE_SIZE || !Number.isInteger(limit)
        || (cursor !== undefined && !/^[0-9a-f]{32}$/.test(cursor))) {
        throw badRequest("Invalid decision page.");
      }
      const ids = new Set(dataset.map(({ change_id }) => change_id));
      const rows = [...marks.values()]
        .filter((mark) => cursor === undefined || mark.change_id > cursor)
        .sort((a, b) => a.change_id.localeCompare(b.change_id))
        .slice(0, limit + 1);
      const items = rows.slice(0, limit).map((mark) => ({
        ...mark, stale: mark.base_sha !== baseSha || mark.head_sha !== headSha(), orphaned: !ids.has(mark.change_id),
      }));
      return {
        base, head, base_sha: baseSha, head_sha: headSha(), items,
        next_cursor: rows.length > limit ? items[items.length - 1].change_id : null,
      };
    }),

    createPullRequest: (pair) => wait(() => {
      checkPair(pair);
      const accepted = dataset.map(view).filter((item) => item.decision?.decision === "accepted");
      if (accepted.some((item) => item.decision?.stale)) {
        throw apiError(409, "The compared refs moved since some changes were accepted. Review those changes again.");
      }
      if (!accepted.length) throw badRequest("No changes are accepted");
      const ids = new Set(accepted.map(({ change_id }) => change_id));
      const missing = [...new Set(accepted.flatMap(({ depends_on }) => depends_on && !ids.has(depends_on) ? [depends_on] : []))].sort();
      if (missing.length) throw apiError(422, {
        message: "Accept the new entities these changes need, or reject the changes.",
        missing_entity_changes: missing,
      });
      pullRequests += 1;
      return {
        pull_request_number: 40 + pullRequests, applied: accepted.length,
        branch: `review/${head.replaceAll("/", "-")}-${pullRequests}`,
        commit_sha: pullRequests.toString(16).padStart(40, "c"),
        pull_request_id: `00000000-0000-4000-8000-${pullRequests.toString(16).padStart(12, "0")}`,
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
      const revised = editable.map((entry) => {
        const after = demoRevisionFor(view(entry), revisionRound);
        return {
          ...entry,
          change_id: changeId(entry.entity.iri, entry.change_type, entry.property, entry.language, after),
          after: entry.after ? { ...entry.after, value: after } : null,
          origin: "ai" as const,
          batch_id,
          decision: null,
        };
      });
      const replaced = new Set(editable.map((entry) => entry.change_id));
      dataset = dataset.flatMap((entry) => replaced.has(entry.change_id) ? [revised[editable.indexOf(entry)]] : [entry]);
      headRevision += 1;
      return { batch_id, head_sha: headSha(), items: revised, replaced_change_ids: [...replaced] };
    }),

    listRefs: () => wait((): CompareRefs => ({ refs: [base, head], default_base: base, suggested_head: head })),
  };
}

const backends = new Map<string, CompareBackend>();

export function isCompareDemoProject(projectId: string) {
  return process.env.NODE_ENV !== "production"
    && (projectId === COMPARE_DEMO_PROJECT_ID || projectId === COMPARE_DEMO_LARGE_PROJECT_ID);
}

/** One backend per demo project for the life of the page, so decisions survive refetches. */
export function demoBackend(projectId: string) {
  let backend = backends.get(projectId);
  if (!backend) {
    backend = createFixtureBackend(projectId === COMPARE_DEMO_LARGE_PROJECT_ID
      ? { items: buildLargeItems(), latencyMs: 60 }
      : { items: buildDemoItems(), latencyMs: 250 });
    backends.set(projectId, backend);
  }
  return backend;
}
