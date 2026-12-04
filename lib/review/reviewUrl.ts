import { normalizeCompareFilters, sanitizeRef, type CompareFilters, type NormalizedCompareFilters } from "@/lib/api/compare";

/**
 * Review state rides on the URL (KTD10), so a review link is shareable and a
 * switch between Tree, Graph, and List keeps the filters and the current change.
 */

export const REVIEW_VIEWS = ["tree", "graph", "list"] as const;
export type ReviewView = (typeof REVIEW_VIEWS)[number];

/** The filter keys the List view already keeps in its URL. */
export const REVIEW_FILTER_KEYS = ["change_type", "language", "origin", "entity_type", "decision"] as const;
export type ReviewFilterKey = (typeof REVIEW_FILTER_KEYS)[number];

const CHANGE_ID = /^[0-9a-f]{8,64}$/;

export interface ReviewUrlState {
  /** `review=1` with a usable base and head. */
  active: boolean;
  base: string | undefined;
  head: string | undefined;
  filters: NormalizedCompareFilters;
  /** The change the reviewer is on. */
  change: string | undefined;
  view: ReviewView;
}

export function readReviewParams(params: URLSearchParams): ReviewUrlState {
  const base = sanitizeRef(params.get("base"));
  const head = sanitizeRef(params.get("head"));
  const view = params.get("view");
  const change = params.get("change") ?? "";
  return {
    active: params.get("review") === "1" && !!base && !!head,
    base,
    head,
    filters: normalizeCompareFilters(Object.fromEntries(REVIEW_FILTER_KEYS.map((key) => [key, params.getAll(key)])) as CompareFilters),
    change: CHANGE_ID.test(change) ? change : undefined,
    view: (REVIEW_VIEWS as readonly string[]).includes(view ?? "") ? view as ReviewView : "tree",
  };
}

export interface ReviewUrlPatch {
  base?: string;
  head?: string;
  filters?: CompareFilters;
  change?: string | null;
  view?: ReviewView;
}

/** Merge a patch into a copy of the current params; every unrelated key survives. */
export function writeReviewParams(current: URLSearchParams, patch: ReviewUrlPatch): URLSearchParams {
  const next = new URLSearchParams(current);
  next.set("review", "1");
  if (patch.base !== undefined) next.set("base", patch.base);
  if (patch.head !== undefined) next.set("head", patch.head);
  if (patch.filters) {
    const filters = normalizeCompareFilters(patch.filters);
    for (const key of REVIEW_FILTER_KEYS) {
      next.delete(key);
      for (const value of filters[key]) next.append(key, value);
    }
  }
  if (patch.change === null) next.delete("change");
  else if (patch.change !== undefined) next.set("change", patch.change);
  if (patch.view === "tree") next.delete("view");
  else if (patch.view) next.set("view", patch.view);
  return next;
}

/** Drop every review key, leaving the editor's own params in place. */
export function clearReviewParams(current: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(current);
  for (const key of ["review", "base", "head", "change", "view", ...REVIEW_FILTER_KEYS]) next.delete(key);
  return next;
}

type Pair = { base: string; head: string };

/** The review link for a pair: the editor for Tree and Graph, the compare page for List. */
export function reviewHref(projectId: string, { base, head, filters, change, view = "tree" }: Pair & Omit<ReviewUrlPatch, "base" | "head">) {
  const params = writeReviewParams(new URLSearchParams(), { base, head, filters, change, view });
  const project = `/projects/${encodeURIComponent(projectId)}`;
  if (view !== "list") return `${project}/editor?${params}`;
  params.delete("review");
  params.delete("view");
  return `${project}/compare?${params}`;
}

const resumeKey = (projectId: string, { base, head }: Pair) => `ontokit:review:last-change:${projectId}:${base}:${head}`;
const branchKey = (projectId: string) => `ontokit:review:prior-branch:${projectId}`;

function storage(kind: "localStorage" | "sessionStorage") {
  try {
    return typeof window === "undefined" ? undefined : window[kind];
  } catch {
    return undefined;
  }
}

/** R20: the reviewer's last change per project, base, and head. The URL wins when it names one. */
export function readResumeChange(projectId: string, pair: Pair) {
  try {
    const value = storage("localStorage")?.getItem(resumeKey(projectId, pair)) ?? "";
    return CHANGE_ID.test(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

export function writeResumeChange(projectId: string, pair: Pair, change: string | undefined) {
  try {
    if (change) storage("localStorage")?.setItem(resumeKey(projectId, pair), change);
    else storage("localStorage")?.removeItem(resumeKey(projectId, pair));
  } catch { /* storage is a convenience; review works without it */ }
}

/** The branch the reviewer worked on before entering review; Exit restores it. */
export function savePriorBranch(projectId: string, branch: string) {
  try {
    const store = storage("sessionStorage");
    if (store && !store.getItem(branchKey(projectId))) store.setItem(branchKey(projectId), branch);
  } catch { /* see above */ }
}

export function takePriorBranch(projectId: string) {
  try {
    const store = storage("sessionStorage");
    const value = sanitizeRef(store?.getItem(branchKey(projectId)));
    store?.removeItem(branchKey(projectId));
    return value;
  } catch {
    return undefined;
  }
}
