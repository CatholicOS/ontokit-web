"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { CompareValueText, ORIGIN_DESCRIPTIONS } from "@/components/compare/CompareChangeRow";
import { OriginBadge } from "@/components/changes/OriginBadge";
import { Button } from "@/components/ui/button";
import { MAX_EDITED_VALUE_LENGTH, needsRenewal, type CompareDecision, type CompareItem, type CompareValue } from "@/lib/api/compare";
import { CHANGE_TYPE_LABELS, changeControlLabel, isEditable, languageName, shortIri } from "@/lib/compare/format";
import { cn } from "@/lib/utils";
import { useReviewMode } from "./ReviewModeProvider";

function ValueColumn({ label, terms, tone }: { label: string; terms: CompareValue[]; tone: "before" | "after" }) {
  return (
    <div className="min-w-0 space-y-0.5">
      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{label}</p>
      {terms.length ? terms.map((term, index) => (
        <p key={index}><CompareValueText label={label} term={term} tone={tone} /></p>
      )) : <span className="text-slate-500 dark:text-slate-400">None</span>}
    </div>
  );
}

export function ReviewChangeRow({ item, move }: { item: CompareItem; move?: CompareItem[] }) {
  const review = useReviewMode();
  const session = review?.session;
  const sessionRef = useRef(session);
  useLayoutEffect(() => { sessionRef.current = session; }, [session]);

  const id = useId();
  const row = useRef<HTMLDivElement>(null);
  const lastFocus = useRef(0);
  const ownsPendingEdit = useRef(false);
  const setPendingEdit = review?.setPendingEdit;
  const [draft, setDraft] = useState<string>();

  const currentId = review?.current?.change_id ?? review?.state.change;
  const focusRequest = review?.focusRequest ?? 0;
  const active = currentId === item.change_id || (move?.some((parent) => parent.change_id === currentId) ?? false);
  useEffect(() => {
    if (active && lastFocus.current < focusRequest && row.current) {
      row.current.focus();
      if (document.activeElement === row.current) lastFocus.current = focusRequest;
    }
  }, [active, focusRequest]);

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
  const typeLabel = move ? "Parent move" : CHANGE_TYPE_LABELS[item.change_type];
  const actionLabel = move ? `Parent move on ${item.entity.label || shortIri(item.entity.iri)}` : changeControlLabel(item);
  const origins = [...new Set((move ?? [item]).map(({ origin }) => origin))];
  const members = move ?? [item];
  const decision = mark?.decision === "accepted" ? edited ? "Accepted with edit" : "Accepted"
    : mark?.decision === "rejected" ? "Rejected" : "Undecided";
  const earlierDecision = item.supersedes?.decision;
  const superseded = earlierDecision === "accepted" ? "Earlier acceptance superseded"
    : earlierDecision === "rejected" ? "Earlier rejection superseded" : "Superseded";
  const editing = draft !== undefined && active;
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
        if (editing && !ownsPendingEdit.current && !event.currentTarget.contains(event.relatedTarget)) setDraft(undefined);
      }}
      className={cn(
        "space-y-2 border-t border-slate-200 py-2.5 outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 dark:border-slate-700",
        active && "border-l-2 border-l-primary-500 pl-2",
      )}
    >
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs">
        <span className="font-medium text-slate-700 dark:text-slate-200">{typeLabel}</span>
        {item.property && <span className="font-mono break-all text-slate-500 dark:text-slate-400" title={item.property}>{shortIri(item.property)}</span>}
        {language ? <span>{languageName(language)} ({language})</span> : literal && <span>No language</span>}
        {origins.map((origin) => <OriginBadge key={origin} origin={origin} description={ORIGIN_DESCRIPTIONS[origin]} />)}
        <span className={cn("rounded-sm px-1.5 py-0.5 font-medium",
          accepted ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/50 dark:text-emerald-200"
            : "bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-200",
        )}>{decision}</span>
        {mark && <span className={cn("rounded-sm px-1.5 py-0.5 font-medium",
          stale ? "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200"
            : "bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-200",
        )}>{mark.state === "current" ? "Current" : mark.state === "stale" ? "Stale" : "Superseded"}</span>}
        {item.supersedes && <span className="rounded-sm bg-amber-100 px-1.5 py-0.5 font-medium text-amber-900 dark:bg-amber-900/40 dark:text-amber-200">{superseded}</span>}
      </div>

      <div className="grid grid-cols-2 gap-3 text-sm">
        <ValueColumn label="Before" terms={beforeTerms} tone="before" />
        <ValueColumn label="After" terms={afterTerms} tone="after" />
      </div>
      {proposed === edited && edited && <div className="text-sm"><ValueColumn label="Original proposal" terms={item.after ? [item.after] : []} tone="before" /></div>}

      {review.canReview && (editing ? (
        <form
          className="space-y-2"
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
      ) : (
        <div className="flex flex-wrap gap-1.5">
          <Button type="button" size="sm" variant="outline" className="max-md:min-h-11"
            aria-label={`${acceptLabel} for ${actionLabel}`} aria-pressed={accepted} disabled={disabled} onClick={() => decide(accepted ? null : "accepted")}>
            {acceptLabel}
          </Button>
          <Button type="button" size="sm" variant="outline" className="max-md:min-h-11"
            aria-label={`${rejectLabel} for ${actionLabel}`} aria-pressed={rejected} disabled={disabled} onClick={() => decide(rejected ? null : "rejected")}>
            {rejectLabel}
          </Button>
          {isEditable(item) && (
            <Button type="button" size="sm" variant="ghost" className="max-md:min-h-11"
              aria-label={`Edit ${actionLabel}`} disabled={disabled} onClick={startEdit}>Edit</Button>
          )}
          {isEditable(item) && item.origin !== "human" && (
            <Button type="button" size="sm" variant="ghost" className="max-md:min-h-11"
              aria-label={`Ask AI to revise ${actionLabel}`} disabled={disabled} onClick={revise}>Ask AI to revise</Button>
          )}
        </div>
      ))}
    </div>
  );
}
