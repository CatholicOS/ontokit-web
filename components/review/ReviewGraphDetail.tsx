"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { ChevronUp } from "lucide-react";
import { cn } from "@/lib/utils";
import { reviewStatuses } from "@/lib/graph/reviewOverlay";
import { useReviewMode, type ReviewModeValue } from "./ReviewModeProvider";
import { useEntityChanges } from "./useEntityChanges";

/** "3 to decide", from the same per-class rule the graph's nodes use. */
function useDecisionSummary(review: ReviewModeValue, iri: string) {
  const { data } = useEntityChanges(review, iri);
  return useMemo(() => {
    if (!data) return "";
    const status = reviewStatuses(data).get(iri);
    if (!status) return "No changes";
    return status.undecided ? `${status.undecided} to decide` : "All decided";
  }, [data, iri]);
}

function SheetSummary({ review, iri }: { review: ReviewModeValue; iri: string }) {
  const summary = useDecisionSummary(review, iri);
  return summary ? (
    <span className={cn(
      "shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums",
      summary.endsWith("to decide")
        ? "bg-primary-700 text-white dark:bg-primary-400 dark:text-slate-950"
        : "bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300",
    )}>{summary}</span>
  ) : null;
}

/** The docked sheet's one-line peek, and the least canvas a phone graph is worth drawing in. */
const SHEET_PEEK_PX = 56;
const MIN_PHONE_GRAPH_PX = 320;

/**
 * On a phone the review graph takes exactly what the screen has left: from the
 * pane's own top (below the headers and the review bar, however they wrap) to
 * the docked sheet's peek. It sets `--review-graph-h` on the pane; wider
 * screens size the pane from their flex layout and the variable stays unset.
 */
export function usePhoneGraphHeight(pane: RefObject<HTMLElement | null>, enabled: boolean) {
  useEffect(() => {
    const element = pane.current;
    if (!enabled || !element || typeof window === "undefined" || !window.matchMedia) return;
    const phone = window.matchMedia("(max-width: 767px)");
    const measure = () => {
      if (!phone.matches) return element.style.removeProperty("--review-graph-h");
      const top = element.getBoundingClientRect().top + window.scrollY;
      const height = Math.max(MIN_PHONE_GRAPH_PX, Math.round(window.innerHeight - top - SHEET_PEEK_PX));
      element.style.setProperty("--review-graph-h", `${height}px`);
    };
    measure();
    window.addEventListener("resize", measure);
    // The rows above the pane wrap and unwrap (filters, a renewal notice); follow them.
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(document.body);
    return () => {
      window.removeEventListener("resize", measure);
      observer?.disconnect();
      element.style.removeProperty("--review-graph-h");
    };
  }, [pane, enabled]);
}

const TAB_STOPS = "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";

/**
 * The class the review graph selects, beside the canvas. On a wide screen it is
 * a column next to the graph. On a phone it is a sheet docked to the bottom of
 * the screen: a one-line peek names the class and what is left to decide, and
 * opens to the full detail with its decision controls.
 *
 * With `docked` off it renders its children untouched, so the detail keeps its
 * state when the reviewer switches between Tree and Graph.
 */
export function ReviewGraphDetail({ docked, iri, label, children }: {
  docked: boolean;
  /** The selected entity; the sheet closes when it changes. */
  iri: string | null;
  label: string | undefined;
  children: ReactNode;
}) {
  const review = useReviewMode();
  // The sheet is open for one class; selecting another closes it.
  const [openFor, setOpenFor] = useState<string | null | undefined>(undefined);
  const open = openFor !== undefined && openFor === iri;
  const setOpen = (next: boolean | ((value: boolean) => boolean)) =>
    setOpenFor((typeof next === "function" ? next(open) : next) ? iri : undefined);
  const handle = useRef<HTMLButtonElement>(null);
  const bodyId = useId();

  const name = label || "Selected class";
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // The open phone sheet covers the page behind a scrim, so Tab stays inside it.
    // A dialog opened from the sheet traps focus itself.
    if (event.key === "Tab" && open && handle.current?.offsetParent && !(event.target as HTMLElement).closest("[role='dialog']")) {
      const stops = [...event.currentTarget.querySelectorAll<HTMLElement>(TAB_STOPS)].filter((element) => element.offsetParent !== null);
      const first = stops[0];
      const last = stops[stops.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      return;
    }
    // Escape closes the sheet, unless a field inside is using it to cancel an edit.
    if (event.key !== "Escape" || !open || event.defaultPrevented || !handle.current?.offsetParent) return;
    if ((event.target as HTMLElement).closest("input, textarea, select, [contenteditable='true'], [role='dialog'], [role='menu']")) return;
    event.stopPropagation();
    setOpen(false);
    handle.current.focus();
  };

  return (
    <>
      {docked && open && (
        <div aria-hidden="true" className="fixed inset-0 z-30 bg-slate-950/40 md:hidden" onClick={() => setOpen(false)} />
      )}
      <div
        data-testid={docked ? "review-graph-detail" : undefined}
        data-sheet={docked ? (open ? "open" : "closed") : undefined}
        role={docked ? "region" : undefined}
        aria-label={docked ? `Changes on ${name}` : undefined}
        onKeyDown={docked ? onKeyDown : undefined}
        className={docked ? cn(
          "flex min-h-0 flex-col border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-800",
          // Tablet: under the graph. Desktop: beside it.
          "md:max-lg:h-2/5 md:max-lg:border-t lg:h-full lg:w-[27rem] lg:shrink-0 lg:border-l",
          // Phone: a sheet docked to the bottom of the screen.
          "max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-40 max-md:rounded-t-2xl max-md:border-t max-md:shadow-[0_-8px_24px_-12px_rgb(15_23_42/0.35)]",
          open && "max-md:max-h-[78dvh]",
        ) : "contents"}
      >
        {docked && (
          <button
            ref={handle}
            type="button"
            aria-expanded={open}
            aria-controls={bodyId}
            aria-label={`${open ? "Hide" : "Show"} changes on ${name}`}
            onClick={() => setOpen(value => !value)}
            className="relative flex min-h-14 w-full shrink-0 items-center gap-2 rounded-t-2xl px-4 pb-2 pt-4 text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary-500 md:hidden"
          >
            <span aria-hidden="true" className="absolute left-1/2 top-1.5 h-1 w-9 -translate-x-1/2 rounded-full bg-slate-300 dark:bg-slate-600" />
            <span className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-900 dark:text-slate-100">{name}</span>
            {review && iri && <SheetSummary review={review} iri={iri} />}
            <ChevronUp aria-hidden="true" className={cn("h-4 w-4 shrink-0 text-slate-500 motion-safe:transition-transform dark:text-slate-400", open && "rotate-180")} />
          </button>
        )}
        <div
          id={docked ? bodyId : undefined}
          className={docked ? cn("min-h-0 flex-1 overflow-y-auto overscroll-contain max-md:border-t max-md:border-slate-200 dark:max-md:border-slate-700", !open && "max-md:hidden") : "contents"}
        >
          {children}
        </div>
      </div>
    </>
  );
}
