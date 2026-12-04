"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { ArrowLeftRight, Check, GitPullRequest, Sparkles, Undo2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  COMPARE_DECISIONS,
  COMPARE_ENTITY_TYPES,
  COMPARE_ORIGINS,
  MAX_INSTRUCTION_LENGTH,
  MAX_DECISION_BATCH,
  MAX_APPLY_TITLE_LENGTH,
  type ComparePullRequestResult,
  type CompareChangeType,
  type CompareFilters,
  type CompareSummary,
  type NormalizedCompareFilters,
  type DecisionCounts,
} from "@/lib/api/compare";
import {
  CHANGE_TYPE_LABELS,
  DECISION_FILTER_LABELS,
  ENTITY_TYPE_FILTER_LABELS,
  ORIGIN_FILTER_LABELS,
  confirmationCopy,
  countLabel,
  languageName,
} from "@/lib/compare/format";
import type { BulkFailure, ReviewConfirmation } from "@/lib/hooks/useReviewSession";
import { cn } from "@/lib/utils";

const selectClass = "h-9 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 text-sm text-slate-900 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100";

export function RefPickers({
  refs, base, head, onChange,
}: {
  refs: string[];
  base: string | undefined;
  head: string | undefined;
  onChange: (next: { base?: string; head?: string }) => void;
}) {
  const baseId = useId();
  const headId = useId();
  const options = (selected: string | undefined) => {
    const all = selected && !refs.includes(selected) ? [selected, ...refs] : refs;
    return all.map((ref) => <option key={ref} value={ref}>{ref}</option>);
  };
  return (
    <div className="grid items-end gap-2 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
      <div className="min-w-0">
        <label htmlFor={baseId} className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">Base (original)</label>
        <select id={baseId} className={selectClass} value={base ?? ""} onChange={(event) => onChange({ base: event.target.value || undefined, head })}>
          <option value="">Choose a branch</option>
          {options(base)}
        </select>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-label="Swap base and head"
        disabled={!base || !head}
        onClick={() => onChange({ base: head, head: base })}
        className="h-9 justify-self-start text-slate-600 dark:text-slate-300"
      >
        <ArrowLeftRight aria-hidden="true" className="h-4 w-4" />
      </Button>
      <div className="min-w-0">
        <label htmlFor={headId} className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">Head (draft)</label>
        <select id={headId} className={selectClass} value={head ?? ""} onChange={(event) => onChange({ base, head: event.target.value || undefined })}>
          <option value="">Choose a branch</option>
          {options(head)}
        </select>
      </div>
    </div>
  );
}

function Chip({ pressed, label, count, onClick }: { pressed: boolean; label: string; count?: number; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        "inline-flex min-h-8 items-center gap-1.5 rounded-md border px-2 py-1 text-left text-sm max-md:min-h-10",
        "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 dark:focus-visible:ring-primary-400",
        pressed
          ? "border-primary-700 bg-primary-700 text-white dark:border-primary-400 dark:bg-primary-500"
          : "border-slate-300 bg-white text-slate-800 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800",
      )}
    >
      {label}
      {count !== undefined && (
        <span className={cn("font-mono text-xs tabular-nums", pressed ? "text-white" : "text-slate-600 dark:text-slate-400")}>
          {count.toLocaleString("en-US")}
        </span>
      )}
    </button>
  );
}

type FilterKey = keyof CompareFilters;

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={title} className="min-w-0 space-y-1.5">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">{title}</h3>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

export function CompareDigest({
  summary, filters, onToggle, onClear,
}: {
  summary: CompareSummary;
  filters: NormalizedCompareFilters;
  onToggle: (key: FilterKey, value: string) => void;
  onClear: () => void;
}) {
  const changeTypes = Object.entries(summary.by_change_type)
    .filter(([, count]) => count)
    .sort(([, left], [, right]) => (right ?? 0) - (left ?? 0)) as Array<[CompareChangeType, number]>;
  const languages = Object.entries(summary.by_language).sort(([, left], [, right]) => right - left);
  const active = Object.values(filters).some((values) => values.length > 0);
  const decisionCounts = summary.by_decision;

  return (
    <section aria-labelledby="compare-digest-heading" className="space-y-3 rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="compare-digest-heading" className="font-semibold text-slate-900 dark:text-white">
          {countLabel(summary.total_changes, "change")} across {countLabel(summary.entities_changed, "entity", "entities")}
        </h2>
        {active && (
          <Button type="button" variant="ghost" size="sm" onClick={onClear} className="text-slate-700 dark:text-slate-200">
            Clear filters
          </Button>
        )}
      </div>
      <p className="text-sm text-slate-600 dark:text-slate-400">Select counts to filter the changes. Bulk actions apply to every change that matches.</p>
      <div className="grid gap-4 lg:grid-cols-2">
        <Group title="Change type">
          {changeTypes.map(([type, count]) => (
            <Chip key={type} label={CHANGE_TYPE_LABELS[type]} count={count} pressed={filters.change_type.includes(type)} onClick={() => onToggle("change_type", type)} />
          ))}
        </Group>
        <Group title="Language">
          {languages.length ? languages.map(([tag, count]) => (
            <Chip key={tag} label={`${languageName(tag)} (${tag})`} count={count} pressed={filters.language.includes(tag)} onClick={() => onToggle("language", tag)} />
          )) : <p className="text-sm text-slate-600 dark:text-slate-400">No language-tagged changes</p>}
        </Group>
        <Group title="Origin">
          {COMPARE_ORIGINS.map((origin) => (
            <Chip key={origin} label={ORIGIN_FILTER_LABELS[origin]} count={summary.by_origin[origin] ?? 0} pressed={filters.origin.includes(origin)} onClick={() => onToggle("origin", origin)} />
          ))}
        </Group>
        <div className="grid gap-4 sm:grid-cols-2">
          <Group title="Entity type">
            {COMPARE_ENTITY_TYPES.map((type) => (
              <Chip key={type} label={ENTITY_TYPE_FILTER_LABELS[type]} pressed={filters.entity_type.includes(type)} onClick={() => onToggle("entity_type", type)} />
            ))}
          </Group>
          <Group title="Decision">
            {COMPARE_DECISIONS.map((decision) => (
              <Chip key={decision} label={DECISION_FILTER_LABELS[decision]} count={decisionCounts[decision]} pressed={filters.decision.includes(decision)} onClick={() => onToggle("decision", decision)} />
            ))}
          </Group>
        </div>
      </div>
    </section>
  );
}

export function ReviewProgress({ counts }: { counts: DecisionCounts }) {
  const { accepted = 0, rejected = 0, pending = 0, undecided = 0 } = counts;
  const total = accepted + rejected + pending + undecided;
  const percent = (value: number) => (total ? (value / total) * 100 : 0);
  return (
    <div className="min-w-0 flex-1 space-y-1.5">
      <p className="text-sm text-slate-900 dark:text-white" data-testid="review-count">
        <span className="font-semibold">{accepted.toLocaleString("en-US")} accepted</span>
        <span className="text-slate-500 dark:text-slate-400"> · </span>
        <span className="font-semibold">{rejected.toLocaleString("en-US")} rejected</span>
        <span className="text-slate-500 dark:text-slate-400"> · </span>
        {(undecided + pending).toLocaleString("en-US")} undecided of {total.toLocaleString("en-US")}
      </p>
      <div aria-hidden="true" className="flex h-1.5 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
        <div className="bg-emerald-600" style={{ width: `${percent(accepted)}%` }} />
        <div className="bg-slate-500" style={{ width: `${percent(rejected)}%` }} />
      </div>
    </div>
  );
}

export function BulkActions({
  matching, scope, disabled, onBulk,
}: {
  matching: number;
  scope: string;
  disabled: boolean;
  onBulk: (decision: "accepted" | "rejected" | null) => void;
}) {
  const [confirming, setConfirming] = useState<"accepted" | "rejected" | null | undefined>();
  const what = scope ? `${countLabel(matching, "matching change")} (${scope})` : `all ${countLabel(matching, "change")}`;
  if (confirming !== undefined) {
    const verb = confirming === "accepted" ? "Accept" : confirming === "rejected" ? "Reject" : "Clear decisions on";
    return (
      <div role="group" aria-label="Confirm bulk decision" className="flex flex-wrap items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100">
        <span>{verb} {what}? {confirming === null ? "This clears every matching decision and edit." : "Earlier decisions and edits stay as they are."} {matching > MAX_DECISION_BATCH && "This batch is too large to undo in one request."}</span>
        <Button type="button" size="sm" autoFocus disabled={disabled || matching === 0} onClick={() => { onBulk(confirming); setConfirming(undefined); }}>
          {verb} {countLabel(matching, "change")}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={() => setConfirming(undefined)}>Cancel</Button>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap gap-2">
      <Button type="button" size="sm" variant="outline" disabled={disabled || matching === 0} onClick={() => setConfirming("accepted")} className="gap-1 max-md:h-10">
        <Check aria-hidden="true" className="h-4 w-4" />
        Accept {scope ? "matching" : "all"} ({matching.toLocaleString("en-US")})
      </Button>
      <Button type="button" size="sm" variant="outline" disabled={disabled || matching === 0} onClick={() => setConfirming("rejected")} className="gap-1 max-md:h-10">
        <X aria-hidden="true" className="h-4 w-4" />
        Reject {scope ? "matching" : "all"} ({matching.toLocaleString("en-US")})
      </Button>
      <Button type="button" size="sm" variant="ghost" disabled={disabled || matching === 0} onClick={() => setConfirming(null)} className="text-slate-700 max-md:h-10 dark:text-slate-200">
        Clear decisions
      </Button>
    </div>
  );
}

/** Inline confirmation for a write that reaches past what the reviewer clicked: linked changes, overwrites, or moved refs. */
export function DecisionConfirmation({
  confirmation, disabled, onConfirm, onCancel,
}: {
  confirmation: ReviewConfirmation;
  disabled: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const copy = confirmationCopy(confirmation);
  return (
    <div role="alertdialog" aria-label={copy.title} className="space-y-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100">
      <p className="font-semibold">{copy.title}</p>
      <ul className="list-disc space-y-0.5 pl-5">
        {copy.lines.map((line) => <li key={line}>{line}</li>)}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" autoFocus disabled={disabled || copy.total === 0} onClick={onConfirm} className="max-md:h-10">{copy.confirmLabel}</Button>
        <Button type="button" size="sm" variant="outline" onClick={onCancel} className="max-md:h-10">Cancel</Button>
      </div>
    </div>
  );
}

export function BulkFailureNotice({ failure, disabled, onRetry }: { failure: BulkFailure; disabled: boolean; onRetry: () => void }) {
  return (
    <p role="alert" className="flex flex-wrap items-center gap-2 text-sm font-medium text-red-700 dark:text-red-400">
      <span>{failure.message} {countLabel(failure.decided, "change")} decided; {countLabel(failure.remaining, "change")} left.</span>
      <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={onRetry}>Retry</Button>
    </p>
  );
}

export function UndoButton({ label, disabled, onUndo }: { label: string | undefined; disabled: boolean; onUndo: () => void }) {
  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      disabled={disabled || !label}
      onClick={onUndo}
      title={label ? `Undo: ${label}` : "Nothing to undo"}
      aria-label={label ? `Undo: ${label}` : "Undo"}
      className="gap-1 text-slate-700 max-md:h-10 dark:text-slate-200"
    >
      <Undo2 aria-hidden="true" className="h-4 w-4" />
      Undo
    </Button>
  );
}

export function RevisePanel({
  selectedCount, busy, error, onSubmit, onClear,
}: {
  selectedCount: number;
  busy: boolean;
  error: string | undefined;
  onSubmit: (instruction: string) => Promise<boolean>;
  onClear: () => void;
}) {
  const [instruction, setInstruction] = useState("");
  const id = useId();
  if (selectedCount === 0) return null;
  return (
    <section aria-labelledby={`${id}-heading`} className="rounded-lg border border-purple-300 bg-purple-50 p-4 dark:border-purple-800 dark:bg-purple-950/30">
      <form
        className="space-y-2"
        onSubmit={async (event) => {
          event.preventDefault();
          if (await onSubmit(instruction)) setInstruction("");
        }}
      >
        <h2 id={`${id}-heading`} className="flex items-center gap-2 text-sm font-semibold text-purple-950 dark:text-purple-100">
          <Sparkles aria-hidden="true" className="h-4 w-4" />
          Ask AI to revise {countLabel(selectedCount, "selected change")}
        </h2>
        <label htmlFor={id} className="block text-sm text-purple-950 dark:text-purple-100">Instruction</label>
        <textarea
          id={id}
          value={instruction}
          maxLength={MAX_INSTRUCTION_LENGTH}
          rows={2}
          placeholder="For example: use the full legal term in Spanish, not the short form."
          onChange={(event) => setInstruction(event.target.value)}
          className="w-full rounded-md border border-purple-300 bg-white px-2 py-1.5 text-sm text-slate-900 placeholder:text-slate-500 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 dark:border-purple-700 dark:bg-slate-950 dark:text-slate-100"
        />
        {error && <p role="alert" className="text-sm font-medium text-red-700 dark:text-red-400">{error}</p>}
        <p className="text-xs text-purple-900 dark:text-purple-200">Revisions arrive as new proposals in this list. Nothing applies until you accept it.</p>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="sm" disabled={busy || !instruction.trim()} className="max-md:h-10">
            {busy ? "Asking AI…" : "Ask AI to revise"}
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={onClear} className="max-md:h-10">Clear selection</Button>
        </div>
      </form>
    </section>
  );
}

/** Acceptances apply kept out because they no longer describe the current change. */
function heldBack({ left_out }: ComparePullRequestResult) {
  return (left_out?.stale ?? 0) + (left_out?.superseded ?? 0) + (left_out?.dependency_left_out ?? 0);
}

export function CreatePullRequest({
  projectId, accepted, head, busy, result, existing, error, onCreate,
}: {
  projectId: string;
  /** The open review pull request for this pair, when the API reports one. */
  existing?: { number: number };
  accepted: number;
  head: string;
  busy: boolean;
  result: ComparePullRequestResult | undefined;
  error: string | undefined;
  onCreate: (title: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState(`Apply reviewed changes from ${head}`);
  const id = useId();
  if (result) {
    return (
      <p role="status" className="flex flex-wrap items-center gap-2 text-sm text-emerald-900 dark:text-emerald-200">
        <GitPullRequest aria-hidden="true" className="h-4 w-4" />
        {result.already_existed ? "Updated pull request" : "Pull request"} #{result.pull_request_number} holds {countLabel(result.applied, "accepted change")}.
        {heldBack(result) > 0 && <span>{countLabel(heldBack(result), "acceptance")} stayed out and {heldBack(result) === 1 ? "needs" : "need"} renewal.</span>}
        <Link
          href={`/projects/${encodeURIComponent(projectId)}/pull-requests/${result.pull_request_number}`}
          className="font-medium underline underline-offset-2 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500"
        >
          Open pull request #{result.pull_request_number}
        </Link>
      </p>
    );
  }
  if (!open) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        {existing && (
          <Link
            href={`/projects/${encodeURIComponent(projectId)}/pull-requests/${existing.number}`}
            className="text-sm font-medium text-slate-800 underline underline-offset-2 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 dark:text-slate-200"
          >
            Pull request #{existing.number} is open
          </Link>
        )}
        <Button type="button" size="sm" disabled={accepted === 0 || busy} onClick={() => setOpen(true)} className="gap-1 max-md:h-10">
          <GitPullRequest aria-hidden="true" className="h-4 w-4" />
          {existing ? `Update pull request #${existing.number}` : "Create pull request"} from accepted ({accepted.toLocaleString("en-US")})
        </Button>
      </div>
    );
  }
  return (
    <form
      className="flex w-full flex-wrap items-end gap-2"
      onSubmit={(event) => { event.preventDefault(); onCreate(title); }}
    >
      <div className="min-w-0 flex-1">
        <label htmlFor={id} className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Pull request title</label>
        <input
          id={id}
          value={title}
          autoFocus
          maxLength={MAX_APPLY_TITLE_LENGTH}
          onChange={(event) => setTitle(event.target.value)}
          className="h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-sm text-slate-900 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100"
        />
      </div>
      <Button type="submit" size="sm" disabled={busy || !title.trim()} className="h-9">
        {busy ? (existing ? "Updating…" : "Creating…") : `${existing ? "Update" : "Create"} with ${countLabel(accepted, "change")}`}
      </Button>
      <Button type="button" size="sm" variant="outline" onClick={() => setOpen(false)} className="h-9">Cancel</Button>
      {error && <p role="alert" className="w-full text-sm font-medium text-red-700 dark:text-red-400">{error}</p>}
      <p className="w-full text-xs text-slate-600 dark:text-slate-400">Rejected, pending, and undecided changes stay out of the pull request.</p>
    </form>
  );
}
