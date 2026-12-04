import { api } from "./client";

/**
 * Entity-level compare between two refs, plus per-change review decisions.
 *
 * The API session owns the contract; this client follows the shape recorded in
 * docs/api/compare-review-contract.md. Extensions the web units need (decision
 * fields, matching_count, the decision endpoints) are proposals listed there.
 */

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
] as const;
export type CompareChangeType = (typeof COMPARE_CHANGE_TYPES)[number];

export const COMPARE_ORIGINS = ["human", "ai", "ai_edited"] as const;
export type CompareOrigin = (typeof COMPARE_ORIGINS)[number];

export const COMPARE_ENTITY_TYPES = ["class", "property", "individual"] as const;
export type CompareEntityType = (typeof COMPARE_ENTITY_TYPES)[number];

export const COMPARE_DECISIONS = ["accepted", "rejected", "undecided"] as const;
export type CompareDecisionFilter = (typeof COMPARE_DECISIONS)[number];
export type CompareDecision = "accepted" | "rejected";

export interface CompareEntity {
  iri: string;
  type: CompareEntityType;
  label: string | null;
}

export interface CompareItem {
  /** Stable hash of entity IRI + change type + property + language + value. */
  change_id: string;
  entity: CompareEntity;
  change_type: CompareChangeType;
  property: string | null;
  language: string | null;
  before: string | null;
  after: string | null;
  origin: CompareOrigin;
  batch_id: string | null;
  /** Reviewer mark for this base/head pair; null when undecided. */
  decision: CompareDecision | null;
  /** Reviewer's replacement for `after`; null when unedited. */
  edited_value: string | null;
}

export interface DecisionCounts {
  accepted: number;
  rejected: number;
  undecided: number;
}

export interface CompareSummary {
  by_change_type: Partial<Record<CompareChangeType, number>>;
  /** Keyed by BCP 47 tag; changes without a language are omitted. */
  by_language: Record<string, number>;
  by_origin: Partial<Record<CompareOrigin, number>>;
  by_decision: DecisionCounts;
  entities_changed: number;
  total_changes: number;
}

export interface CompareResponse {
  base: string;
  head: string;
  base_sha: string;
  head_sha: string;
  summary: CompareSummary;
  /** Changes matching the active filters, across every page. */
  matching_count: number;
  items: CompareItem[];
  next_cursor: string | null;
}

export interface CompareFilters {
  change_type?: readonly CompareChangeType[];
  language?: readonly string[];
  origin?: readonly CompareOrigin[];
  entity_type?: readonly CompareEntityType[];
  decision?: readonly CompareDecisionFilter[];
}

export interface CompareQuery extends CompareFilters {
  base: string;
  head: string;
  cursor?: string;
  limit?: number;
}

export interface DecisionMark {
  change_id: string;
  decision: CompareDecision | null;
  edited_value: string | null;
}

export interface ComparePair {
  base: string;
  head: string;
  base_sha: string;
  head_sha: string;
}

export interface DecisionResult {
  by_decision: DecisionCounts;
  /** The marks as they stood before this call, for every change it altered. */
  previous: DecisionMark[];
}

export interface BulkDecisionResult extends DecisionResult {
  affected: number;
}

export interface ComparePullRequestResult {
  pr_number: number;
  accepted_count: number;
  branch: string;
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
export const MAX_LANGUAGE_FILTERS = 50;
export const MAX_REVISION_SELECTION = 200;
export const MAX_INSTRUCTION_LENGTH = 2000;
export const MAX_EDITED_VALUE_LENGTH = 10_000;
const MAX_CURSOR_LENGTH = 4096;
const LANGUAGE_TAG = /^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/;

function includes<T extends string>(values: readonly T[], value: string): value is T {
  return (values as readonly string[]).includes(value);
}

export const isCompareChangeType = (value: string): value is CompareChangeType => includes(COMPARE_CHANGE_TYPES, value);
export const isCompareOrigin = (value: string): value is CompareOrigin => includes(COMPARE_ORIGINS, value);
export const isCompareEntityType = (value: string): value is CompareEntityType => includes(COMPARE_ENTITY_TYPES, value);
export const isCompareDecisionFilter = (value: string): value is CompareDecisionFilter => includes(COMPARE_DECISIONS, value);
export const isLanguageTag = (value: string) => value.length <= 35 && LANGUAGE_TAG.test(value);

/** Refs travel in URLs and query strings; reject empty, oversized, or control-character values. */
export function sanitizeRef(value: string | null | undefined) {
  if (!value || value.length > MAX_REF_LENGTH) return undefined;
  return /[\u0000-\u001f\u007f]/.test(value) ? undefined : value;
}

function sanitizeCursor(value: string | null | undefined) {
  return value && value.length <= MAX_CURSOR_LENGTH ? value : undefined;
}

/** Drop unknown and duplicate filter values so links can never send junk to the API. */
export function normalizeCompareFilters(filters: CompareFilters): Required<CompareFilters> {
  const unique = <T extends string>(values: readonly string[] | undefined, guard: (value: string) => value is T) =>
    [...new Set(values ?? [])].filter(guard);
  return {
    change_type: unique(filters.change_type, isCompareChangeType),
    language: [...new Set(filters.language ?? [])].filter(isLanguageTag).slice(0, MAX_LANGUAGE_FILTERS),
    origin: unique(filters.origin, isCompareOrigin),
    entity_type: unique(filters.entity_type, isCompareEntityType),
    decision: unique(filters.decision, isCompareDecisionFilter),
  };
}

export function compareQueryString({ base, head, cursor, limit, ...filters }: CompareQuery) {
  const params = new URLSearchParams();
  params.set("base", base);
  params.set("head", head);
  const safeCursor = sanitizeCursor(cursor);
  if (safeCursor) params.set("cursor", safeCursor);
  if (limit !== undefined) params.set("limit", String(Math.min(Math.max(1, Math.trunc(limit)), MAX_COMPARE_PAGE_SIZE)));
  for (const [key, values] of Object.entries(normalizeCompareFilters(filters))) {
    for (const value of values) params.append(key, value);
  }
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
  setDecisions(pair: ComparePair, marks: DecisionMark[]): Promise<DecisionResult>;
  setDecisionsByFilter(pair: ComparePair, decision: CompareDecision | null, filters: CompareFilters): Promise<BulkDecisionResult>;
  createPullRequest(pair: ComparePair, title: string): Promise<ComparePullRequestResult>;
  requestRevision(pair: ComparePair, changeIds: string[], instruction: string): Promise<RevisionResult>;
  listRefs(): Promise<CompareRefs>;
}

export function validateMarks(marks: DecisionMark[]) {
  for (const mark of marks) {
    if (mark.edited_value !== null && mark.edited_value.length > MAX_EDITED_VALUE_LENGTH) {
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

export function compareApi(projectId: string, token?: string): CompareBackend {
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
    setDecisions: (pair, marks) => {
      validateMarks(marks);
      return api.put<DecisionResult>(`${path}/decisions`, { ...pair, marks }, { headers });
    },
    setDecisionsByFilter: (pair, decision, filters) =>
      api.post<BulkDecisionResult>(`${path}/decisions/by-filter`, {
        ...pair, decision, filters: normalizeCompareFilters(filters),
      }, { headers }),
    createPullRequest: (pair, title) =>
      api.post<ComparePullRequestResult>(`${path}/pull-request`, { ...pair, title: title.trim() }, { headers }),
    requestRevision: (pair, changeIds, instruction) => {
      const text = validateRevisionRequest(changeIds, instruction);
      return api.post<RevisionResult>(`${path}/revisions`, { ...pair, change_ids: changeIds, instruction: text }, { headers });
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
