import { api } from "./client";

export const COMPARE_CHANGE_TYPES = [
  "entity_added",
  "entity_removed",
  "label_added",
  "label_changed",
  "label_removed",
  "definition_added",
  "definition_changed",
  "definition_removed",
  "annotation_added",
  "annotation_changed",
  "annotation_removed",
  "parent_added",
  "parent_removed",
  "edge_added",
  "edge_removed",
  "axiom_added",
  "axiom_removed",
] as const;
export type CompareChangeType = (typeof COMPARE_CHANGE_TYPES)[number];

export const COMPARE_ORIGINS = ["human", "ai", "ai_edited"] as const;
export type CompareOrigin = (typeof COMPARE_ORIGINS)[number];

export const COMPARE_ENTITY_TYPES = [
  "class",
  "object_property",
  "datatype_property",
  "annotation_property",
  "property",
  "individual",
] as const;
export type CompareEntityType = string;

export const COMPARE_DECISIONS = ["accepted", "rejected", "pending", "undecided"] as const;
/** Changes whose mark went stale, plus proposals that replaced a decided one. */
export const NEEDS_RENEWAL = "needs_renewal";
export type CompareDecisionFilter = (typeof COMPARE_DECISIONS)[number] | typeof NEEDS_RENEWAL;
export type CompareDecision = Exclude<CompareDecisionFilter, "undecided" | typeof NEEDS_RENEWAL>;
/**
 * `current`: the mark still describes the change the reviewer saw.
 * `stale`: the change, or an added class it depends on, changed outside a revise.
 * `superseded`: an AI revision replaced the proposal the mark was made on.
 */
export type CompareDecisionState = "current" | "stale" | "superseded";

export interface CompareEntity {
  iri: string;
  type: CompareEntityType | null;
  label: string;
}

export interface CompareValue {
  kind: "literal" | "iri" | "blank";
  value: string;
  language: string | null;
  datatype: string | null;
}

export interface CompareDecisionMark {
  decision: CompareDecision;
  edited_value: CompareValue | null;
  comment: string | null;
  user_id: string | null;
  updated_at: string | null;
  state: CompareDecisionState;
  /** On a superseded mark, the `change_id` of the replacement proposal. */
  superseded_by?: string | null;
}

/** The decided proposal an AI revision replaced. */
export interface CompareSupersedes {
  change_id: string;
  decision: CompareDecision;
  edited_value?: CompareValue | null;
}

/** A mark counts toward the pull request only while it is current. */
export function needsRenewal(mark: Pick<CompareDecisionMark, "state"> | null | undefined) {
  return mark != null && mark.state !== "current";
}

export interface CompareItem {
  /** Opaque identity stable for the same base and head commits. */
  change_id: string;
  entity: CompareEntity;
  change_type: CompareChangeType;
  property: string;
  language: string | null;
  before: CompareValue | null;
  after: CompareValue | null;
  origin: CompareOrigin;
  batch_id: string | null;
  depends_on: string | null;
  /** Every new declaration this change needs; `depends_on` names the first. */
  depends_on_ids?: string[];
  decision: CompareDecisionMark | null;
  /** Set when this proposal replaced one the reviewer had already decided. */
  supersedes?: CompareSupersedes | null;
  /** The class has no parent that will reach the pull request; it stays out until it gets one. */
  needs_parent?: boolean;
}

export type DecisionCounts = Partial<Record<CompareDecisionFilter, number>>;

/** The open review pull request for this base and head, when one exists. */
export interface ComparePullRequestRef {
  id: string;
  number: number;
  branch: string;
  status: string;
}

export interface CompareSummary {
  by_change_type: Partial<Record<CompareChangeType, number>>;
  /** Keyed by BCP 47 tag; changes without a language are omitted. */
  by_language: Record<string, number>;
  by_origin: Partial<Record<CompareOrigin, number>>;
  by_decision: DecisionCounts;
  entities_changed: number;
  total_changes: number;
  /** Changes whose decision is stale or superseded; the client counts them itself when absent. */
  needs_renewal?: number;
  pull_request?: ComparePullRequestRef | null;
}

export interface CompareResponse {
  base: string;
  head: string;
  base_sha: string;
  head_sha: string;
  summary: CompareSummary;
  /** Changes matching the active filters, across every page. */
  total: number;
  items: CompareItem[];
  next_cursor: string | null;
}

export interface CompareFilters {
  change_type?: readonly CompareChangeType[];
  language?: readonly string[];
  origin?: readonly CompareOrigin[];
  entity_type?: readonly CompareEntityType[];
  decision?: readonly CompareDecisionFilter[];
  /** Changes on these entities only; at most 50 IRIs. */
  entity?: readonly string[];
  /** Changes on this entity or any distinct descendant of its kind. */
  subtree?: string;
}

export type NormalizedCompareFilters = Required<Omit<CompareFilters, "subtree">> & { subtree?: string };

export interface CompareQuery extends CompareFilters {
  base: string;
  head: string;
  cursor?: string;
  limit?: number;
}

export interface DecisionMark {
  change_id: string;
  decision: CompareDecision;
  edited_value?: string | null;
  comment?: string | null;
}

export interface ComparePair {
  base: string;
  head: string;
  base_sha: string;
  head_sha: string;
}

export interface DecisionResult {
  /** Marks written, including the closure. */
  updated: number;
  /** Marks written for dependencies and move halves the caller did not name. */
  closure_applied?: number;
  /** Set after a `reparent` write: the draft's new head. Every later call must send it. */
  head_sha?: string;
}

export const ORPHAN_POLICIES = ["reject_descendants", "reparent", "leave_undecided"] as const;
/** What happens to classes a decision would leave without a parent. */
export type OrphanPolicy = (typeof ORPHAN_POLICIES)[number];

export interface OrphanParentSuggestion {
  iri: string;
  label: string;
  /** "parent of the rejected class" or "parent in the base ontology". */
  reason: string;
}

/** A class a decision would leave with no parent in the pull request. */
export interface Orphan {
  iri: string;
  label: string;
  /** The live changes on the class, in compare order. */
  change_ids: string[];
  /** The draft adds this class; an existing class cannot be rejected away. */
  added_in_draft: boolean;
  descendant_count: number;
  surviving_parents: string[];
  /** Empty means the reviewer must name a parent to keep the class. */
  suggested_parents: OrphanParentSuggestion[];
}

/** What "reject the children too" adds to a rejection. A newer API reports it; an older one leaves it out. */
export interface OrphanCascade {
  /** Changes the cascade rejects beyond the previewed write. */
  changes: number;
  /** Decisions among them the cascade would overturn. */
  will_overwrite?: { accepted?: number; rejected?: number };
}

export interface DecisionWriteOptions {
  /** Let an accept flip the rejected added classes it depends on. */
  reverse_rejections?: boolean;
  /** Required when the write would orphan classes; without it the API answers 409 `orphans_need_decision`. */
  orphan_policy?: OrphanPolicy;
  /** With `reparent` only: one parent for every orphan. Omit to use each orphan's first suggestion. */
  orphan_parent?: string;
  /** Let `reject_descendants` overturn changes the reviewer already accepted on the children. */
  overwrite?: boolean;
}

export interface BulkDecisionOptions extends DecisionWriteOptions {
  comment?: string;
  /** Replace earlier decisions; needs a decision filter and `expected_count`. */
  overwrite?: boolean;
  /** The preview's `will_overwrite`; a mismatch answers 409 `count_mismatch`. */
  expected_count?: number;
}

export interface DecisionPreviewRequest {
  decision: CompareDecision;
  change_ids?: string[];
  filters?: CompareFilters;
  overwrite?: boolean;
}

export interface PreviewClosureMember {
  change_id: string;
  iri: string;
  label: string;
  current_decision: CompareDecision | null;
}

/** What a decision write will touch, computed without writing. */
export interface DecisionPreview {
  will_change: number;
  will_overwrite: number;
  /** Added classes, dependents, and move halves the write pulls in. */
  closure: PreviewClosureMember[];
  /** Closure members an accept would flip from rejected. */
  reverses_rejections: PreviewClosureMember[];
  /** Dependents a reject would flip from accepted or edited. */
  overrides_acceptances: Array<Pick<PreviewClosureMember, "change_id" | "iri" | "current_decision">>;
  /** How many directly selected entities have more than one parent in the head hierarchy. */
  multi_parent_entities: number;
  /** Classes the write would leave without a parent. An older API leaves the field out. */
  orphans?: Orphan[];
  /** Counts for `reject_descendants`, when the API reports them. */
  cascade?: OrphanCascade;
}

export type CompareTreeKind = "class" | "property";
export type CompareNodeStatus = "added" | "removed" | "changed" | "moved" | "moved_from" | "unchanged";

export interface CompareTreeCounts {
  /** Changes in the subtree that match the filters, each entity counted once. */
  matching: number;
  undecided: number;
  self_matching: number;
  self_undecided: number;
  /** Decision and AI counts. An older API leaves them out. */
  accepted?: number;
  rejected?: number;
  /** Matching units an AI proposed or edited, whatever their decision. */
  ai?: number;
  self_accepted?: number;
  self_rejected?: number;
  self_ai?: number;
  /** Distinct classes in the subtree flagged "needs parent"; `self_needs_parent` is 1 on a flagged row. */
  needs_parent?: number;
  self_needs_parent?: number;
}

export interface CompareTreeNode {
  iri: string;
  label: string;
  entity_type: CompareEntityType | null;
  status: CompareNodeStatus;
  /** Old parent IRIs, on a `moved` node. */
  moved_from: string[];
  /** New parent IRIs, on a `moved_from` ghost. */
  moved_to: string[];
  has_children: boolean;
  counts: CompareTreeCounts;
}

export interface CompareTreeQuery extends CompareFilters {
  base: string;
  head: string;
  kind?: CompareTreeKind;
  /** Omit for the roots. */
  parent?: string;
}

export interface CompareTreeResponse {
  base_sha: string;
  head_sha: string;
  parent: string | null;
  nodes: CompareTreeNode[];
  /** Roots level only, and left out elsewhere: changes on no named entity of this kind. */
  unplaced?: Pick<CompareTreeCounts, "matching" | "undecided"> | null;
}

export interface CompareLocateQuery {
  base: string;
  head: string;
  entity: string;
  kind?: CompareTreeKind;
}

export interface CompareLocateResponse {
  /** Root-to-entity IRI paths, head-side parents first; at most 10. */
  paths: string[][];
}

export interface CompareNextQuery extends CompareFilters {
  base: string;
  head: string;
  kind?: CompareTreeKind;
  /** Step from this change; omit to start at the first or last. */
  after?: string;
  direction?: "next" | "prev";
}

export interface CompareNextResponse {
  change: CompareItem | null;
  path: string[];
}

export interface ReviseResult {
  head_sha: string;
  change: CompareItem;
  /** Names the replaced change; `decision` is null when it carried no accept or reject. */
  supersedes: { change_id: string; decision: CompareDecision | null } | null;
}

export type ApplyLeftOutReason = "undecided" | "stale" | "superseded" | "dependency_left_out" | "needs_parent";

export interface StoredDecision extends Omit<CompareDecisionMark, "user_id"> {
  change_id: string;
  user_id: string;
  base_sha: string;
  head_sha: string;
  orphaned: boolean;
}

export interface DecisionListQuery extends Pick<ComparePair, "base" | "head"> {
  cursor?: string;
  limit?: number;
}

export interface DecisionListResponse extends ComparePair {
  items: StoredDecision[];
  next_cursor: string | null;
}

export interface ComparePullRequestResult {
  branch: string;
  commit_sha: string;
  applied: number;
  pull_request_number: number;
  pull_request_id: string;
  /** True when apply updated or reused the open review pull request (HTTP 200). */
  already_existed?: boolean;
  /** Changes apply kept out of the pull request, by reason. */
  left_out?: Partial<Record<ApplyLeftOutReason, number>>;
}

export interface DraftUpload {
  file: File;
  name?: string;
  base?: string;
  model?: string;
}

export interface DraftIntakeResponse extends Omit<ComparePair, "head"> {
  branch: string;
  batch_id: string;
  changes: number;
  statements_recorded: number;
  compare_url: string;
}
export interface RevisionResult {
  batch_id: string;
  head_sha: string;
  items: CompareItem[];
  replaced_change_ids: string[];
}

export interface CompareRefs {
  refs: string[];
  default_base: string | null;
  suggested_head: string | null;
}

export const COMPARE_PAGE_SIZE = 100;
export const MAX_COMPARE_PAGE_SIZE = 500;
export const MAX_REF_LENGTH = 255;
export const MAX_DECISION_BATCH = 500;
export const MAX_APPLY_TITLE_LENGTH = 500;
const MAX_FILTER_VALUES = 50;
export const MAX_REVISION_SELECTION = 200;
export const MAX_INSTRUCTION_LENGTH = 2000;
export const MAX_EDITED_VALUE_LENGTH = 10_000;
const MAX_CURSOR_LENGTH = 512;
const MAX_IRI_LENGTH = 2048;

function includes<T extends string>(values: readonly T[], value: string): value is T {
  return (values as readonly string[]).includes(value);
}

export const isCompareChangeType = (value: string): value is CompareChangeType => includes(COMPARE_CHANGE_TYPES, value);
export const isCompareOrigin = (value: string): value is CompareOrigin => includes(COMPARE_ORIGINS, value);
export const isCompareDecisionFilter = (value: string): value is CompareDecisionFilter =>
  value === NEEDS_RENEWAL || includes(COMPARE_DECISIONS, value);
const isIriText = (value: string) => value.length > 0 && value.length <= MAX_IRI_LENGTH && !value.includes("\u0000");
const isFilterText = (value: string) => Array.from(value).length <= 64 && !value.includes("\u0000");

/** Refs travel in URLs and query strings; reject empty, oversized, or NUL values. */
export function sanitizeRef(value: string | null | undefined) {
  if (!value || Array.from(value).length > MAX_REF_LENGTH) return undefined;
  return value.includes("\u0000") ? undefined : value;
}

function sanitizeCursor(value: string | null | undefined) {
  return value && value.length <= MAX_CURSOR_LENGTH ? value : undefined;
}

/** Drop unknown and duplicate filter values so links can never send junk to the API. */
export function normalizeCompareFilters(filters: CompareFilters): NormalizedCompareFilters {
  const unique = <T extends string>(values: readonly string[] | undefined, guard: (value: string) => value is T) =>
    [...new Set(values ?? [])].filter(guard);
  return {
    change_type: unique(filters.change_type, isCompareChangeType),
    language: [...new Set(filters.language ?? [])].filter(isFilterText).slice(0, MAX_FILTER_VALUES),
    origin: unique(filters.origin, isCompareOrigin),
    entity_type: [...new Set(filters.entity_type ?? [])].filter(isFilterText).slice(0, MAX_FILTER_VALUES),
    decision: unique(filters.decision, isCompareDecisionFilter),
    entity: [...new Set(filters.entity ?? [])].filter(isIriText).slice(0, MAX_FILTER_VALUES),
    ...(filters.subtree && isIriText(filters.subtree) ? { subtree: filters.subtree } : {}),
  };
}

function appendFilters(params: URLSearchParams, filters: CompareFilters) {
  const { subtree, ...lists } = normalizeCompareFilters(filters);
  for (const [key, values] of Object.entries(lists)) {
    for (const value of values) params.append(key, value);
  }
  if (subtree) params.set("subtree", subtree);
}

function refParams(base: string, head: string) {
  assertRefs(base, head);
  const params = new URLSearchParams();
  params.set("base", base);
  params.set("head", head);
  return params;
}

export function compareQueryString({ base, head, cursor, limit, ...filters }: CompareQuery) {
  const params = new URLSearchParams();
  params.set("base", base);
  params.set("head", head);
  const safeCursor = sanitizeCursor(cursor);
  if (safeCursor) params.set("cursor", safeCursor);
  if (limit !== undefined) params.set("limit", String(Math.min(Math.max(1, Math.trunc(limit)), MAX_COMPARE_PAGE_SIZE)));
  appendFilters(params, filters);
  return params.toString();
}

function authHeaders(token?: string) {
  return token ? { Authorization: `Bearer ${token}` } : undefined;
}

function projectPath(projectId: string) {
  return `/api/v1/projects/${encodeURIComponent(projectId)}/compare`;
}

function assertRefs(base: string, head: string) {
  if (!sanitizeRef(base) || !sanitizeRef(head)) throw new Error("Choose a base and a head to compare.");
}

/** Operations the compare page needs; the fixture backend implements the same shape. */
export interface CompareBackend {
  compare(query: CompareQuery): Promise<CompareResponse>;
  /** One level of the pruned hierarchy with roll-up counts. */
  tree(query: CompareTreeQuery): Promise<CompareTreeResponse>;
  locate(query: CompareLocateQuery): Promise<CompareLocateResponse>;
  /** The next or previous change in tree order; undecided changes unless a decision filter says otherwise. */
  next(query: CompareNextQuery): Promise<CompareNextResponse>;
  /** Count what a decision write would touch, closure included. Writes nothing. */
  previewDecisions(pair: ComparePair, request: DecisionPreviewRequest): Promise<DecisionPreview>;
  setDecisions(pair: ComparePair, marks: DecisionMark[], options?: DecisionWriteOptions): Promise<DecisionResult>;
  /** Without a decision filter this touches undecided changes only. */
  setDecisionsByFilter(pair: ComparePair, decision: CompareDecision, filters: CompareFilters, options?: BulkDecisionOptions): Promise<DecisionResult>;
  /** Ask the AI for one replacement value; the new proposal supersedes the old decision. */
  revise(pair: ComparePair, changeId: string): Promise<ReviseResult>;
  listDecisions(query: DecisionListQuery): Promise<DecisionListResponse>;
  createPullRequest(pair: ComparePair, title?: string, description?: string): Promise<ComparePullRequestResult>;
  requestRevision?(pair: ComparePair, changeIds: string[], instruction: string): Promise<RevisionResult>;
  listRefs(): Promise<CompareRefs>;
}

export function validateMarks(marks: DecisionMark[]) {
  if (marks.length < 1 || marks.length > MAX_DECISION_BATCH) {
    throw new Error(`Choose between 1 and ${MAX_DECISION_BATCH} changes.`);
  }
  for (const mark of marks) {
    if (mark.edited_value != null && Array.from(mark.edited_value).length > MAX_EDITED_VALUE_LENGTH) {
      throw new Error(`Edited values must be ${MAX_EDITED_VALUE_LENGTH.toLocaleString("en-US")} characters or fewer.`);
    }
  }
}

export function validateRevisionRequest(changeIds: string[], instruction: string) {
  const text = instruction.trim();
  if (changeIds.length === 0) throw new Error("Select at least one change to revise.");
  if (changeIds.length > MAX_REVISION_SELECTION) throw new Error(`Select ${MAX_REVISION_SELECTION} changes or fewer.`);
  if (!text) throw new Error("Write an instruction for the AI.");
  if (text.length > MAX_INSTRUCTION_LENGTH) throw new Error(`Keep the instruction under ${MAX_INSTRUCTION_LENGTH} characters.`);
  return text;
}

export function compareApi(projectId: string, token?: string): CompareBackend & { uploadDraft(draft: DraftUpload): Promise<DraftIntakeResponse> } {
  const headers = authHeaders(token);
  const path = projectPath(projectId);
  return {
    compare: (query) => {
      assertRefs(query.base, query.head);
      return api.get<CompareResponse>(`${path}?${compareQueryString(query)}`, { headers }).then((response) => ({
        ...response,
        next_cursor: sanitizeCursor(response.next_cursor) ?? null,
      }));
    },
    tree: ({ base, head, kind, parent, ...filters }) => {
      const params = refParams(base, head);
      appendFilters(params, filters);
      if (kind) params.set("kind", kind);
      if (parent) params.set("parent", parent);
      return api.get<CompareTreeResponse>(`${path}/tree?${params}`, { headers });
    },
    locate: ({ base, head, entity, kind }) => {
      const params = refParams(base, head);
      params.set("entity", entity);
      if (kind) params.set("kind", kind);
      return api.get<CompareLocateResponse>(`${path}/locate?${params}`, { headers });
    },
    next: ({ base, head, kind, after, direction, ...filters }) => {
      const params = refParams(base, head);
      appendFilters(params, filters);
      if (kind) params.set("kind", kind);
      if (after) params.set("after", after);
      if (direction) params.set("direction", direction);
      return api.get<CompareNextResponse>(`${path}/next?${params}`, { headers });
    },
    previewDecisions: (pair, { decision, change_ids, filters, overwrite }) =>
      api.post<DecisionPreview>(`${path}/decisions/preview`, {
        ...pair, decision, overwrite: overwrite ?? false,
        ...(change_ids ? { change_ids } : { filters: normalizeCompareFilters(filters ?? {}) }),
      }, { headers }),
    setDecisions: (pair, decisions, options) => {
      validateMarks(decisions);
      return api.put<DecisionResult>(`${path}/decisions`, { ...pair, decisions, ...options }, { headers });
    },
    setDecisionsByFilter: (pair, decision, filters, options) =>
      api.post<DecisionResult>(`${path}/decisions/bulk`, {
        ...pair, decision, filters: normalizeCompareFilters(filters), ...options,
      }, { headers }),
    revise: (pair, change_id) => api.post<ReviseResult>(`${path}/revise`, { ...pair, change_id }, { headers }),
    listDecisions: ({ base, head, limit, cursor }) =>
      api.get<DecisionListResponse>(`${path}/decisions`, { headers, params: { base, head, limit, cursor } }),
    createPullRequest: (pair, title, description) =>
      api.post<ComparePullRequestResult>(`${path}/apply`, { ...pair, title: title?.trim(), description }, { headers }),
    uploadDraft: ({ file, name, base, model }) => {
      const form = new FormData();
      form.append("file", file);
      for (const [key, value] of Object.entries({ name, base, model })) {
        if (value !== undefined) form.append(key, value);
      }
      return api.upload<DraftIntakeResponse>(`/api/v1/projects/${encodeURIComponent(projectId)}/drafts`, form, { headers });
    },
    listRefs: () =>
      api.get<{ items: Array<{ name: string }>; default_branch?: string }>(
        `/api/v1/projects/${encodeURIComponent(projectId)}/branches`,
        { headers },
      ).then(({ items, default_branch }) => ({
        refs: items.map(({ name }) => name).filter((name) => sanitizeRef(name)),
        default_base: sanitizeRef(default_branch) ?? null,
        suggested_head: null,
      })),
  };
}
