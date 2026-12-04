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
export type CompareDecisionFilter = (typeof COMPARE_DECISIONS)[number];
export type CompareDecision = Exclude<CompareDecisionFilter, "undecided">;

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
  stale: boolean;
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
  decision: CompareDecisionMark | null;
}

export type DecisionCounts = Partial<Record<CompareDecisionFilter, number>>;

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
}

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
  updated: number;
}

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

function includes<T extends string>(values: readonly T[], value: string): value is T {
  return (values as readonly string[]).includes(value);
}

export const isCompareChangeType = (value: string): value is CompareChangeType => includes(COMPARE_CHANGE_TYPES, value);
export const isCompareOrigin = (value: string): value is CompareOrigin => includes(COMPARE_ORIGINS, value);
export const isCompareDecisionFilter = (value: string): value is CompareDecisionFilter => includes(COMPARE_DECISIONS, value);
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
export function normalizeCompareFilters(filters: CompareFilters): Required<CompareFilters> {
  const unique = <T extends string>(values: readonly string[] | undefined, guard: (value: string) => value is T) =>
    [...new Set(values ?? [])].filter(guard);
  return {
    change_type: unique(filters.change_type, isCompareChangeType),
    language: [...new Set(filters.language ?? [])].filter(isFilterText).slice(0, MAX_FILTER_VALUES),
    origin: unique(filters.origin, isCompareOrigin),
    entity_type: [...new Set(filters.entity_type ?? [])].filter(isFilterText).slice(0, MAX_FILTER_VALUES),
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
  setDecisionsByFilter(pair: ComparePair, decision: CompareDecision, filters: CompareFilters, comment?: string): Promise<DecisionResult>;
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
    setDecisions: (pair, decisions) => {
      validateMarks(decisions);
      return api.put<DecisionResult>(`${path}/decisions`, { ...pair, decisions }, { headers });
    },
    setDecisionsByFilter: (pair, decision, filters, comment) =>
      api.post<DecisionResult>(`${path}/decisions/bulk`, {
        ...pair, decision, filters: normalizeCompareFilters(filters), comment,
      }, { headers }),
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
