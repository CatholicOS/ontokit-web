"use client";

import { useEffect, useMemo, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { useReviewMode, type ReviewModeValue } from "@/components/review/ReviewModeProvider";
import { MAX_COMPARE_PAGE_SIZE, needsRenewal, type CompareItem, type CompareTreeKind } from "@/lib/api/compare";
import { compareKey } from "@/lib/hooks/useCompare";
import { useReviewTree, useReviewTreeScope } from "@/lib/hooks/useReviewTree";
import type { EntityTreeNode, ReviewRowInfo } from "@/lib/ontology/types";
import { cn } from "@/lib/utils";
import { ReviewRowsProvider, type ReviewRowActions } from "./ChangedEntitiesContext";
import { EntityTree } from "./EntityTree";
import { treeItemId } from "./EntityTreeNode";

type Noun = "class" | "property" | "individual";
const PLURAL: Record<Noun, string> = { class: "classes", property: "properties", individual: "individuals" };
const number = (value: number) => value.toLocaleString("en-US");

function Skeleton({ noun }: { noun: Noun }) {
  return (
    <div className="space-y-2 px-3 py-3" aria-busy="true">
      <span className="sr-only">Loading changed {PLURAL[noun]}…</span>
      {[40, 56, 48].map((width, index) => (
        <div key={width} aria-hidden="true" className="h-4 animate-pulse rounded-sm bg-slate-200 motion-reduce:animate-none dark:bg-slate-700" style={{ width: `${width}%`, marginLeft: index ? 20 : 0 }} />
      ))}
    </div>
  );
}

/** R7: one switch between the changed branches and everything, shared by every tab. */
function ScopeSwitch({ noun, review, unplaced }: { noun: Noun; review: ReviewModeValue; unplaced?: { matching: number } | null }) {
  const { showAll, setShowAll } = useReviewTreeScope();
  const label = noun === "class" ? "Show every class" : noun === "property" ? "Show every property" : "Show every individual";
  return (
    <div className="top-0 z-10 space-y-1 border-b md:sticky border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800">
      <button
        type="button"
        role="switch"
        aria-checked={showAll}
        onClick={() => setShowAll(!showAll)}
        className="inline-flex cursor-pointer items-center gap-1.5 rounded-sm text-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600 max-md:min-h-11 dark:text-slate-200 dark:focus-visible:outline-primary-400"
      >
        <span aria-hidden="true" className={cn(
          "relative h-4 w-7 shrink-0 rounded-full transition-colors motion-reduce:transition-none",
          showAll ? "bg-primary-600 dark:bg-primary-500" : "bg-slate-400 dark:bg-slate-500",
        )}>
          <span className={cn(
            "absolute left-0.5 top-0.5 h-3 w-3 rounded-full bg-white shadow transition-transform motion-reduce:transition-none dark:bg-slate-100",
            showAll && "translate-x-3",
          )} />
        </span>
        {label}
      </button>
      {!!unplaced?.matching && (
        <p className="text-slate-600 dark:text-slate-400">
          {number(unplaced.matching)} {unplaced.matching === 1 ? "change sits" : "changes sit"} on unnamed axioms.{" "}
          <button
            type="button"
            onClick={() => review.setView("list")}
            className="rounded-sm font-medium text-primary-700 underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600 dark:text-primary-300"
          >
            See {unplaced.matching === 1 ? "it" : "them"} in List
          </button>
        </p>
      )}
    </div>
  );
}

function Empty({ noun, review }: { noun: Noun; review: ReviewModeValue }) {
  return (
    <div className="space-y-2 p-4 text-sm text-slate-700 dark:text-slate-300">
      {review.hasFilters ? (
        <>
          <p>No changed {PLURAL[noun]} match {review.scope}.</p>
          <Button type="button" size="sm" variant="outline" onClick={review.clearFilters}>Clear filters</Button>
        </>
      ) : (
        <p>This draft changes no {PLURAL[noun]}.</p>
      )}
    </div>
  );
}

function LoadError({ noun, onRetry }: { noun: Noun; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 p-4 text-sm text-red-700 dark:text-red-400">
      Could not load the changed {PLURAL[noun]}.
      <Button type="button" size="sm" variant="outline" onClick={onRetry}>Retry</Button>
    </div>
  );
}

function useRowActions(review: ReviewModeValue, retry: (rowId: string) => void, canDecide = true): ReviewRowActions {
  const allowed = review.canReview && canDecide;
  const { bulk } = review;
  return useMemo(() => ({
    canDecide: allowed,
    bulk: (decision, iri) => bulk(decision, iri),
    retry,
  }), [allowed, bulk, retry]);
}

export interface ReviewTreePaneProps {
  kind: CompareTreeKind;
  selectedIri?: string | null;
  onSelect: (iri: string) => void;
  /** Parents open in the full tree, so the rows under them carry marks. */
  expandedInFullTree?: readonly string[];
  /** The ordinary tree: shown with review marks when the switch is on. Receives a select handler that clears a ghost selection. */
  children: (onSelect: (iri: string) => void) => ReactNode;
}

/**
 * A tree tab in review mode (U9): the pruned tree of changed branches by
 * default, the ordinary tree with the same marks behind the switch. Outside
 * review it renders the ordinary tree untouched.
 */
export function ReviewTreePane(props: ReviewTreePaneProps) {
  const review = useReviewMode();
  return review ? <ActiveTreePane {...props} review={review} /> : <>{props.children(props.onSelect)}</>;
}

function ActiveTreePane({ kind, selectedIri, onSelect, expandedInFullTree, children, review }: ReviewTreePaneProps & { review: ReviewModeValue }) {
  const { showAll } = useReviewTreeScope();
  const tree = useReviewTree(review, { kind, selectedIri, extraParents: showAll ? expandedInFullTree : undefined });
  const actions = useRowActions(review, tree.retry);

  // Previous and Next walk the order of the tree the reviewer is in.
  const { setTreeKind } = review;
  useEffect(() => { setTreeKind(kind); }, [setTreeKind, kind]);

  // Bring the current change's row into view when Previous or Next lands on it.
  const { selectedRowId } = tree;
  const { focusRequest } = review;
  useEffect(() => {
    if (selectedRowId) document.getElementById(treeItemId(selectedRowId))?.scrollIntoView({ block: "nearest" });
  }, [selectedRowId, focusRequest]);

  const { select, selectLive } = tree;
  const selectLiveRow = useMemo(() => (iri: string) => { selectLive(); onSelect(iri); }, [selectLive, onSelect]);

  return (
    <ReviewRowsProvider marks={tree.marks} actions={actions}>
      <ScopeSwitch noun={kind} review={review} unplaced={tree.unplaced} />
      {showAll ? children(selectLiveRow)
        : tree.isLoading ? <Skeleton noun={kind} />
        : tree.isError ? <LoadError noun={kind} onRetry={() => tree.retry()} />
        : !tree.nodes?.length ? <Empty noun={kind} review={review} />
        : (
          <EntityTree
            nodes={tree.nodes}
            label={kind === "class" ? "Changed classes" : "Changed properties"}
            selectedIri={selectedIri}
            selectedRowId={tree.selectedRowId}
            onSelect={(iri, rowId) => { select(rowId ?? iri); onSelect(iri); }}
            onExpand={tree.expand}
            onCollapse={tree.collapse}
            enableKeyboardNav
            rowMenus
          />
        )}
    </ReviewRowsProvider>
  );
}

// ---- Individuals: a flat list of the ones the draft changes (R11) ----

const undecided = (item: CompareItem) => !item.decision || item.decision.decision === "pending" || needsRenewal(item.decision);

function individualRows(items: CompareItem[]): EntityTreeNode[] {
  const rows = new Map<string, EntityTreeNode & { review: ReviewRowInfo }>();
  for (const item of items) {
    let row = rows.get(item.entity.iri);
    if (!row) {
      row = {
        iri: item.entity.iri, label: item.entity.label ?? item.entity.iri, children: [], isExpanded: false, isLoading: false,
        hasChildren: false, entityType: "individual",
        review: { status: "changed", ghost: false, movedFrom: [], movedTo: [], matching: 0, undecided: 0, selfMatching: 0, selfUndecided: 0, ai: false },
      };
      rows.set(item.entity.iri, row);
    }
    const info = row.review;
    if (item.change_type === "entity_added") info.status = "added";
    if (item.change_type === "entity_removed") { info.status = "removed"; info.ghost = true; }
    info.matching += 1;
    info.selfMatching += 1;
    if (undecided(item)) { info.undecided += 1; info.selfUndecided += 1; }
    if (item.origin !== "human") info.ai = true;
  }
  return [...rows.values()].sort((left, right) => left.label.localeCompare(right.label));
}

type IndividualPaneProps = Pick<ReviewTreePaneProps, "selectedIri" | "onSelect" | "children">;

export function ReviewIndividualPane(props: IndividualPaneProps) {
  const review = useReviewMode();
  return review ? <ActiveIndividualPane {...props} review={review} /> : <>{props.children(props.onSelect)}</>;
}

function ActiveIndividualPane({ selectedIri, onSelect, children, review }: IndividualPaneProps & { review: ReviewModeValue }) {
  const { showAll } = useReviewTreeScope();
  const tree = useReviewTree(review, { kind: "class", enabled: false });
  const { projectId, viewer, backend } = review;
  const { base, head, filters } = review.state;
  const wanted = !filters.entity_type.length || filters.entity_type.includes("individual");
  const page = useQuery({
    queryKey: [...compareKey(projectId, viewer), "diff", "individuals", base, head, filters],
    queryFn: () => backend.compare({ ...filters, entity_type: ["individual"], base, head, limit: MAX_COMPARE_PAGE_SIZE }),
    enabled: viewer !== null && wanted,
    staleTime: 30_000,
    retry: false,
  });
  const nodes = useMemo(() => individualRows(page.data?.items ?? []), [page.data]);
  const marks = useMemo(() => new Map(nodes.map((node) => [node.iri, node.review!])), [nodes]);
  const actions = useRowActions(review, tree.retry, false);
  const { select, selectLive } = tree;
  const selectLiveRow = useMemo(() => (iri: string) => { selectLive(); onSelect(iri); }, [selectLive, onSelect]);

  return (
    <ReviewRowsProvider marks={marks} actions={actions}>
      <ScopeSwitch noun="individual" review={review} />
      {showAll ? children(selectLiveRow)
        : !wanted ? <Empty noun="individual" review={review} />
        : page.isPending ? <Skeleton noun="individual" />
        : page.isError ? <LoadError noun="individual" onRetry={() => void page.refetch()} />
        : !nodes.length ? <Empty noun="individual" review={review} />
        : (
          <>
            <EntityTree
              nodes={nodes}
              label="Changed individuals"
              selectedIri={selectedIri}
              onSelect={(iri) => {
                const row = nodes.find((node) => node.iri === iri);
                if (row?.review?.ghost) select(`${iri}\u001fghost`); else selectLive();
                onSelect(iri);
              }}
              onExpand={() => {}}
              onCollapse={() => {}}
              enableKeyboardNav
              rowMenus
            />
            {page.data?.next_cursor && (
              <p className="px-3 py-2 text-xs text-slate-600 dark:text-slate-400">
                Showing the individuals behind the first {number(page.data.items.length)} changes. List shows every change.
              </p>
            )}
          </>
        )}
    </ReviewRowsProvider>
  );
}
