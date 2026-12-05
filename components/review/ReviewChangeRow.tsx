"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Check, CornerDownRight, Minus, PenLine, Pencil, Plus, Sparkles, Unlink, X } from "lucide-react";
import { LanguageFlag } from "@/components/editor/LanguageFlag";
import { CompareValueText, ORIGIN_DESCRIPTIONS } from "@/components/compare/CompareChangeRow";
import { OriginBadge } from "@/components/changes/OriginBadge";
import { Button } from "@/components/ui/button";
import { MAX_EDITED_VALUE_LENGTH, needsRenewal, type CompareDecision, type CompareItem, type CompareValue } from "@/lib/api/compare";
import { changeControlLabel, changeTarget, isEditable, languageName, shortIri } from "@/lib/compare/format";
import { cn } from "@/lib/utils";
import { useReviewMode } from "./ReviewModeProvider";

type Tone = "added" | "removed" | "changed" | "moved";

/** Each kind of change reads by glyph and word, not by colour alone. */
const TONES: Record<Tone, { word: string; icon: typeof Plus; row: string; chip: string }> = {
  added: {
    word: "Added", icon: Plus,
    row: "border-l-emerald-600 bg-emerald-50/70 dark:border-l-emerald-400 dark:bg-emerald-950/30",
    chip: "text-emerald-800 dark:text-emerald-300",
  },
  removed: {
    word: "Removed", icon: Minus,
    row: "border-l-rose-600 bg-rose-50/70 dark:border-l-rose-400 dark:bg-rose-950/30",
    chip: "text-rose-800 dark:text-rose-300",
  },
  changed: {
    word: "Changed", icon: PenLine,
    row: "border-l-amber-600 bg-amber-50/70 dark:border-l-amber-400 dark:bg-amber-950/25",
    chip: "text-amber-900 dark:text-amber-300",
  },
  moved: {
    word: "Moved", icon: CornerDownRight,
    row: "border-l-amber-600 bg-amber-50/70 dark:border-l-amber-400 dark:bg-amber-950/25",
    chip: "text-amber-900 dark:text-amber-300",
  },
};

const ENTITY_NOUNS: Record<string, string> = { class: "class", individual: "individual" };

/** One side of a change, laid out like the section's own value rows: flag, then text. */
function ValueLine({ caption, hidden, terms, tone }: { caption: string; hidden?: boolean; terms: CompareValue[]; tone: "before" | "after" }) {
  if (!terms.length) return null;
  return (
    <div className="flex min-w-0 items-start gap-2">
      {!hidden && <span className="min-w-12 shrink-0 pt-0.5 text-xs text-slate-600 dark:text-slate-400" aria-hidden="true">{caption}</span>}
      <div className="min-w-0 space-y-0.5">
        {terms.map((term, index) => (
          <p key={index} className="flex min-w-0 items-start gap-2 text-sm">
            {term.kind === "literal" && term.language && <LanguageFlag lang={term.language} />}
            {term.kind === "iri" ? (
              <span className={cn("wrap-anywhere", tone === "before" ? "text-slate-600 line-through decoration-red-400/70 dark:text-slate-400" : "text-slate-900 dark:text-slate-100")} title={term.value}>
                <span className="sr-only">{caption}: </span><bdi dir="ltr">{shortIri(term.value)}</bdi>
              </span>
            ) : <CompareValueText label={caption} term={term} tone={tone} />}
          </p>
        ))}
      </div>
    </div>
  );
}

const ACTION = "h-7 gap-1 px-2 text-xs max-md:min-h-11 max-md:px-2.5 max-md:text-sm";

export function ReviewChangeRow({ item, move, needsParent = false }: {
  item: CompareItem;
  move?: CompareItem[];
  /** The class has no parent that will reach the pull request; this row carries the marker and its action. */
  needsParent?: boolean;
}) {
  const review = useReviewMode();
  const session = review?.session;
  const sessionRef = useRef(session);
  useLayoutEffect(() => { sessionRef.current = session; }, [session]);

  const id = useId();
  const row = useRef<HTMLDivElement>(null);
  const ownsPendingEdit = useRef(false);
  const setPendingEdit = review?.setPendingEdit;
  const [draft, setDraft] = useState<string>();

  const currentId = review?.current?.change_id ?? review?.state.change;
  const focusRequest = review?.focusRequest ?? 0;
  const active = currentId === item.change_id || (move?.some((parent) => parent.change_id === currentId) ?? false);
  // Only Previous and Next move focus here. A row the reviewer reaches by pointer or Tab already
  // has focus where they put it; pulling it to the row mid-click scrolls the control away.
  // The provider remembers which step was answered: a row that mounts again later (the reviewer
  // came back to this class from the tree) must not pull focus out of the tree.
  const lastFocus = useRef(active ? 0 : focusRequest);
  const ownServed = useRef(0);
  const served = review?.focusServed ?? ownServed;
  useEffect(() => {
    if (active && lastFocus.current < focusRequest && served.current < focusRequest && row.current) {
      row.current.focus();
      if (document.activeElement === row.current) lastFocus.current = served.current = focusRequest;
    }
  }, [active, focusRequest, served]);

  useEffect(() => () => {
    if (ownsPendingEdit.current) setPendingEdit?.(undefined);
  }, [setPendingEdit]);

  if (!review || !session) return null;

  const mark = item.decision;
  const stale = needsRenewal(mark);
  const edited = mark?.edited_value ?? null;
  const initial = edited?.value ?? item.after?.value ?? "";
  const accepted = mark?.decision === "accepted" && !stale;
  const rejected = mark?.decision === "rejected" && !stale;
  const language = item.language ?? (item.after ?? item.before)?.language;
  const literal = (item.after ?? item.before)?.kind === "literal";
  const target = changeTarget(item);
  const tone: Tone = move ? "moved" : item.change_type.endsWith("_added") ? "added" : item.change_type.endsWith("_removed") ? "removed" : "changed";
  const { word, icon: ToneIcon, row: toneRow, chip } = TONES[tone];
  const noun = ENTITY_NOUNS[item.entity.type ?? ""] ?? (item.entity.type?.includes("property") ? "property" : "entity");
  // A relationship row names its predicate; a label, definition, or parent row sits under a heading that already does.
  // A sentence gets the full line; its marks and controls sit under it.
  const wide = [item.before, item.after, mark?.edited_value].some((term) => term?.kind === "literal" && term.value.length > 48);
  const showProperty = !!item.property && (target === "edge" || target === "axiom");
  const actionLabel = move ? `Parent move on ${item.entity.label || shortIri(item.entity.iri)}` : changeControlLabel(item);
  const origins = [...new Set((move ?? [item]).map(({ origin }) => origin))];
  const members = move ?? [item];
  const decision = mark?.decision === "accepted" ? edited ? "Accepted with edit" : "Accepted"
    : mark?.decision === "rejected" ? "Rejected" : "Undecided";
  const earlierDecision = item.supersedes?.decision;
  const superseded = earlierDecision === "accepted" ? "Earlier acceptance superseded"
    : earlierDecision === "rejected" ? "Earlier rejection superseded" : "Superseded";
  const editing = draft !== undefined && active;
  // An untouched edit does not come back when the reviewer returns to this change.
  if (draft !== undefined && !active && draft === initial) setDraft(undefined);
  const disabled = session.blocked;
  const proposed = edited ?? item.after;
  const beforeTerms = members.flatMap(({ before }) => before ? [before] : []);
  const afterTerms = move ? members.flatMap(({ after }) => after ? [after] : []) : proposed ? [proposed] : [];
  const acceptLabel = stale && mark?.decision === "accepted" ? "Renew acceptance" : "Accept";
  const rejectLabel = stale && mark?.decision === "rejected" ? "Renew rejection" : "Reject";

  function finishEdit() {
    if (ownsPendingEdit.current) {
      ownsPendingEdit.current = false;
      setPendingEdit?.(undefined);
    }
    setDraft(undefined);
    if (row.current?.contains(document.activeElement)) row.current.focus();
  }

  async function save(value: string, onConfirmed?: () => void) {
    const saved = await sessionRef.current?.saveEdit(item, value === item.after?.value ? null : value, () => {
      finishEdit();
      onConfirmed?.();
    });
    if (saved?.status === "saved") {
      finishEdit();
      return true;
    }
    return false;
  }

  function updateDraft(value: string) {
    setDraft(value);
    if (value !== initial) {
      ownsPendingEdit.current = true;
      setPendingEdit?.({
        label: actionLabel,
        keep: (onConfirmed) => save(value, onConfirmed),
        discard: finishEdit,
      });
    } else if (ownsPendingEdit.current) {
      ownsPendingEdit.current = false;
      setPendingEdit?.(undefined);
    }
  }

  function decide(next: CompareDecision | null) {
    review?.guard(() => {
      review.selectChange(item);
      row.current?.focus();
      void sessionRef.current?.decide(item, next);
    });
  }

  function startEdit() {
    review?.guard(() => {
      review.selectChange(item);
      setDraft(initial);
    });
  }

  function chooseParent() {
    review?.guard(() => {
      review.selectChange(item);
      void sessionRef.current?.chooseParent(item);
    });
  }

  function revise() {
    review?.guard(async () => {
      review.selectChange(item);
      const result = await sessionRef.current?.revise(item.change_id);
      if (result) review.replaceChange(item.change_id, result.change);
    });
  }

  return (
    <div
      ref={row}
      role="group"
      aria-label={actionLabel}
      tabIndex={0}
      data-change-id={item.change_id}
      onFocus={() => {
        if (!review.hasPendingEdit && !active) review.selectChange(item);
      }}
      onBlur={(event) => {
        // An untouched edit closes when the reviewer moves to another change. Focus the page itself
        // moves (the phone layout focuses its Back control) must not close a form just opened.
        const next = event.relatedTarget instanceof HTMLElement ? event.relatedTarget.closest("[data-change-id]") : null;
        if (editing && !ownsPendingEdit.current && next && next !== event.currentTarget) setDraft(undefined);
      }}
      className={cn(
        "my-1 rounded-r-sm border-l-2 py-1.5 pr-1.5 pl-2 outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500",
        toneRow,
        active && "ring-1 ring-primary-500 dark:ring-primary-400",
      )}
    >
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1.5">
        <div className={cn("min-w-0 flex-1 space-y-0.5", wide ? "basis-full" : "basis-56")}>
          {target === "entity" ? (
            <p className="text-sm text-slate-900 dark:text-slate-100">
              {tone === "added" ? `New ${noun} in this draft` : `This draft removes the ${noun}`}
            </p>
          ) : (
            <>
              {showProperty && <p className="font-mono text-xs break-all text-slate-600 dark:text-slate-400" title={item.property}>{shortIri(item.property)}</p>}
              <ValueLine caption="Before" hidden={tone === "removed"} terms={beforeTerms} tone="before" />
              <ValueLine caption="After" hidden={tone === "added"} terms={afterTerms} tone="after" />
              {proposed === edited && edited && item.after && <ValueLine caption="Original proposal" terms={[item.after]} tone="before" />}
              {tone === "removed" && <span className="sr-only">After: None</span>}
              {tone === "added" && <span className="sr-only">Before: None</span>}
            </>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className={cn("inline-flex items-center gap-1 font-medium", chip)}>
            <ToneIcon className="h-3.5 w-3.5" aria-hidden="true" />{word}
          </span>
          {language ? <span className="text-slate-600 dark:text-slate-400">{languageName(language)} ({language})</span>
            : literal && <span className="text-slate-600 dark:text-slate-400">No language</span>}
          {origins.map((origin) => <OriginBadge key={origin} origin={origin} description={ORIGIN_DESCRIPTIONS[origin]} />)}
          {mark && <span className={cn("rounded-sm px-1.5 py-0.5 font-medium",
            accepted ? "bg-emerald-700 text-white dark:bg-emerald-500 dark:text-emerald-950"
              : rejected ? "bg-slate-700 text-white dark:bg-slate-300 dark:text-slate-900"
              : "bg-white text-slate-700 dark:bg-slate-800 dark:text-slate-200",
          )}>{decision}</span>}
          {mark && <span className={cn("font-medium",
            stale ? "rounded-sm bg-amber-200 px-1.5 py-0.5 text-amber-950 dark:bg-amber-400 dark:text-amber-950" : "text-slate-600 dark:text-slate-400",
          )}>{mark.state === "current" ? "Current" : mark.state === "stale" ? "Stale" : "Superseded"}</span>}
          {item.supersedes && <span className="rounded-sm bg-amber-200 px-1.5 py-0.5 font-medium text-amber-950 dark:bg-amber-400 dark:text-amber-950">{superseded}</span>}
        </div>
        {review.canReview && !editing && (
        <div className="flex flex-wrap gap-1.5 max-md:gap-1">
          <Button type="button" size="sm" variant="outline"
            className={cn(ACTION, "bg-white dark:bg-slate-900", accepted && "border-emerald-700 bg-emerald-700 text-white hover:bg-emerald-600 dark:border-emerald-500 dark:bg-emerald-500 dark:text-emerald-950 dark:hover:bg-emerald-400")}
            aria-label={`${acceptLabel} for ${actionLabel}`} aria-pressed={accepted} disabled={disabled} onClick={() => decide(accepted ? null : "accepted")}>
            <Check className="h-3.5 w-3.5" aria-hidden="true" />{acceptLabel}
          </Button>
          <Button type="button" size="sm" variant="outline"
            className={cn(ACTION, "bg-white dark:bg-slate-900", rejected && "border-slate-700 bg-slate-700 text-white hover:bg-slate-600 dark:border-slate-300 dark:bg-slate-300 dark:text-slate-900 dark:hover:bg-slate-200")}
            aria-label={`${rejectLabel} for ${actionLabel}`} aria-pressed={rejected} disabled={disabled} onClick={() => decide(rejected ? null : "rejected")}>
            <X className="h-3.5 w-3.5" aria-hidden="true" />{rejectLabel}
          </Button>
          {isEditable(item) && (
            <Button type="button" size="sm" variant="ghost" className={ACTION}
              aria-label={`Edit ${actionLabel}`} disabled={disabled} onClick={startEdit}><Pencil className="h-3.5 w-3.5" aria-hidden="true" />Edit</Button>
          )}
          {isEditable(item) && item.origin !== "human" && (
            <Button type="button" size="sm" variant="ghost" className={ACTION}
              aria-label={`Ask AI to revise ${actionLabel}`} disabled={disabled} onClick={revise}><Sparkles className="h-3.5 w-3.5" aria-hidden="true" /><span className="max-md:hidden">Ask AI to revise</span><span className="md:hidden">Revise</span></Button>
          )}
        </div>
        )}
      </div>

      {needsParent && (
        <p data-testid="needs-parent" className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-amber-950 dark:text-amber-100">
          <span className="inline-flex items-center gap-1 font-semibold">
            <Unlink className="h-3.5 w-3.5 text-amber-700 dark:text-amber-400" aria-hidden="true" />Needs parent
          </span>
          <span className="text-slate-700 dark:text-slate-300">Stays out of the pull request until it has one.</span>
          {review.canReview && (
            <Button type="button" size="sm" variant="outline" className={cn(ACTION, "bg-white dark:bg-slate-900")}
              aria-label={`Choose parent for ${item.entity.label || shortIri(item.entity.iri)}`} disabled={disabled} onClick={chooseParent}>
              Choose parent
            </Button>
          )}
        </p>
      )}

      {review.canReview && editing && (
        <form
          className="mt-1.5 space-y-2"
          onSubmit={(event) => { event.preventDefault(); if (!disabled) void save(draft); }}
          onKeyDown={(event) => {
            if (event.key === "Escape") { event.stopPropagation(); finishEdit(); }
            if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
              event.preventDefault();
              event.currentTarget.requestSubmit();
            }
          }}
        >
          <label htmlFor={id} className="block text-xs font-medium">Proposed value{language ? ` (${languageName(language)})` : ""}</label>
          <textarea
            id={id}
            autoFocus
            dir="auto"
            lang={language ?? undefined}
            value={draft}
            rows={3}
            maxLength={MAX_EDITED_VALUE_LENGTH}
            disabled={session.busy}
            onChange={(event) => updateDraft(event.target.value)}
            className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm focus-visible:ring-2 focus-visible:ring-primary-500 dark:border-slate-600 dark:bg-slate-950"
          />
          <div className="flex flex-wrap gap-1.5">
            <Button type="submit" size="sm" className="max-md:min-h-11" disabled={disabled}>Save and accept</Button>
            <Button type="button" size="sm" variant="outline" className="max-md:min-h-11" disabled={session.busy} onClick={finishEdit}>Cancel</Button>
          </div>
        </form>
      )}
    </div>
  );
}
