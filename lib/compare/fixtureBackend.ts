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
} from "@/lib/api/compare";
import { ApiError } from "@/lib/api/client";
import { changeId } from "./changeId";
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

function conflict(message: string) {
  return new ApiError(409, "Conflict", JSON.stringify({ detail: { code: "COMPARE_HEAD_MOVED", message } }));
}

function badRequest(message: string) {
  return new ApiError(422, "Unprocessable Entity", JSON.stringify({ detail: message }));
}

export function createFixtureBackend({ items, base = COMPARE_DEMO_BASE, head = COMPARE_DEMO_HEAD, latencyMs = 0 }: Options): CompareBackend {
  let dataset = [...items].sort((left, right) =>
    (left.entity.label ?? left.entity.iri).localeCompare(right.entity.label ?? right.entity.iri)
      || left.entity.iri.localeCompare(right.entity.iri)
      || (CHANGE_ORDER.get(left.change_type) ?? 0) - (CHANGE_ORDER.get(right.change_type) ?? 0)
      || (left.language ?? "").localeCompare(right.language ?? ""));
  const marks = new Map<string, { decision: DecisionMark["decision"]; edited_value: string | null }>();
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
    const edited = mark?.edited_value ?? null;
    return {
      ...entry,
      decision: mark?.decision ?? null,
      edited_value: edited,
      origin: edited !== null && entry.origin === "ai" ? "ai_edited" : entry.origin,
    };
  }

  function matches(entry: CompareItem, filters: Required<CompareFilters>) {
    const decision = entry.decision ?? "undecided";
    return (!filters.change_type.length || filters.change_type.includes(entry.change_type))
      && (!filters.language.length || (entry.language !== null && filters.language.includes(entry.language)))
      && (!filters.origin.length || filters.origin.includes(entry.origin))
      && (!filters.entity_type.length || filters.entity_type.includes(entry.entity.type))
      && (!filters.decision.length || filters.decision.includes(decision));
  }

  function counts(): DecisionCounts {
    let accepted = 0;
    let rejected = 0;
    for (const entry of dataset) {
      const decision = marks.get(entry.change_id)?.decision;
      if (decision === "accepted") accepted += 1;
      else if (decision === "rejected") rejected += 1;
    }
    return { accepted, rejected, undecided: dataset.length - accepted - rejected };
  }

  function checkPair(pair: ComparePair) {
    if (pair.base !== base || pair.head !== head) throw badRequest("Unknown base or head.");
    if (pair.head_sha !== headSha()) throw conflict("The draft changed since you loaded it. Reload to review the latest changes.");
  }

  function previousMark(id: string): DecisionMark {
    const mark = marks.get(id);
    return { change_id: id, decision: mark?.decision ?? null, edited_value: mark?.edited_value ?? null };
  }

  function apply(mark: DecisionMark) {
    if (mark.decision === null && mark.edited_value === null) marks.delete(mark.change_id);
    else marks.set(mark.change_id, { decision: mark.decision, edited_value: mark.edited_value });
  }

  return {
    compare: (query) => wait((): CompareResponse => {
      if (query.base !== base || query.head !== head) {
        throw new ApiError(404, "Not Found", JSON.stringify({ detail: `No compare data for ${query.base}…${query.head}.` }));
      }
      const filters = normalizeCompareFilters(query);
      const viewed = dataset.map(view);
      const matching = viewed.filter((entry) => matches(entry, filters));
      const offset = query.cursor?.startsWith("o:") ? Number(query.cursor.slice(2)) : 0;
      if (!Number.isInteger(offset) || offset < 0 || offset > matching.length) throw badRequest("The cursor is not valid for these filters.");
      const limit = Math.min(query.limit ?? COMPARE_PAGE_SIZE, MAX_COMPARE_PAGE_SIZE);
      const page = matching.slice(offset, offset + limit);

      const by_change_type: CompareResponse["summary"]["by_change_type"] = {};
      const by_language: Record<string, number> = {};
      const by_origin: CompareResponse["summary"]["by_origin"] = {};
      const entities = new Set<string>();
      for (const entry of viewed) {
        by_change_type[entry.change_type] = (by_change_type[entry.change_type] ?? 0) + 1;
        if (entry.language) by_language[entry.language] = (by_language[entry.language] ?? 0) + 1;
        by_origin[entry.origin] = (by_origin[entry.origin] ?? 0) + 1;
        entities.add(entry.entity.iri);
      }
      return {
        base, head, base_sha: baseSha, head_sha: headSha(),
        summary: {
          by_change_type, by_language, by_origin,
          by_decision: counts(),
          entities_changed: entities.size,
          total_changes: viewed.length,
        },
        matching_count: matching.length,
        items: page,
        next_cursor: offset + limit < matching.length ? `o:${offset + limit}` : null,
      };
    }),

    setDecisions: (pair, nextMarks) => wait(() => {
      checkPair(pair);
      validateMarks(nextMarks);
      const known = new Set(dataset.map((entry) => entry.change_id));
      const unknown = nextMarks.find((mark) => !known.has(mark.change_id));
      if (unknown) throw badRequest(`Unknown change ${unknown.change_id}.`);
      const previous = nextMarks.map((mark) => previousMark(mark.change_id));
      nextMarks.forEach(apply);
      return { by_decision: counts(), previous };
    }),

    setDecisionsByFilter: (pair, decision, filters) => wait(() => {
      checkPair(pair);
      const normalized = normalizeCompareFilters(filters);
      const previous: DecisionMark[] = [];
      for (const entry of dataset.map(view)) {
        if (!matches(entry, normalized) || entry.decision === decision) continue;
        previous.push(previousMark(entry.change_id));
        apply({ change_id: entry.change_id, decision, edited_value: entry.edited_value });
      }
      return { by_decision: counts(), previous, affected: previous.length };
    }),

    createPullRequest: (pair, title) => wait(() => {
      checkPair(pair);
      const { accepted } = counts();
      if (accepted === 0) throw badRequest("Accept at least one change before creating a pull request.");
      if (!title.trim()) throw badRequest("Give the pull request a title.");
      pullRequests += 1;
      return { pr_number: 40 + pullRequests, accepted_count: accepted, branch: `review/${head.replaceAll("/", "-")}-${pullRequests}` };
    }),

    requestRevision: (pair, changeIds, instruction) => wait(() => {
      checkPair(pair);
      validateRevisionRequest(changeIds, instruction);
      const selected = new Set(changeIds);
      const targets = dataset.filter((entry) => selected.has(entry.change_id));
      if (targets.length !== selected.size) throw badRequest("Some selected changes no longer exist. Reload and select again.");
      const editable = targets.filter((entry) => entry.after !== null && entry.change_type !== "entity_added");
      if (!editable.length) throw badRequest("The AI can only revise changes that propose a value.");

      revisionRound += 1;
      const batch_id = `revise-${revisionRound}`;
      const revised = editable.map((entry) => {
        const after = demoRevisionFor(view(entry), revisionRound);
        return {
          ...entry,
          change_id: changeId(entry.entity.iri, entry.change_type, entry.property, entry.language, after),
          after,
          origin: "ai" as const,
          batch_id,
          decision: null,
          edited_value: null,
        };
      });
      const replaced = new Set(editable.map((entry) => entry.change_id));
      dataset = dataset.flatMap((entry) => replaced.has(entry.change_id) ? [revised[editable.indexOf(entry)]] : [entry]);
      replaced.forEach((id) => marks.delete(id));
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
