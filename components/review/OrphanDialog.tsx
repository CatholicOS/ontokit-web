"use client";

import { useId, useState } from "react";
import { AlertTriangle, CornerDownRight, Loader2 } from "lucide-react";
import { ParentClassPicker } from "@/components/editor/ParentClassPicker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { OrphanPolicy } from "@/lib/api/compare";
import { confirmationCopy, countLabel } from "@/lib/compare/format";
import {
  ORPHAN_LIST_LIMIT,
  POLICY_LABELS,
  allHaveSuggestion,
  allowedPolicies,
  batchOverturns,
  orphanConfirmLabel,
  orphanLine,
  orphanTitle,
  orphanWriteCount,
  overturnNote,
  cascadeOverturns,
  parentChoices,
  policyDescription,
  policyWrites,
  recommendationReason,
  recommendedPolicy,
  rejectChildrenBlocked,
  sharedSuggestion,
} from "@/lib/compare/orphans";
import type { OrphanPrompt, ReviewSession } from "@/lib/hooks/useReviewSession";
import { cn } from "@/lib/utils";

type DialogSession = Pick<ReviewSession, "orphanPrompt" | "resolveOrphans" | "cancelOrphans" | "busy">;

export interface OrphanDialogProps {
  session: DialogSession;
  projectId: string;
  accessToken?: string;
  /** The draft branch the class search reads. */
  branch?: string;
}

const EACH = "";
const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600 dark:focus-visible:outline-primary-400";

/**
 * Asks what happens to the classes a decision would leave without a parent.
 * The held write goes out only when the reviewer picks an option; Cancel and
 * Escape leave every decision as it was.
 */
export function OrphanDialog({ session, ...rest }: OrphanDialogProps) {
  const prompt = session.orphanPrompt;
  if (!prompt) return null;
  // A new question starts from its own recommended answer; so does one whose recommended option just became unavailable.
  const key = `${prompt.guard}:${prompt.kind}:${prompt.item?.change_id ?? ""}:${prompt.orphans.map(({ iri }) => iri).join("|")}:${batchOverturns(prompt) ? "batch-overturn" : ""}`;
  return <OrphanDialogBody key={key} prompt={prompt} session={session} {...rest} />;
}

function OrphanDialogBody({ prompt, session, projectId, accessToken, branch }: OrphanDialogProps & { prompt: OrphanPrompt }) {
  const id = useId();
  const { guard, orphans, confirmation } = prompt;
  const stuck = batchOverturns(prompt);
  const allowed = allowedPolicies(orphans, guard, stuck);
  const recommended = recommendedPolicy(orphans, guard, stuck);
  const suggestions = parentChoices(orphans);
  const shared = sharedSuggestion(orphans);
  const everyClassHasOne = allHaveSuggestion(orphans);

  const [policy, setPolicy] = useState<OrphanPolicy>(recommended);
  const [added, setAdded] = useState<Array<{ iri: string; label: string }>>([]);
  // "" sends no parent: the API then uses each class's own first suggestion.
  const [parent, setParent] = useState(everyClassHasOne ? EACH : suggestions[0]?.iri ?? EACH);
  const [searching, setSearching] = useState(false);
  const [remember, setRemember] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [opener] = useState(() => (typeof document === "undefined" ? null : (document.activeElement as HTMLElement | null)));

  const options = [...suggestions.filter(({ iri }) => !(shared && iri === shared.iri)), ...added.filter(({ iri }) => !suggestions.some((known) => known.iri === iri))];
  const needsPick = policy === "reparent" && parent === EACH && !everyClassHasOne;
  const selected = prompt.item ? [prompt.item.change_id] : [];
  const count = orphanWriteCount(policy, orphans, confirmation?.preview, selected, prompt.cascade);
  const overturns = overturnNote(prompt.cascade);
  // The option's own lines state the dependent changes, so the shared copy leaves its closure line out.
  const context = confirmation ? confirmationCopy(confirmation, { closure: false }).lines : [];
  const writes = guard === "reject" ? policyWrites(policy, prompt, confirmation?.preview, prompt.cascade) : [];
  const choosing = prompt.intent === "choose_parent";
  const blocked = rejectChildrenBlocked(orphans, stuck);
  const shown = expanded ? orphans : orphans.slice(0, ORPHAN_LIST_LIMIT);
  const hidden = orphans.length - shown.length;
  const many = orphans.length !== 1;
  const parentError = prompt.problem?.kind === "parent" ? prompt.problem.message : undefined;
  const retry = prompt.problem?.kind === "retry" ? prompt.problem.message : undefined;
  const reason = parent === EACH
    ? shared ? `${shared.label} is the ${shared.reason}.` : everyClassHasOne ? "Each class moves under its own suggested parent." : ""
    : suggestions.find(({ iri }) => iri === parent)?.reason.replace(/^parent/, "Parent") ?? "";

  const submit = () => {
    if (needsPick || session.busy) return;
    void session.resolveOrphans({
      policy,
      ...(policy === "reparent" && parent !== EACH ? { parent } : {}),
      ...(remember && guard === "reject" ? { remember: true } : {}),
      // The note under the option told the reviewer what this overturns.
      ...(policy === "reject_descendants" && cascadeOverturns(prompt.cascade) > 0 ? { overwrite: true } : {}),
    });
  };

  const picker = (
    <div className="space-y-1.5">
      <label htmlFor={`${id}-parent`} className="block text-xs font-medium text-slate-700 dark:text-slate-300">New parent</label>
      <div className="flex flex-wrap items-center gap-2">
        <select
          id={`${id}-parent`}
          value={parent}
          disabled={session.busy}
          aria-invalid={parentError ? true : undefined}
          aria-describedby={`${id}-parent-note`}
          onChange={(event) => setParent(event.target.value)}
          className={cn(
            "h-9 min-w-0 max-w-full flex-1 rounded-md border border-slate-300 bg-white px-2 text-sm text-slate-900 max-md:h-11 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100",
            focusRing, parentError && "border-red-600 dark:border-red-400",
          )}
        >
          {everyClassHasOne
            ? <option value={EACH}>{shared ? shared.label : "Suggested parent for each class"}</option>
            : <option value={EACH} disabled>Choose a parent</option>}
          {options.map(({ iri, label }) => <option key={iri} value={iri}>{label}</option>)}
        </select>
        <Button type="button" size="sm" variant="ghost" disabled={session.busy} aria-expanded={searching} onClick={() => setSearching((open) => !open)} className="max-md:h-11">
          Choose another class
        </Button>
      </div>
      <p id={`${id}-parent-note`} className="text-xs text-slate-600 dark:text-slate-400">
        {parentError
          ? <span role="alert" className="font-medium text-red-700 dark:text-red-400">{parentError}</span>
          : reason}
      </p>
      {searching && (
        <ParentClassPicker
          projectId={projectId}
          accessToken={accessToken}
          branch={branch}
          excludeIris={orphans.map(({ iri }) => iri)}
          onSelect={(iri, label) => {
            setAdded((known) => (known.some((entry) => entry.iri === iri) ? known : [...known, { iri, label }]));
            setParent(iri);
          }}
          onClose={() => setSearching(false)}
        />
      )}
    </div>
  );

  const option = (value: OrphanPolicy) => {
    const off = !allowed.includes(value);
    const checked = policy === value;
    return (
      <div key={value} className="py-2.5 first:pt-1">
        <label className={cn("flex items-start gap-2.5", off ? "cursor-not-allowed" : "cursor-pointer")}>
          <input
            type="radio"
            name={`${id}-policy`}
            value={value}
            checked={checked}
            disabled={off || session.busy}
            aria-describedby={`${id}-${value}`}
            onChange={() => setPolicy(value)}
            className="mt-0.5 h-4 w-4 shrink-0 accent-primary-600 max-md:h-5 max-md:w-5 dark:accent-primary-400"
          />
          <span className="min-w-0">
            <span className={cn("text-sm font-medium", off ? "text-slate-500 dark:text-slate-400" : "text-slate-900 dark:text-slate-100")}>
              {POLICY_LABELS[value]}
            </span>
            {value === recommended && !off && (
              <span className="ml-2 text-xs font-semibold text-primary-700 dark:text-primary-300">Recommended</span>
            )}
            <span id={`${id}-${value}`} className="block text-sm text-slate-600 dark:text-slate-400">
              {off ? blocked : policyDescription(value, orphans)}
              {value === recommended && !off && ` ${recommendationReason(orphans, guard, stuck)}`}
            </span>
            {value === "reject_descendants" && !off && overturns && (
              <span data-testid="orphan-overturns" className="mt-0.5 flex items-start gap-1 text-sm font-medium text-amber-900 dark:text-amber-200">
                <AlertTriangle aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-400" />
                {overturns}
              </span>
            )}
          </span>
        </label>
        {value === "reparent" && checked && <div className="mt-2 pl-[1.625rem] max-md:pl-[1.875rem]">{picker}</div>}
      </div>
    );
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !session.busy) session.cancelOrphans(); }}>
      <DialogContent
        data-testid="orphan-dialog"
        onEscapeKeyDown={(event) => { if (searching) event.preventDefault(); }}
        onCloseAutoFocus={(event) => {
          // The button that asked is often disabled or redrawn while the write runs,
          // so return focus to the change itself, or to whatever held it before.
          const row = prompt.item && document.querySelector<HTMLElement>(`[data-change-id="${CSS.escape(prompt.item.change_id)}"]`);
          const target = row ?? (opener?.isConnected ? opener : null);
          if (!target) return;
          event.preventDefault();
          target.focus();
        }}
        className={cn(
          "max-h-[90dvh] gap-3 overflow-y-auto sm:max-w-xl",
          // Phone: a sheet docked to the bottom of the screen, as the graph's detail is.
          "max-md:top-auto max-md:bottom-0 max-md:left-0 max-md:max-w-none max-md:translate-x-0 max-md:translate-y-0 max-md:rounded-t-2xl max-md:border-x-0 max-md:border-b-0 max-md:p-4 max-md:pb-[max(1rem,env(safe-area-inset-bottom))]",
          "max-md:data-[state=open]:slide-in-from-left-0 max-md:data-[state=open]:slide-in-from-bottom-8 max-md:data-[state=closed]:slide-out-to-left-0 max-md:data-[state=closed]:slide-out-to-bottom-8 max-md:data-[state=open]:zoom-in-100 max-md:data-[state=closed]:zoom-out-100",
        )}
      >
        <DialogHeader className="pr-6 text-left">
          <DialogTitle className="text-base leading-snug">{orphanTitle(prompt)}</DialogTitle>
          <DialogDescription className="text-slate-600 dark:text-slate-300">
            {choosing
              ? `The review moves a class only as part of accepting it. This accepts ${orphans[0].label}${prompt.item?.change_type === "entity_added" ? "" : ", this change,"} and the new parent link; its other changes stay undecided. Nothing is saved until you choose.`
              : guard === "accept"
                ? `A class needs a parent to reach the pull request. Move ${many ? "them" : "it"} under another class to accept ${many ? "them" : "it"}. Nothing is saved until you choose.`
                : `Choose what happens to ${many ? "them" : "it"}. Nothing is saved until you choose.`}
          </DialogDescription>
        </DialogHeader>

        {prompt.again && (
          <p role="status" className="flex items-start gap-1.5 text-sm text-amber-900 dark:text-amber-200">
            <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
            {prompt.again === "refs_moved"
              ? "The draft changed before your choice saved. Check the list, then choose again."
              : prompt.again === "overturns"
                ? "Rejecting the children now overturns changes you accepted. Nothing was saved. Check the count, then choose again."
                : "That choice no longer fits these classes. Choose again."}
          </p>
        )}

        <ul aria-label={many ? "Classes left without a parent" : "Class left without a parent"} className="space-y-1 border-l-2 border-amber-500 pl-3 text-sm text-slate-900 dark:border-amber-400 dark:text-slate-100">
          {shown.map((orphan) => (
            <li key={orphan.iri} className="flex items-start gap-1.5">
              <CornerDownRight aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500 dark:text-slate-400" />
              <span className="min-w-0 wrap-anywhere">
                <bdi className="font-medium">{orphan.label}</bdi>
                {orphan.descendant_count > 0 && <span className="text-slate-600 dark:text-slate-400">{orphanLine(orphan).slice(orphan.label.length)}</span>}
                {!orphan.added_in_draft && <span className="text-slate-600 dark:text-slate-400">, already in the ontology</span>}
              </span>
            </li>
          ))}
          {hidden > 0 && (
            <li>
              <button type="button" onClick={() => setExpanded(true)} className={cn("rounded-sm text-sm font-medium text-primary-700 underline underline-offset-2 max-md:min-h-11 dark:text-primary-300", focusRing)}>
                and {countLabel(hidden, "more class", "more classes")}
              </button>
            </li>
          )}
        </ul>

        {guard === "accept" ? picker : (
          <fieldset className="min-w-0">
            <legend className="text-sm font-semibold text-slate-900 dark:text-slate-100">What happens to {many ? "these classes" : "this class"}?</legend>
            <div className="divide-y divide-slate-200 dark:divide-slate-700">
              {(["reject_descendants", "reparent", "leave_undecided"] as const).map(option)}
            </div>
          </fieldset>
        )}

        {writes.length > 0 && (
          <p data-testid="orphan-writes" aria-live="polite" className="text-sm text-slate-800 dark:text-slate-200">
            <span className="font-semibold">{POLICY_LABELS[policy].replace("…", "")}: </span>
            {writes.join(" ")}
          </p>
        )}

        {context.length > 0 && guard === "reject" && (
          <ul className="space-y-0.5 text-xs text-slate-600 dark:text-slate-400">
            {context.map((line) => <li key={line}>{line}</li>)}
          </ul>
        )}

        {guard === "reject" && (
          <label className="flex cursor-pointer items-start gap-2.5 text-sm text-slate-800 dark:text-slate-200">
            <input
              type="checkbox"
              checked={remember}
              disabled={session.busy}
              onChange={(event) => setRemember(event.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-primary-600 max-md:h-5 max-md:w-5 dark:accent-primary-400"
            />
            <span>
              Use this choice for the rest of this review
              {policy === "reparent" && <span className="block text-xs text-slate-600 dark:text-slate-400">Later classes move under their own suggested parent.</span>}
            </span>
          </label>
        )}

        {retry && (
          <p role="alert" className="flex items-start gap-1.5 text-sm font-medium text-red-700 dark:text-red-400">
            <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
            {retry}
          </p>
        )}

        <DialogFooter className="gap-2 sm:space-x-0">
          <Button type="button" variant="outline" disabled={session.busy} onClick={session.cancelOrphans} className="max-md:h-11">Cancel</Button>
          <Button type="button" disabled={session.busy || needsPick} onClick={submit} className="max-md:h-11">
            {session.busy && <Loader2 aria-hidden="true" className="mr-2 h-4 w-4 animate-spin motion-reduce:animate-none" />}
            {retry ? "Try again" : orphanConfirmLabel(policy, guard, orphans, count)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
