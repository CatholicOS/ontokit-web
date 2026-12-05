"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Check, ChevronLeft, ChevronRight, GitPullRequest, History, LogOut, SlidersHorizontal, Unlink, X } from "lucide-react";
import { CompareDigest } from "@/components/compare/CompareControls";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { NEEDS_RENEWAL } from "@/lib/api/compare";
import { ApiError } from "@/lib/api/client";
import {
  CHANGE_TYPE_LABELS,
  DECISION_FILTER_LABELS,
  ENTITY_TYPE_FILTER_LABELS,
  ORIGIN_FILTER_LABELS,
  confirmationCopy,
  countLabel,
  languageName,
} from "@/lib/compare/format";
import { POLICY_LABELS, leftOutNeedsParent, needsParentLabel } from "@/lib/compare/orphans";
import { REVIEW_FILTER_KEYS, type ReviewFilterKey, type ReviewView } from "@/lib/review/reviewUrl";
import { cn } from "@/lib/utils";
import { OrphanDialog } from "./OrphanDialog";
import { useReviewMode } from "./ReviewModeProvider";

const focusRing = "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 dark:focus-visible:ring-primary-400";
const number = (value: number) => value.toLocaleString("en-US");

function filterLabel(key: ReviewFilterKey, value: string) {
  if (key === "language") return languageName(value);
  if (key === "change_type") return CHANGE_TYPE_LABELS[value as keyof typeof CHANGE_TYPE_LABELS] ?? value;
  if (key === "origin") return `From ${ORIGIN_FILTER_LABELS[value as keyof typeof ORIGIN_FILTER_LABELS] ?? value}`;
  if (key === "entity_type") return ENTITY_TYPE_FILTER_LABELS[value] ?? value;
  return DECISION_FILTER_LABELS[value as keyof typeof DECISION_FILTER_LABELS] ?? value;
}

/**
 * The meter reads like a diff gutter: accepted and rejected fill solid from the
 * left, and the hatched remainder shows what is still open.
 */
function ProgressMeter({ counts }: { counts: { accepted: number; rejected: number; decided: number; total: number } | undefined }) {
  const share = (value: number) => (counts?.total ? `${(value / counts.total) * 100}%` : "0%");
  return (
    <div className="min-w-0" aria-busy={!counts}>
      <p data-testid="review-progress" className="whitespace-nowrap text-sm text-slate-900 dark:text-white">
        {counts ? (
          <>
            <span className="font-semibold tabular-nums">{number(counts.decided)}</span> of{" "}
            <span className="font-semibold tabular-nums">{number(counts.total)}</span> decided
          </>
        ) : (
          <>
            <span aria-hidden="true" className="inline-block h-3 w-24 animate-pulse rounded-sm bg-slate-200 align-middle motion-reduce:animate-none dark:bg-slate-700" />
            <span className="sr-only">Loading counts</span>
          </>
        )}
      </p>
      <div
        aria-hidden="true"
        className="mt-1 flex h-1.5 w-40 overflow-hidden rounded-full bg-[repeating-linear-gradient(135deg,var(--color-slate-300)_0_2px,transparent_2px_5px)] ring-1 ring-inset ring-slate-300 max-md:w-28 dark:bg-[repeating-linear-gradient(135deg,var(--color-slate-600)_0_2px,transparent_2px_5px)] dark:ring-slate-600"
      >
        <div className="bg-emerald-600 transition-[width] duration-300 motion-reduce:transition-none" style={{ width: share(counts?.accepted ?? 0) }} />
        <div className="bg-slate-500 transition-[width] duration-300 motion-reduce:transition-none dark:bg-slate-400" style={{ width: share(counts?.rejected ?? 0) }} />
      </div>
      {counts && (
        <p className="sr-only">{number(counts.accepted)} accepted, {number(counts.rejected)} rejected, {number(counts.total - counts.decided)} undecided.</p>
      )}
    </div>
  );
}

function ViewSwitch({ view, onChange }: { view: ReviewView; onChange: (view: ReviewView) => void }) {
  const option = (value: ReviewView, label: string) => (
    <button
      key={value}
      type="button"
      aria-pressed={view === value}
      onClick={() => { if (view !== value) onChange(value); }}
      className={cn(
        "h-8 px-3 text-sm font-medium first:rounded-l-md last:rounded-r-md max-md:h-11", focusRing, "focus-visible:z-10",
        view === value
          ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
          : "bg-white text-slate-700 hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700",
      )}
    >
      {label}
    </button>
  );
  return (
    <div role="group" aria-label="Review view" className="inline-flex divide-x divide-slate-300 rounded-md border border-slate-300 dark:divide-slate-600 dark:border-slate-600">
      {option("tree", "Tree")}
      {option("graph", "Graph")}
      {option("list", "List")}
    </div>
  );
}

export function ReviewBar({ onHeightChange }: { onHeightChange?: (height: number) => void }) {
  const review = useReviewMode();
  const bar = useRef<HTMLElement>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [confirmingPullRequest, setConfirmingPullRequest] = useState(false);

  const active = !!review;
  useEffect(() => {
    const element = bar.current;
    if (!active || !element || !onHeightChange) return;
    const report = () => onHeightChange(element.offsetHeight);
    report();
    if (typeof ResizeObserver === "undefined") return () => onHeightChange(0);
    const observer = new ResizeObserver(report);
    observer.observe(element);
    return () => { observer.disconnect(); onHeightChange(0); };
  }, [active, onHeightChange]);

  if (!review) return null;
  const { session, state, canReview, scope, hasFilters, projectId } = review;
  const { counts, confirmation, bulkFailure, needsRenewalCount = 0, needsParentCount = 0 } = session;
  const remembered = session.rememberedOrphanPolicy;
  const samePair = state.base === state.head;
  const tooLarge = session.loadError instanceof ApiError && session.loadError.status === 413;
  const empty = samePair || counts?.total === 0;
  const undecided = counts ? counts.total - counts.decided : 0;
  const renewalOn = state.filters.decision.includes(NEEDS_RENEWAL);
  const activeFilters = REVIEW_FILTER_KEYS.flatMap((key) => (state.filters[key] as readonly string[]).map((value) => ({ key, value })));
  const bulkOff = session.blocked || empty || !session.matching;
  const existing = session.existingPullRequest;
  const pullRequestOff = session.blocked || empty || !counts?.accepted;
  const allDecided = !!counts && counts.total > 0 && undecided === 0 && !session.pullRequest;
  const copy = confirmation && confirmationCopy(confirmation);

  const bulkButtons = (className?: string) => (
    <div className={cn("flex gap-2", className)}>
      <Button type="button" size="sm" variant="outline" disabled={bulkOff} onClick={() => { setFiltersOpen(false); review.bulk("accepted"); }} className="gap-1 max-md:h-11 max-md:flex-1">
        <Check aria-hidden="true" className="h-4 w-4" />
        Accept shown
      </Button>
      <Button type="button" size="sm" variant="outline" disabled={bulkOff} onClick={() => { setFiltersOpen(false); review.bulk("rejected"); }} className="gap-1 max-md:h-11 max-md:flex-1">
        <X aria-hidden="true" className="h-4 w-4" />
        Reject shown
      </Button>
    </div>
  );

  return (
    <section
      ref={bar}
      aria-label="Review"
      data-testid="review-bar"
      className="relative border-b border-slate-300 bg-white shadow-[inset_4px_0_0_var(--color-primary-600)] dark:border-slate-700 dark:bg-slate-800"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2 pl-5 pr-3">
        <div className="min-w-0 max-md:order-1">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Review</h2>
          <p className="max-w-56 truncate text-xs xl:max-w-96 text-slate-600 max-md:hidden dark:text-slate-400" title={`${state.head} into ${state.base}`}>
            <bdi>{state.head}</bdi> into <bdi>{state.base}</bdi>
          </p>
        </div>

        <div className="flex items-center gap-3 max-md:order-2">
          <ProgressMeter counts={empty ? { accepted: 0, rejected: 0, decided: 0, total: 0 } : counts} />
          {needsRenewalCount > 0 && (
            <button
              type="button"
              aria-pressed={renewalOn}
              onClick={() => review.setFilter("decision", renewalOn ? [] : [NEEDS_RENEWAL])}
              title="Decisions that no longer match the draft. Show them to decide again."
              className={cn(
                "inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-md border px-2 text-sm font-medium max-md:h-11", focusRing,
                renewalOn
                  ? "border-amber-700 bg-amber-700 text-white"
                  : "border-amber-400 bg-amber-50 text-amber-950 hover:bg-amber-100 dark:border-amber-600 dark:bg-amber-950/40 dark:text-amber-100 dark:hover:bg-amber-900/60",
              )}
            >
              <History aria-hidden="true" className="h-4 w-4" />
              {needsRenewalCount === 1 ? "1 needs renewal" : `${number(needsRenewalCount)} need renewal`}
            </button>
          )}
          {needsParentCount > 0 && (
            <button
              type="button"
              data-testid="review-needs-parent"
              onClick={() => void review.goToNeedsParent()}
              title="These classes stay out of the pull request until each has a parent. Go to the first."
              className={cn(
                "inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-md border border-amber-400 bg-amber-50 px-2 text-sm font-medium text-amber-950 hover:bg-amber-100 max-md:h-11 dark:border-amber-600 dark:bg-amber-950/40 dark:text-amber-100 dark:hover:bg-amber-900/60", focusRing,
              )}
            >
              <Unlink aria-hidden="true" className="h-4 w-4" />
              {needsParentCount === 1 ? "1 needs parent" : `${number(needsParentCount)} need parent`}
            </button>
          )}
        </div>

        <div role="group" aria-label="Move between changes" className="flex items-center gap-1 max-md:order-3">
          <Button type="button" size="sm" variant="outline" disabled={empty} onClick={() => review.step("prev")} aria-keyshortcuts="K" className="gap-1 px-2 max-md:h-11 max-md:w-11">
            <ChevronLeft aria-hidden="true" className="h-4 w-4" />
            <span className="max-lg:sr-only">Previous</span>
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={empty} onClick={() => review.step("next")} aria-keyshortcuts="J" className="gap-1 px-2 max-md:h-11 max-md:w-11">
            <span className="max-lg:sr-only">Next</span>
            <ChevronRight aria-hidden="true" className="h-4 w-4" />
          </Button>
        </div>

        <div className="max-md:hidden">
          <ViewSwitch view={state.view} onChange={review.setView} />
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-2 max-md:order-4 max-md:ml-0 max-md:w-full">
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-haspopup="dialog"
            onClick={() => setFiltersOpen(true)}
            className="gap-1.5 whitespace-nowrap max-md:h-11 max-md:flex-1"
          >
            <SlidersHorizontal aria-hidden="true" className="h-4 w-4" />
            <span className="md:hidden">Filters and actions</span>
            <span className="max-md:hidden">Filters</span>
            {activeFilters.length > 0 && (
              <span className="rounded-sm bg-slate-900 px-1.5 text-xs font-semibold tabular-nums text-white dark:bg-slate-100 dark:text-slate-900">
                {activeFilters.length}<span className="sr-only"> active</span>
              </span>
            )}
          </Button>
          {canReview && bulkButtons("max-md:hidden")}
          {canReview && (session.pullRequest ? (
            <p role="status" className="flex items-center gap-1.5 text-sm text-emerald-900 dark:text-emerald-200">
              <GitPullRequest aria-hidden="true" className="h-4 w-4" />
              <Link
                href={`/projects/${encodeURIComponent(projectId)}/pull-requests/${session.pullRequest.pull_request_number}`}
                className={cn("rounded-sm font-medium underline underline-offset-2", focusRing)}
              >
                Pull request #{session.pullRequest.pull_request_number} {session.pullRequest.already_existed ? "updated" : "opened"}
              </Link>
            </p>
          ) : (
            <Button
              type="button"
              size="sm"
              variant={allDecided ? "primary" : "outline"}
              disabled={pullRequestOff}
              onClick={() => setConfirmingPullRequest(true)}
              className={cn(
                "gap-1.5 whitespace-nowrap max-md:order-last max-md:h-11 max-md:basis-full",
                // A phone has no room for a button that cannot act yet.
                pullRequestOff && "max-md:hidden",
                allDecided && "ring-2 ring-primary-300 ring-offset-1 dark:ring-offset-slate-800",
              )}
            >
              <GitPullRequest aria-hidden="true" className="h-4 w-4" />
              {existing ? `Update pull request #${existing.number}` : "Create pull request"}
            </Button>
          ))}
          <Button type="button" size="sm" variant="ghost" onClick={review.exit} className="gap-1.5 whitespace-nowrap text-slate-700 max-md:h-11 dark:text-slate-200">
            <LogOut aria-hidden="true" className="h-4 w-4" />
            Exit review
          </Button>
        </div>
      </div>

      {/* Unfiltered, the bar stays one row: the count line is for screen readers until a filter narrows it. */}
      {(activeFilters.length > 0 || (!empty && session.matching !== undefined)) && (
        <div className={activeFilters.length > 0 ? "flex flex-wrap items-center gap-1.5 border-t border-slate-200 py-1.5 pl-5 pr-3 text-sm dark:border-slate-700" : "sr-only"}>
          <span className="mr-1 text-slate-700 dark:text-slate-300" data-testid="review-shown">
            {session.matching === undefined ? "Counting changes…" : hasFilters
              ? `${number(session.matching)} of ${countLabel(counts?.total ?? session.matching, "change")} shown`
              : `All ${countLabel(session.matching, "change")} shown`}
          </span>
          {activeFilters.map(({ key, value }) => (
            <button
              key={`${key}:${value}`}
              type="button"
              onClick={() => review.toggleFilter(key, value)}
              aria-label={`Remove filter: ${filterLabel(key, value)}`}
              className={cn("inline-flex h-7 items-center gap-1 rounded-md border border-slate-300 bg-slate-50 px-2 text-slate-800 hover:bg-slate-100 max-md:h-11 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-700", focusRing)}
            >
              {filterLabel(key, value)}
              <X aria-hidden="true" className="h-3.5 w-3.5 text-slate-500" />
            </button>
          ))}
          {activeFilters.length > 0 && (
            <button type="button" onClick={review.clearFilters} className={cn("h-7 rounded-md px-2 font-medium text-primary-700 underline-offset-2 hover:underline max-md:h-11 dark:text-primary-300", focusRing)}>
              Clear filters
            </button>
          )}
        </div>
      )}

      <div className="empty:hidden space-y-1 border-t border-slate-200 py-1.5 pl-5 pr-3 text-sm dark:border-slate-700">
        {!canReview && <p className="text-slate-700 dark:text-slate-300">You can read this review. Only project editors, admins, and owners decide changes.</p>}
        {empty && <p className="font-medium text-slate-900 dark:text-white">No changes to review</p>}
        {!empty && hasFilters && session.matching === 0 && (
          <p role="status" className="flex flex-wrap items-center gap-2 text-slate-900 dark:text-white">
            No changes match {scope}.
            <Button type="button" size="sm" variant="outline" onClick={review.clearFilters}>Clear filters</Button>
          </p>
        )}
        {session.loadError && !samePair && (
          <p role="alert" className="flex flex-wrap items-center gap-2 font-medium text-red-700 dark:text-red-400">
            <AlertTriangle aria-hidden="true" className="h-4 w-4" />
            {tooLarge ? "This draft is too large to review here." : "Could not load review counts."}
            {!tooLarge && <Button type="button" size="sm" variant="outline" onClick={() => void session.reload()}>Retry</Button>}
          </p>
        )}
        {session.headMoved && (
          <p role="status" className="flex flex-wrap items-center gap-2 text-amber-950 dark:text-amber-100">
            <AlertTriangle aria-hidden="true" className="h-4 w-4 text-amber-700" />
            Someone changed this draft while you reviewed. Counts now show the latest version.
            <Button type="button" size="sm" variant="outline" onClick={session.acknowledgeMove}>Dismiss</Button>
          </p>
        )}
        {session.error && (
          <p role="alert" className="flex flex-wrap items-center gap-2 font-medium text-red-700 dark:text-red-400">
            <AlertTriangle aria-hidden="true" className="h-4 w-4" />
            {session.error}
            {session.superseded && (
              <Button type="button" size="sm" variant="outline" onClick={() => void review.openNewer()}>Go to newer proposal</Button>
            )}
          </p>
        )}
        {bulkFailure && (
          <p role="alert" className="flex flex-wrap items-center gap-2 font-medium text-red-700 dark:text-red-400">
            <AlertTriangle aria-hidden="true" className="h-4 w-4" />
            {bulkFailure.message} {countLabel(bulkFailure.decided, "change")} decided; {countLabel(bulkFailure.remaining, "change")} left.
            <Button type="button" size="sm" variant="outline" disabled={session.blocked} onClick={() => void session.retryBulk()}>Retry</Button>
          </p>
        )}
        {session.pullRequestError && (
          <p role="alert" className="flex flex-wrap items-center gap-2 font-medium text-red-700 dark:text-red-400">
            <AlertTriangle aria-hidden="true" className="h-4 w-4" />
            {session.pullRequestError}
            {session.leftOutNeedsParent > 0 && (
              <Button type="button" size="sm" variant="outline" onClick={() => void review.goToNeedsParent()}>Go to first class</Button>
            )}
          </p>
        )}
        {session.pullRequest && session.leftOutNeedsParent > 0 && (
          <p role="status" data-testid="review-left-out" className="flex flex-wrap items-center gap-2 text-amber-950 dark:text-amber-100">
            <Unlink aria-hidden="true" className="h-4 w-4 text-amber-700 dark:text-amber-400" />
            {leftOutNeedsParent(session.leftOutNeedsParent)} Choose a parent, then update the pull request.
            <Button type="button" size="sm" variant="outline" onClick={() => void review.goToNeedsParent()}>Go to first class</Button>
          </p>
        )}
      </div>

      <Dialog open={filtersOpen} onOpenChange={setFiltersOpen}>
        <DialogContent className="max-h-[85dvh] max-w-3xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              <span className="md:hidden">Filters and actions</span>
              <span className="max-md:hidden">Filters</span>
            </DialogTitle>
            <DialogDescription>Filters narrow Tree, List, and Previous and Next. Graph draws every change on the classes it shows and dims the changes outside the filters. Bulk actions cover the changes the filters match.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 md:hidden">
            <ViewSwitch view={state.view} onChange={(view) => { setFiltersOpen(false); review.setView(view); }} />
            {canReview && bulkButtons()}
          </div>
          {session.summary
            ? <CompareDigest summary={session.summary} filters={state.filters} onToggle={(key, value) => review.toggleFilter(key as ReviewFilterKey, value)} onClear={review.clearFilters} />
            : <p className="text-sm text-slate-600 dark:text-slate-400">Loading filters…</p>}
          {remembered && (
            <p data-testid="review-remembered-orphans" className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3 text-sm text-slate-700 dark:border-slate-700 dark:text-slate-300">
              Classes left without a parent: “{POLICY_LABELS[remembered].replace("…", "")}{remembered === "reparent" ? " suggested parent" : ""}” applies without asking.
              <Button type="button" size="sm" variant="outline" onClick={session.forgetOrphanPolicy} className="max-md:h-11">Ask me each time</Button>
            </p>
          )}
        </DialogContent>
      </Dialog>

      {copy && confirmation && (
        <ConfirmDialog
          open
          onOpenChange={(open) => { if (!open) session.cancel(); }}
          title={copy.title}
          description={copy.lines[0] ?? ""}
          confirmLabel={copy.confirmLabel}
          variant={confirmation.overwrite || confirmation.decision === "rejected" ? "warning" : "default"}
          confirmDisabled={copy.total === 0}
          onConfirm={async () => {
            const outcome = await session.confirm();
            if (outcome.status === "confirm") throw new Error("The counts changed. Check them, then confirm again.");
            if (outcome.status !== "saved") throw new Error("Nothing was saved. Close this and try again.");
          }}
        >
          {copy.lines.length > 1 && (
            <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700 dark:text-slate-300">
              {copy.lines.slice(1).map((line) => <li key={line}>{line}</li>)}
            </ul>
          )}
        </ConfirmDialog>
      )}

      <OrphanDialog session={session} projectId={projectId} accessToken={review.accessToken} branch={state.head} />

      <ConfirmDialog
        open={confirmingPullRequest}
        onOpenChange={setConfirmingPullRequest}
        title={existing ? `Update pull request #${existing.number}?` : "Create pull request?"}
        description={`${existing ? "The pull request will hold" : "The pull request holds"} ${countLabel(counts?.accepted ?? 0, "accepted change")}.`}
        confirmLabel={existing ? "Update pull request" : "Create pull request"}
        onConfirm={async () => {
          const result = await session.createPullRequest();
          if (!result) throw new Error("The pull request was not created. Close this to see why.");
        }}
      >
        <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700 dark:text-slate-300">
          <li>{undecided === 0 ? "Every change is decided." : `${countLabel(undecided, "undecided change")} will be left out.`}</li>
          {needsRenewalCount > 0 && <li>{countLabel(needsRenewalCount, "decision")} {needsRenewalCount === 1 ? "needs" : "need"} renewal and will be left out.</li>}
          {needsParentCount > 0 && <li>{needsParentLabel(needsParentCount)} and will be left out.</li>}
          <li>Rejected changes stay out.</li>
        </ul>
      </ConfirmDialog>
    </section>
  );
}
