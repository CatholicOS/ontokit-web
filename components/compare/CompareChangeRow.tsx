"use client";

import { forwardRef, useId, useState, type KeyboardEvent } from "react";
import { Check, ChevronDown, ChevronRight, Pencil, Undo2, X } from "lucide-react";
import { OriginBadge } from "@/components/changes/OriginBadge";
import { TripleChange } from "@/components/diff";
import { Button } from "@/components/ui/button";
import type { CompareDecision, CompareItem, CompareValue } from "@/lib/api/compare";
import { MAX_EDITED_VALUE_LENGTH } from "@/lib/api/compare";
import {
  CHANGE_TYPE_LABELS,
  canRevise,
  changeTarget,
  isEditable,
  languageName,
  shortIri,
} from "@/lib/compare/format";
import { cn } from "@/lib/utils";

export const LONG_VALUE_LENGTH = 140;

const ORIGIN_DESCRIPTIONS = {
  human: "Changed by a person in the draft.",
  ai: "Proposed by AI in the draft.",
  ai_edited: "Proposed by AI, then edited by a reviewer.",
} as const;

function Value({ term, tone, label }: { term: CompareValue; tone: "before" | "after"; label: string }) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const { value, language, datatype } = term;
  const iri = term.kind === "iri";
  const shortValue = iri ? shortIri(value) : value;
  const abbreviated = !iri && value.length > LONG_VALUE_LENGTH;
  const canExpand = abbreviated || shortValue !== value;
  const preview = abbreviated ? `${Array.from(value).slice(0, LONG_VALUE_LENGTH).join("").trimEnd()}…` : shortValue;
  const disclosureLabel = iri
    ? (expanded ? "Show short IRI" : "Show full IRI")
    : (expanded ? "Show less" : `Show full value (${value.length.toLocaleString("en-US")} characters)`);
  return (
    <span className="min-w-0">
      <span
        id={id}
        className={cn(
          "wrap-anywhere whitespace-pre-wrap",
          tone === "before" ? "text-slate-600 line-through decoration-red-400/70 dark:text-slate-400" : "text-slate-900 dark:text-slate-100",
        )}
      >
        <span className="sr-only">{label}: </span>
        <bdi dir={iri ? "ltr" : "auto"} lang={language ?? undefined} className={iri ? "font-mono text-[13px]" : undefined}>
          {expanded ? value : preview}
        </bdi>
        {datatype && <span className="ml-1 text-xs text-slate-600 dark:text-slate-400">Datatype <bdi dir="ltr">{datatype}</bdi></span>}
      </span>
      {canExpand && (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => setExpanded(!expanded)}
          className="ml-1 rounded-sm text-xs font-medium text-primary-700 underline underline-offset-2 hover:text-primary-900 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 dark:text-primary-300"
        >
          {disclosureLabel}
        </button>
      )}
    </span>
  );
}

export interface CompareChangeRowProps {
  item: CompareItem;
  isFresh: boolean;
  revisionAvailable: boolean;
  canReview: boolean;
  isSelected: boolean;
  isEditing: boolean;
  isBusy: boolean;
  tabIndex: number;
  onFocusRow: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLLIElement>) => void;
  onDecide: (decision: CompareDecision | null) => void;
  onToggleSelect: () => void;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onSaveEdit: (value: string | null) => void;
}

export const CompareChangeRow = forwardRef<HTMLLIElement, CompareChangeRowProps>(function CompareChangeRow({
  item, isFresh, revisionAvailable, canReview, isSelected, isEditing, isBusy, tabIndex,
  onFocusRow, onKeyDown, onDecide, onToggleSelect, onStartEdit, onCancelEdit, onSaveEdit,
}, ref) {
  const mark = item.decision;
  const decision = mark?.decision;
  const edited = mark?.edited_value ?? null;
  const [draft, setDraft] = useState(edited?.value ?? item.after?.value ?? "");
  const [showTriple, setShowTriple] = useState(false);
  const editId = useId();
  const typeLabel = CHANGE_TYPE_LABELS[item.change_type];
  const proposed = edited ?? item.after;
  const displayOrigin = edited && item.origin === "ai" ? "ai_edited" : item.origin;
  const isEdge = ["edge", "parent"].includes(changeTarget(item));
  const tripleObject = (item.after ?? item.before)?.value;
  const entityName = item.entity.label ?? shortIri(item.entity.iri);
  const languageText = item.language ? languageName(item.language) : null;
  const rowLabel = [typeLabel, languageText, item.property ? shortIri(item.property) : null].filter(Boolean).join(", ");
  const stale = mark?.stale === true;
  const decisionText = decision === "accepted" ? "Accepted" : decision === "rejected" ? "Rejected" : decision === "pending" ? "Pending" : "Undecided";

  function startEdit() {
    setDraft(edited?.value ?? item.after?.value ?? "");
    onStartEdit();
  }

  return (
    <li
      ref={ref}
      tabIndex={tabIndex}
      data-change-id={item.change_id}
      aria-label={`${rowLabel} on ${entityName}. ${decisionText}.${stale ? " Needs review." : ""}`}
      onFocus={(event) => { if (event.target === event.currentTarget) onFocusRow(); }}
      onKeyDown={(event) => {
        if (event.target === event.currentTarget && event.key === "e"
          && !event.metaKey && !event.ctrlKey && !event.altKey && canReview && !isBusy && !isEditing && isEditable(item)) {
          event.preventDefault();
          startEdit();
          return;
        }
        onKeyDown(event);
      }}
      className={cn(
        "group grid gap-x-3 gap-y-2 px-4 py-3 outline-hidden sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:px-5",
        "focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-500 dark:focus-visible:ring-primary-400",
        decision === "accepted" && "bg-emerald-50/70 dark:bg-emerald-950/30",
        decision === "rejected" && "bg-slate-100/80 dark:bg-slate-800/40",
      )}
    >
      <div className="flex items-start gap-3 sm:contents">
        {revisionAvailable ? <label className="flex h-6 items-center">
          <span className="sr-only">Select for AI revision: {rowLabel} on {entityName}</span>
          <input
            type="checkbox"
            checked={isSelected}
            disabled={!canRevise(item)}
            onChange={onToggleSelect}
            className="h-4 w-4 rounded-sm border-slate-400 text-primary-600 focus-visible:ring-2 focus-visible:ring-primary-500 disabled:opacity-40"
          />
        </label> : <span aria-hidden="true" className="hidden sm:block" />}

        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="rounded-sm bg-slate-200 px-1.5 py-0.5 font-semibold text-slate-800 dark:bg-slate-700 dark:text-slate-100">{typeLabel}</span>
            {languageText && (
              <span className="rounded-sm border border-slate-300 px-1.5 py-0.5 font-medium text-slate-700 dark:border-slate-600 dark:text-slate-300">
                {languageText} <span className="font-mono text-slate-500 dark:text-slate-400">{item.language}</span>
              </span>
            )}
            {item.property && <span className="font-mono text-slate-600 dark:text-slate-400" title={item.property}>{shortIri(item.property)}</span>}
            <OriginBadge origin={displayOrigin} description={ORIGIN_DESCRIPTIONS[displayOrigin]} />
            {item.batch_id && (
              <span className={cn(
                "rounded-sm px-1.5 py-0.5 font-mono",
                isFresh ? "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200" : "text-slate-500 dark:text-slate-400",
              )}>
                {isFresh && <span className="mr-1 font-sans font-semibold">New</span>}
                Batch {item.batch_id}
              </span>
            )}
            {stale && <span className="rounded-sm bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-900">Needs review</span>}
            {decision && (
              <span className={cn(
                "inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 font-semibold",
                decision === "accepted" ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/50 dark:text-emerald-200" : "bg-slate-300 text-slate-900 dark:bg-slate-600 dark:text-slate-100",
              )}>
                {decision === "accepted" ? <Check aria-hidden="true" className="h-3 w-3" /> : decision === "rejected" ? <X aria-hidden="true" className="h-3 w-3" /> : null}
                {decisionText}
              </span>
            )}
          </div>

          {isEditing ? (
            <form
              className="space-y-2"
              onSubmit={(event) => {
                event.preventDefault();
                onSaveEdit(draft === item.after?.value ? null : draft);
              }}
            >
              <label htmlFor={editId} className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Proposed value{languageText ? ` (${languageText})` : ""}
              </label>
              <textarea
                id={editId}
                dir="auto"
                lang={item.after?.language ?? undefined}
                autoFocus
                value={draft}
                maxLength={MAX_EDITED_VALUE_LENGTH}
                rows={Math.min(6, Math.max(2, Math.ceil(draft.length / 80)))}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  event.stopPropagation();
                  if (event.key === "Escape") onCancelEdit();
                  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) event.currentTarget.form?.requestSubmit();
                }}
                className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100"
              />
              <p className="wrap-anywhere text-xs text-slate-600 dark:text-slate-400">Original proposal: <bdi dir="auto">{item.after?.value}</bdi></p>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" size="sm" disabled={isBusy}>Save and accept</Button>
                <Button type="button" size="sm" variant="outline" onClick={onCancelEdit}>Cancel</Button>
              </div>
            </form>
          ) : (
            <div className="grid gap-1 text-sm sm:grid-cols-[4.5rem_minmax(0,1fr)]">
              {item.before !== null && (
                <>
                  <span className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">Before</span>
                  <Value term={item.before} tone="before" label="Before" />
                </>
              )}
              {proposed !== null && (
                <>
                  <span className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">{edited !== null ? "Edited" : "After"}</span>
                  <Value term={proposed} tone="after" label={edited !== null ? "Edited" : "After"} />
                </>
              )}
              {edited !== null && item.after && (
                <>
                  <span className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">Original value</span>
                  <Value term={item.after} tone="before" label="Original value" />
                </>
              )}
            </div>
          )}

          {isEdge && tripleObject && (
            <div>
              <button
                type="button"
                aria-expanded={showTriple}
                onClick={() => setShowTriple(!showTriple)}
                className="inline-flex items-center gap-1 rounded-sm text-xs font-medium text-slate-600 hover:text-slate-900 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 dark:text-slate-400 dark:hover:text-white"
              >
                {showTriple ? <ChevronDown aria-hidden="true" className="h-3 w-3" /> : <ChevronRight aria-hidden="true" className="h-3 w-3" />}
                {showTriple ? "Hide triple" : "Show triple"}
              </button>
              {showTriple && (
                <TripleChange
                  className="mt-1"
                  change={{
                    subject: item.entity.iri,
                    predicate: item.property ?? "",
                    object: tripleObject,
                    change_type: item.after !== null ? "added" : "removed",
                  }}
                />
              )}
            </div>
          )}
        </div>
      </div>

      {canReview && <div className="flex flex-wrap items-start gap-1.5 pl-7 sm:pl-0">
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-pressed={decision === "accepted" && !stale}
          aria-label={`Accept: ${rowLabel} on ${entityName}`}
          disabled={isBusy}
          onClick={() => onDecide(decision === "accepted" && !stale ? null : "accepted")}
          className={cn(
            "gap-1 max-md:h-10",
            decision === "accepted" && "border-emerald-700 bg-emerald-700 text-white hover:bg-emerald-800 dark:border-emerald-500 dark:bg-emerald-600",
          )}
        >
          <Check aria-hidden="true" className="h-4 w-4" />
          Accept
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-pressed={decision === "rejected" && !stale}
          aria-label={`Reject: ${rowLabel} on ${entityName}`}
          disabled={isBusy}
          onClick={() => onDecide(decision === "rejected" && !stale ? null : "rejected")}
          className={cn(
            "gap-1 max-md:h-10",
            decision === "rejected" && "border-slate-700 bg-slate-700 text-white hover:bg-slate-800 dark:border-slate-400 dark:bg-slate-500",
          )}
        >
          <X aria-hidden="true" className="h-4 w-4" />
          Reject
        </Button>
        {isEditable(item) && !isEditing && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label={`Edit proposed value: ${rowLabel} on ${entityName}`}
            disabled={isBusy}
            onClick={startEdit}
            className="gap-1 text-slate-700 max-md:h-10 dark:text-slate-200"
          >
            <Pencil aria-hidden="true" className="h-4 w-4" />
            Edit
          </Button>
        )}
        {edited !== null && !isEditing && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label={`Restore AI value: ${rowLabel} on ${entityName}`}
            disabled={isBusy}
            onClick={() => onSaveEdit(null)}
            className="gap-1 text-slate-700 max-md:h-10 dark:text-slate-200"
          >
            <Undo2 aria-hidden="true" className="h-4 w-4" />
            Restore AI value
          </Button>
        )}
      </div>}
    </li>
  );
});
