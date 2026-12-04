import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useQueries } from "@tanstack/react-query";
import type {
  CompareBackend,
  CompareItem,
  CompareOrigin,
  CompareTreeKind,
  CompareTreeNode,
  CompareTreeResponse,
  NormalizedCompareFilters,
} from "@/lib/api/compare";
import { compareKey } from "@/lib/hooks/useCompare";
import type { EntityTreeNode, ReviewRowInfo } from "@/lib/ontology/types";
import { getLocalName } from "@/lib/utils";

/**
 * The pruned review tree (KTD12): only the branches a draft changes, loaded
 * one level at a time from the API's tree endpoint. The API owns every count
 * (KTD3), so a collapsed ancestor shows its whole subtree's total however few
 * rows are on screen.
 */

/** The slice of review mode this hook reads; `ReviewModeValue` satisfies it. */
export interface ReviewTreeSource {
  projectId: string;
  backend: CompareBackend;
  viewer: string | null;
  state: { base: string; head: string; filters: NormalizedCompareFilters };
  current: CompareItem | undefined;
  focusRequest: number;
}

export interface UseReviewTreeOptions {
  kind: CompareTreeKind;
  selectedIri?: string | null;
  /** Load nothing, for example while another tab shows. */
  enabled?: boolean;
  /** Parents expanded in the full tree; their levels load so the rows there carry marks too. */
  extraParents?: readonly string[];
}

const SEP = "\u001f";
const GHOST = `${SEP}ghost`;
const ROOT = "";
const AI_ORIGINS: readonly CompareOrigin[] = ["ai", "ai_edited"];
/** Cap on levels requested for the full tree's marks, so "expand all" cannot flood the API. */
const MAX_MARK_LEVELS = 200;

const isGhost = (node: CompareTreeNode) => node.status === "removed" || node.status === "moved_from";
const rowIdOf = (parentRowId: string | undefined, node: CompareTreeNode) =>
  `${parentRowId === undefined ? "" : `${parentRowId}${SEP}`}${node.iri}${isGhost(node) ? GHOST : ""}`;
/** The entity a row shows. */
export const rowIri = (rowId: string) => rowId.replace(GHOST, "").split(SEP).at(-1)!;
const rowIsGhost = (rowId: string) => rowId.endsWith(GHOST);
const parentRow = (rowId: string) => {
  const cut = rowId.replace(GHOST, "").lastIndexOf(SEP);
  return cut < 0 ? undefined : rowId.slice(0, cut);
};

// ---- Shared view state: one switch and one ghost selection for every tab ----

function createStore<T>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next: T) {
      if (Object.is(next, value)) return;
      value = next;
      for (const notify of listeners) notify();
    },
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => { listeners.delete(notify); };
    },
  };
}

const fullTreeStore = createStore(false);
const ghostStore = createStore<string | null>(null);

/** R7: the one switch between changed branches only and every class. */
export function useReviewTreeScope() {
  const showAll = useSyncExternalStore(fullTreeStore.subscribe, fullTreeStore.get, () => false);
  return { showAll, setShowAll: fullTreeStore.set };
}

/** A view other than the tree (the graph) says whether the class it selected is a ghost, read from the base. */
export function selectReviewGhost(iri: string | null) {
  ghostStore.set(iri);
}

/** Test seam: forget the switch and the ghost selection. */
export function resetReviewTreeState() {
  fullTreeStore.set(false);
  ghostStore.set(null);
}

/**
 * KTD13: the ref an entity's detail loads from. A removed class and the old
 * place of a moved class load from the base; everything else loads from `branch`.
 */
export function useReviewDetailRef(
  review: { ghostRef: string; current: CompareItem | undefined } | null,
  selectedIri: string | null | undefined,
  branch: string | undefined,
) {
  const ghostIri = useSyncExternalStore(ghostStore.subscribe, ghostStore.get, () => null);
  if (!review || !selectedIri) return branch;
  const removedByCurrent = review.current?.entity.iri === selectedIri && review.current.change_type === "entity_removed";
  return ghostIri === selectedIri || removedByCurrent ? review.ghostRef : branch;
}

interface Level {
  data: CompareTreeResponse | undefined;
  isPending: boolean;
  isError: boolean;
  refetch: () => unknown;
}

function infoOf(node: CompareTreeNode, ai: boolean, labels: ReadonlyMap<string, string>, loadFailed: boolean): ReviewRowInfo {
  const name = (iri: string) => labels.get(iri) ?? getLocalName(iri);
  return {
    status: node.status,
    ghost: isGhost(node),
    movedFrom: node.moved_from.map(name),
    movedTo: node.moved_to.map(name),
    matching: node.counts.matching,
    undecided: node.counts.undecided,
    selfMatching: node.counts.self_matching,
    selfUndecided: node.counts.self_undecided,
    ai,
    ...(loadFailed ? { loadFailed } : {}),
  };
}

interface Pin { parentRowId: string | undefined; node: CompareTreeNode; ai: boolean }

export function useReviewTree(review: ReviewTreeSource | null, { kind, selectedIri, enabled = true, extraParents }: UseReviewTreeOptions) {
  const active = !!review && enabled;
  const { projectId = "", backend, viewer = null, focusRequest = 0 } = review ?? {};
  const { base, head, filters } = review?.state ?? {};
  const filtersKey = JSON.stringify(filters ?? null);
  const scopeKey = JSON.stringify([projectId, viewer, base, head, kind]);

  /** Expanded rows, each with the entity whose children it shows. */
  const [expandedState, setExpandedState] = useState<{ scope: string; rows: ReadonlyMap<string, string> }>({ scope: scopeKey, rows: new Map() });
  const expanded = useMemo(
    () => (expandedState.scope === scopeKey ? expandedState.rows : new Map<string, string>()),
    [expandedState, scopeKey],
  );
  const setExpanded = useCallback((change: (rows: ReadonlyMap<string, string>) => ReadonlyMap<string, string>) => {
    setExpandedState((previous) => ({ scope: scopeKey, rows: change(previous.scope === scopeKey ? previous.rows : new Map()) }));
  }, [scopeKey]);

  const parents = useMemo(() => {
    const wanted = new Set<string>([ROOT, ...expanded.values()]);
    for (const iri of (extraParents ?? []).slice(0, MAX_MARK_LEVELS)) wanted.add(iri);
    return [...wanted];
  }, [expanded, extraParents]);

  // AI marks: the same levels, narrowed to AI origins. Skipped when the origin filter already settles it.
  const aiOrigins = useMemo(() => {
    const chosen = filters?.origin ?? [];
    return chosen.length ? AI_ORIGINS.filter((origin) => chosen.includes(origin)) : [...AI_ORIGINS];
  }, [filters]);
  const everyMatchIsAi = !!filters?.origin.length && aiOrigins.length === filters.origin.length;
  const needsAiLevels = aiOrigins.length > 0 && !everyMatchIsAi;

  const levelQuery = (parent: string, ai: boolean) => ({
    // Under the "diff" prefix, so one invalidation after a write refreshes tree, detail, and graph.
    queryKey: [...compareKey(projectId, viewer), "diff", ai ? "tree-ai" : "tree", base, head, kind, filters, parent],
    queryFn: () => backend!.tree({
      ...filters, ...(ai ? { origin: aiOrigins } : {}),
      base: base!, head: head!, kind, ...(parent === ROOT ? {} : { parent }),
    }),
    enabled: active && viewer !== null && (!ai || needsAiLevels),
    staleTime: 30_000,
    retry: false,
  });
  const results = useQueries({ queries: parents.map((parent) => levelQuery(parent, false)) });
  const aiResults = useQueries({ queries: parents.map((parent) => levelQuery(parent, true)) });

  const levels = new Map<string, Level>();
  const aiIris = new Set<string>();
  const labels = new Map<string, string>();
  parents.forEach((parent, index) => {
    const { data, isPending, isError, refetch } = results[index];
    levels.set(parent, { data, isPending, isError, refetch });
    for (const node of data?.nodes ?? []) labels.set(node.iri, node.label);
    for (const node of aiResults[index].data?.nodes ?? []) if (node.counts.self_matching > 0) aiIris.add(rowIdOf(parent, node));
  });
  const isAi = (parent: string, node: CompareTreeNode) => (everyMatchIsAi ? node.counts.self_matching > 0 : aiIris.has(rowIdOf(parent, node)));
  // The data's identity stands for "something a row shows changed".
  const dataKey = results.map((result) => result.dataUpdatedAt).join(",") + aiResults.map((result) => result.dataUpdatedAt).join(",")
    + results.map((result) => result.status).join(",");

  const [clickedRow, setClickedRow] = useState<string>();
  const wantGhost = !!review?.current && review.current.entity.iri === selectedIri
    && (review.current.change_type === "entity_removed");

  // ---- Rows that stay after a decision (R12): the selection and its ancestors ----
  const [pins, setPins] = useState<{ key: string; rows: ReadonlyMap<string, Pin> }>({ key: "", rows: new Map() });

  function build(parent: string, parentRowId: string | undefined, trail: ReadonlySet<string>, held: ReadonlyMap<string, Pin>): EntityTreeNode[] {
    const level = levels.get(parent);
    if (!level?.data) return [];
    const listed = [...level.data.nodes];
    const present = new Set(listed.map((node) => rowIdOf(parentRowId, node)));
    const kept = new Map<CompareTreeNode, Pin>();
    for (const [rowId, pin] of held) {
      if (pin.parentRowId !== parentRowId || present.has(rowId)) continue;
      // Decided and filtered out, but still where the reviewer is looking.
      const node = { ...pin.node, counts: { matching: 0, undecided: 0, self_matching: 0, self_undecided: 0 } };
      listed.push(node);
      kept.set(node, pin);
    }
    if (kept.size) listed.sort((left, right) => left.label.localeCompare(right.label) || left.iri.localeCompare(right.iri));
    return listed.map((node): EntityTreeNode => {
      const rowId = rowIdOf(parentRowId, node);
      const open = expanded.has(rowId) && !trail.has(node.iri);
      const below = open ? levels.get(node.iri) : undefined;
      return {
        iri: node.iri,
        rowId,
        label: node.label,
        entityType: kind,
        hasChildren: node.has_children && !trail.has(node.iri),
        isExpanded: open,
        isLoading: open && !!below?.isPending,
        children: open ? build(node.iri, rowId, new Set([...trail, node.iri]), held) : [],
        review: infoOf(node, kept.get(node)?.ai ?? isAi(parent, node), labels, open && !!below?.isError),
      };
    });
  }

  const visibleRows = (nodes: EntityTreeNode[], into: EntityTreeNode[] = []) => {
    for (const node of nodes) {
      into.push(node);
      visibleRows(node.children, into);
    }
    return into;
  };

  const draft = active ? build(ROOT, undefined, new Set(), pins.rows) : [];
  const rows = visibleRows(draft);
  const matches = rows.filter((row) => row.iri === selectedIri);
  const selectedRowId = !selectedIri ? undefined
    : (clickedRow !== undefined && matches.some((row) => row.rowId === clickedRow) ? clickedRow : undefined)
      ?? (matches.find((row) => row.review!.ghost === wantGhost) ?? matches[0])?.rowId;

  // Pin the selection's path as the API last described it; a new selection, a step, or a filter change lets go.
  const pinKey = JSON.stringify([scopeKey, selectedRowId ?? null, focusRequest, filtersKey]);
  const path = new Map<string, Pin>();
  for (let rowId = selectedRowId; rowId !== undefined; rowId = parentRow(rowId)) {
    const parentRowId = parentRow(rowId);
    const level = levels.get(parentRowId === undefined ? ROOT : rowIri(parentRowId));
    const node = level?.data?.nodes.find((candidate) => rowIdOf(parentRowId, candidate) === rowId);
    if (node) path.set(rowId, { parentRowId, node, ai: isAi(parentRowId === undefined ? ROOT : rowIri(parentRowId), node) });
  }
  if (pins.key !== pinKey) {
    setPins({ key: pinKey, rows: path });
  } else if ([...path].some(([rowId, pin]) => pins.rows.get(rowId)?.node !== pin.node || pins.rows.get(rowId)?.ai !== pin.ai)) {
    setPins({ key: pinKey, rows: new Map([...pins.rows, ...path]) });
  }

  // eslint-disable-next-line react-hooks/exhaustive-deps -- `dataKey` and the keys below stand for every input `build` reads.
  const nodes = useMemo(() => draft, [dataKey, expanded, pins, scopeKey, filtersKey, active]);

  // ---- Reveal a selection that is not on screen (Next, a shared link) ----
  const rootsReady = !!levels.get(ROOT)?.data;
  const hidden = active && rootsReady && !!selectedIri && matches.length === 0;
  const revealKey = hidden ? JSON.stringify([scopeKey, selectedIri, focusRequest, filtersKey, wantGhost]) : "";
  useEffect(() => {
    if (!revealKey || !backend || !base || !head || !selectedIri) return;
    let alive = true;
    backend.locate({ base, head, entity: selectedIri, kind }).then(({ paths }) => {
      const found = wantGhost ? paths.at(-1) : paths[0];
      if (!alive || !found) return;
      setExpanded((current) => {
        const next = new Map(current);
        let rowId: string | undefined;
        for (const iri of found.slice(0, -1)) {
          rowId = rowId === undefined ? iri : `${rowId}${SEP}${iri}`;
          next.set(rowId, iri);
        }
        return next;
      });
    }).catch(() => { /* an entity of another kind, or one the filters hide: nothing to reveal */ });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `revealKey` names every input.
  }, [revealKey]);

  const expand = useCallback((rowId: string) => {
    setExpanded((current) => new Map(current).set(rowId, rowIri(rowId)));
  }, [setExpanded]);
  const collapse = useCallback((rowId: string) => {
    setExpanded((current) => {
      const next = new Map(current);
      next.delete(rowId);
      return next;
    });
  }, [setExpanded]);
  /** Note which row the reviewer chose, so a ghost loads from the base and the right copy highlights. */
  const select = useCallback((rowId: string) => {
    setClickedRow(rowId);
    ghostStore.set(rowIsGhost(rowId) ? rowIri(rowId) : null);
  }, []);
  /** A row from outside the pruned tree (the full tree, search) is never a ghost. */
  const selectLive = useCallback(() => {
    setClickedRow(undefined);
    ghostStore.set(null);
  }, []);
  const retry = useCallback((rowId?: string) => {
    void levels.get(rowId === undefined ? ROOT : rowIri(rowId))?.refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reads the levels of the render that drew the Retry control.
  }, [dataKey]);

  /** Marks by entity, for a tree that is not pruned. Ghosts have no row there. */
  const marks = useMemo(() => {
    const byIri = new Map<string, ReviewRowInfo>();
    for (const [parent, level] of levels) {
      for (const node of level.data?.nodes ?? []) {
        if (!isGhost(node) && !byIri.has(node.iri)) byIri.set(node.iri, infoOf(node, isAi(parent, node), labels, false));
      }
    }
    return byIri as ReadonlyMap<string, ReviewRowInfo>;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- see `nodes`.
  }, [dataKey, scopeKey, filtersKey, active]);

  const roots = levels.get(ROOT);
  return {
    active,
    /** The pruned tree; `null` outside review. */
    nodes: active ? nodes : null,
    marks,
    isLoading: active && !!roots?.isPending,
    isError: active && !!roots?.isError,
    /** Changes on no named entity of this kind (R11); they show only in the List view. */
    unplaced: roots?.data?.unplaced ?? null,
    selectedRowId,
    expand,
    collapse,
    select,
    selectLive,
    retry,
  };
}

export type ReviewTree = ReturnType<typeof useReviewTree>;
