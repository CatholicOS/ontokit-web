import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  MAX_COMPARE_PAGE_SIZE,
  MAX_DECISION_BATCH,
  NEEDS_RENEWAL,
  needsRenewal,
  type CompareBackend,
  type CompareDecision,
  type CompareFilters,
  type CompareItem,
  type CompareNextResponse,
  type ComparePair,
  type ComparePullRequestRef,
  type ComparePullRequestResult,
  type CompareResponse,
  type CompareTreeKind,
  type DecisionMark,
  type DecisionPreview,
  type DecisionResult,
  type DecisionWriteOptions,
  type NormalizedCompareFilters,
  type Orphan,
  type OrphanCascade,
  type OrphanPolicy,
  type ReviseResult,
  type RevisionResult,
} from "@/lib/api/compare";
import { ApiError, getApiErrorMessage } from "@/lib/api/client";
import { changeSummary, countLabel, describeFilters } from "@/lib/compare/format";
import { loadMoveAdjustment, loadMoveClosureIds } from "@/lib/compare/decisionUnits";
import {
  cascadeOfError,
  cascadeRefused,
  invalidOrphanParent,
  orphanAnnouncement,
  orphansNeedingDecision,
  rememberedApplies,
  type OrphanChoice,
  type OrphanGuard,
} from "@/lib/compare/orphans";
import { compareKey, isHeadMovedError } from "@/lib/hooks/useCompare";
import { getLocalName } from "@/lib/utils";

/**
 * One review session for a base and head pair. The List, Tree, and Graph views
 * all decide, bulk-decide, undo, revise, and create the pull request through
 * this hook, so the rules live in one place (KTD9):
 *
 * - A bulk write always previews first and never overwrites a decision unless
 *   the reviewer confirmed the overwrite count.
 * - A write that pulls in other changes (an added class, its dependents, the
 *   other half of a move) waits for the reviewer's confirmation.
 * - When the refs move, only a single write with no closure retries by itself.
 *   Every other write previews again against the new commits and waits for a
 *   fresh confirmation, so nothing that arrived on the moved head is accepted
 *   unseen (KTD8).
 * - A write that would leave classes without a parent waits for the reviewer to
 *   say what happens to them. Nothing is stored until they choose; a policy
 *   they asked to reuse answers for the rest of the session.
 */

export interface ReviewConfirmation {
  kind: "single" | "bulk";
  decision: CompareDecision;
  preview: DecisionPreview;
  /** Bulk: the filter set the write covers. */
  filters?: CompareFilters;
  /** Bulk: plain-language scope, such as "Spanish, label added". */
  scope?: string;
  overwrite: boolean;
  /** Single: the change the reviewer acted on. */
  item?: CompareItem;
  mark?: DecisionMark;
  onSaved?: () => void;
  /** Why the reviewer must confirm again after already confirming once. */
  again?: "refs_moved" | "count_changed" | "closure_changed";
  undoable: boolean;
  /** Bulk: how far the item count sits above the decision count (a move's parent changes are one decision). */
  moveDelta?: number;
  /** Single: closure members already counted in the selected move, or null if the group could not be verified. */
  moveClosureIds?: string[] | null;
  /** A remembered orphan policy this write will send. */
  orphan?: OrphanChoice;
}

/** A write on hold until the reviewer says what happens to the classes it strands. */
export interface OrphanPrompt {
  guard: OrphanGuard;
  kind: "single" | "bulk";
  decision: CompareDecision;
  orphans: Orphan[];
  /** The write as previewed; absent when the count could not be read. */
  confirmation?: ReviewConfirmation;
  item?: CompareItem;
  /** Accept guard: labels of the parents that were rejected. */
  rejectedParents?: string[];
  /** The reviewer asked to move a "Needs parent" class; the API moves it by accepting it. */
  intent?: "choose_parent";
  /** What rejecting the children too would add, when the API reports it. */
  cascade?: OrphanCascade;
  /** Why the dialog is back after a choice: the draft moved, or the API refused the policy. */
  again?: "refs_moved" | "policy_refused" | "overturns";
  /** `parent`: the picker's target was refused. `retry`: the draft write failed and can be sent again. */
  problem?: { kind: "parent" | "retry"; message: string };
}

interface HeldWrite {
  mark?: DecisionMark;
  previous?: DecisionMark;
  options?: BulkOptions;
  onSaved?: () => void;
}

export interface BulkFailure {
  decision: CompareDecision;
  /** Changes the failed write decided before it stopped. */
  decided: number;
  remaining: number;
  message: string;
}

export type ReviewOutcome =
  | { status: "saved"; updated: number; closureApplied: number }
  | { status: "confirm" }
  | { status: "replaced" }
  | { status: "blocked" }
  | { status: "error" };

export interface BulkOptions {
  /** Narrow or replace the session filters, for example with a `subtree`. */
  filters?: CompareFilters;
  /** Replace earlier decisions. The confirmation states the count. */
  overwrite?: boolean;
  /** The caller already showed its own confirmation; write unless the preview pulls in more. */
  preconfirmed?: boolean;
  /** Snapshot the touched marks so the write can be undone (List view). */
  undoable?: boolean;
}

interface UndoEntry { label: string; marks: DecisionMark[]; expected: DecisionMark[]; snapshot: string }

export interface ReviewSessionOptions {
  projectId: string;
  backend: CompareBackend;
  /** `null` while authentication resolves; nothing loads until it settles. */
  viewer: string | null;
  base: string | undefined;
  head: string | undefined;
  filters: NormalizedCompareFilters;
  canReview: boolean;
  /** The List view passes its own page; without it the session loads a one-row summary. */
  source?: { data: CompareResponse | undefined; blocked: boolean };
  kind?: CompareTreeKind;
  /** Count changes that need renewal for the review bar. */
  trackRenewal?: boolean;
  /** Replaces the default refetch after a write. */
  onWrote?: () => Promise<void>;
  onAnnounce?: (message: string) => void;
}

function recoverMark(item: CompareItem): DecisionMark {
  return {
    change_id: item.change_id,
    decision: item.decision?.decision ?? "pending",
    edited_value: item.decision?.edited_value?.value ?? null,
    comment: item.decision?.comment ?? null,
  };
}

function isOversizedPage(error: unknown) {
  return error instanceof ApiError && error.status === 413
    && typeof error.detail === "string" && error.detail.includes("smaller page");
}

/** Sentences for coded review errors whose body carries no message of its own. */
const CODED_ERRORS: Record<string, string> = {
  change_superseded: "A newer AI proposal replaced this change. Decide the newer proposal instead.",
  closure_rejected: "These changes need added classes that you rejected. Confirm to accept those classes too.",
  count_mismatch: "The number of decisions this would replace changed. Check the new count and confirm again.",
};

function reviewErrorMessage(error: unknown, fallback: string) {
  const code = errorCode(error);
  const detail = error instanceof ApiError ? error.detail as Record<string, unknown> | null : null;
  if (code && CODED_ERRORS[code] && typeof detail?.message !== "string") return CODED_ERRORS[code];
  return getApiErrorMessage(error, fallback);
}

/** The replacement a `change_superseded` refusal names. */
export function supersededBy(error: unknown): { changeId: string; by: string } | undefined {
  if (errorCode(error) !== "change_superseded") return undefined;
  const { change_id, superseded_by } = (error as ApiError).detail as Record<string, unknown>;
  return typeof superseded_by === "string" && /^[0-9a-f]{8,64}$/.test(superseded_by)
    ? { changeId: typeof change_id === "string" ? change_id : "", by: superseded_by }
    : undefined;
}

function errorCode(error: unknown) {
  if (!(error instanceof ApiError) || !error.detail || typeof error.detail !== "object") return undefined;
  const code = (error.detail as Record<string, unknown>).code;
  return typeof code === "string" ? code : undefined;
}

const isParentChange = (item: CompareItem) => item.change_type === "parent_added" || item.change_type === "parent_removed";

/** Whether a single write can pull in other changes; only then does it need a preview. */
export function mayHaveClosure(item: CompareItem, decision: CompareDecision) {
  if (isParentChange(item)) return true;
  if (decision === "accepted") return !!item.depends_on || (item.depends_on_ids?.length ?? 0) > 0;
  return decision === "rejected" && item.change_type === "entity_added";
}

const hasClosure = (preview: DecisionPreview) => preview.closure.length > 0;
const untouched = (item: CompareItem) => !item.decision || item.decision.decision === "pending" || needsRenewal(item.decision);
const VERBS: Record<CompareDecision, string> = { accepted: "Accepted", rejected: "Rejected", pending: "Cleared decisions on" };

export function useReviewSession({
  projectId, backend, viewer, base, head, filters, canReview, source, kind, trackRenewal = false, onWrote, onAnnounce,
}: ReviewSessionOptions) {
  const queryClient = useQueryClient();
  const diffKey = useMemo(() => [...compareKey(projectId, viewer), "diff"] as const, [projectId, viewer]);
  const enabled = !!projectId && !!base && !!head && base !== head && viewer !== null;
  const pairKey = JSON.stringify([projectId, viewer, base, head]);

  const own = useQuery({
    queryKey: [...diffKey, "summary", base, head, filters],
    queryFn: () => backend.compare({ ...filters, base: base!, head: head!, limit: 1 }),
    enabled: enabled && !source,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: true,
    staleTime: 30_000,
    retry: (failures, error) => !(error instanceof ApiError && error.status < 500) && failures < 2,
  });
  // One count rule: a move's parent changes are one decision, as the tree counts them.
  const moves = useQuery({
    queryKey: [...diffKey, "moves", base, head],
    queryFn: () => loadMoveAdjustment(backend, { base: base!, head: head! }),
    enabled: enabled && !source,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    retry: false,
  });
  const filtered = Object.values(filters).some((values) => Array.isArray(values) && values.length > 0);
  const shownMoves = useQuery({
    queryKey: [...diffKey, "moves", base, head, filters],
    queryFn: () => loadMoveAdjustment(backend, { base: base!, head: head! }, filters),
    enabled: enabled && !source && filtered,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    retry: false,
  });
  const renewal = useQuery({
    queryKey: [...diffKey, "renewal", base, head],
    queryFn: () => backend.compare({ base: base!, head: head!, decision: [NEEDS_RENEWAL], limit: 1 }),
    // An API that counts renewal in its summary spares this extra read.
    enabled: enabled && trackRenewal && (!!source || (!own.isLoading && own.data?.summary.needs_renewal === undefined)),
    refetchOnWindowFocus: true,
    staleTime: 30_000,
    retry: false,
  });
  // The tree owns the "needs parent" count; its roots sum every flagged class.
  const needsParent = useQuery({
    queryKey: [...diffKey, "needs-parent", base, head],
    queryFn: async () => (await backend.tree({ base: base!, head: head!, kind: "class" })).nodes
      .reduce((total, node) => total + (node.counts.needs_parent ?? 0), 0),
    enabled: enabled && trackRenewal,
    staleTime: 30_000,
    retry: false,
  });
  const loaded = source ? source.data : own.data;
  const data = loaded && loaded.base === base && loaded.head === head ? loaded : undefined;

  const [busy, setBusy] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [headMoved, setHeadMoved] = useState(false);
  const [error, setErrorText] = useState<string>();
  /** The proposal that replaced a change the reviewer tried to decide, so the bar can offer the way to it. */
  const [superseded, setSuperseded] = useState<{ changeId: string; by: string }>();
  const setError = useCallback((message: string | undefined) => { setErrorText(message); setSuperseded(undefined); }, []);
  const [undoUnavailable, setUndoUnavailable] = useState(false);
  const [undoStack, setUndoStack] = useState<UndoEntry[]>([]);
  const [confirmation, setConfirmation] = useState<ReviewConfirmation>();
  const [bulkFailure, setBulkFailure] = useState<BulkFailure & { options: BulkOptions }>();
  const [pullRequest, setPullRequest] = useState<ComparePullRequestResult>();
  const [pullRequestError, setPullRequestError] = useState<string>();
  const [orphanPrompt, setOrphanPrompt] = useState<OrphanPrompt & { held: HeldWrite }>();
  /** Session-scoped: the orphan policy the reviewer asked to reuse. Never sent to the server as a setting. */
  const [rememberedOrphanPolicy, setRememberedOrphanPolicy] = useState<OrphanPolicy>();
  /** Classes apply left out for lacking a parent, from the last pull request attempt. */
  const [leftOutNeedsParent, setLeftOutNeedsParent] = useState(0);
  /** SHAs a 409 handed back, used until the next read catches up with them. */
  const [adopted, setAdopted] = useState<{ pairKey: string; seen: string; base_sha: string; head_sha: string }>();

  const seen = data ? `${data.base_sha}:${data.head_sha}` : "";
  const override = adopted && adopted.pairKey === pairKey && adopted.seen === seen ? adopted : undefined;
  const pair: ComparePair | undefined = useMemo(() => data && {
    base: data.base, head: data.head,
    base_sha: override?.base_sha ?? data.base_sha, head_sha: override?.head_sha ?? data.head_sha,
  }, [data, override]);
  const snapshot = JSON.stringify([pairKey, pair?.base_sha, pair?.head_sha]);
  const currentUndo = undoStack.at(-1)?.snapshot === snapshot ? undoStack.at(-1) : undefined;
  const blocked = !canReview || busy || !pair || (source ? source.blocked : own.isError || own.isPlaceholderData);

  // Actions and their feedback belong to one ref pair; a late answer for another pair is dropped.
  const activePair = useRef<string | null>(pairKey);
  /** What a remembered orphan policy just wrote, for the announcement. */
  const orphanWrite = useRef<{ choice: OrphanChoice; updated: number } | undefined>(undefined);
  /** True while an orphan answer is being written. */
  const resolving = useRef(false);
  useLayoutEffect(() => {
    activePair.current = pairKey;
    return () => { activePair.current = null; };
  }, [pairKey]);
  const [statePair, setStatePair] = useState(pairKey);
  if (statePair !== pairKey) {
    setStatePair(pairKey);
    setAnnouncement("");
    setHeadMoved(false);
    setError(undefined);
    setUndoUnavailable(false);
    setUndoStack([]);
    setConfirmation(undefined);
    setBulkFailure(undefined);
    setPullRequest(undefined);
    setPullRequestError(undefined);
    setAdopted(undefined);
    setOrphanPrompt(undefined);
    setRememberedOrphanPolicy(undefined);
    setLeftOutNeedsParent(0);
  }

  const announce = useCallback((message: string) => {
    setAnnouncement(message);
    onAnnounce?.(message);
  }, [onAnnounce]);

  const refresh = useCallback(
    // The move counts page through every parent change, and only a decision on a parent
    // change alters them. `keepMoves` spares that read after any other single decision.
    (options?: { keepMoves?: boolean }) => queryClient.invalidateQueries({
      queryKey: diffKey,
      ...(options?.keepMoves ? { predicate: (query) => query.queryKey[diffKey.length] !== "moves" } : {}),
    }),
    [queryClient, diffKey],
  );

  /** Take the commits a 409 reported and return the pair to write against. */
  function adopt(error: unknown, current: ComparePair, ownMove = false): ComparePair {
    const detail = (error as ApiError).detail as { base_sha: string; head_sha: string };
    const next = { ...current, base_sha: detail.base_sha, head_sha: detail.head_sha };
    setAdopted({ pairKey, seen, base_sha: next.base_sha, head_sha: next.head_sha });
    if (!ownMove) setHeadMoved(true);
    return next;
  }

  async function settle(options?: { keepMoves?: boolean }) {
    if (onWrote) await onWrote();
    else await refresh(options);
  }

  /** Run one reviewer action: one at a time, scoped to the pair it started on. */
  async function run<T>(action: (current: ComparePair, alive: () => boolean) => Promise<T>, fallback: string): Promise<T | undefined> {
    if (!pair || blocked) return undefined;
    const started = pairKey;
    const alive = () => activePair.current === started;
    setBusy(true);
    setError(undefined);
    setUndoUnavailable(false);
    setBulkFailure(undefined);
    try {
      const result = await action(pair, alive);
      return alive() ? result : undefined;
    } catch (failure) {
      if (alive()) {
        if (isHeadMovedError(failure)) adopt(failure, pair);
        else {
          setError(reviewErrorMessage(failure, fallback));
          setSuperseded(supersededBy(failure));
        }
      }
      return undefined;
    } finally {
      setBusy(false);
    }
  }

  /** Preview at the current commits; a moved ref is adopted and previewed once more. */
  async function previewAt(current: ComparePair, request: Parameters<CompareBackend["previewDecisions"]>[1]) {
    try {
      return { pair: current, preview: await backend.previewDecisions(current, request), moved: false };
    } catch (failure) {
      if (!isHeadMovedError(failure)) throw failure;
      const next = adopt(failure, current);
      return { pair: next, preview: await backend.previewDecisions(next, request), moved: true };
    }
  }

  function saved(result: DecisionResult): ReviewOutcome {
    return { status: "saved", updated: result.updated, closureApplied: result.closure_applied ?? 0 };
  }

  const policyOptions = (choice: OrphanChoice | undefined): DecisionWriteOptions => choice
    ? {
      orphan_policy: choice.policy,
      ...(choice.policy === "reparent" && choice.parent ? { orphan_parent: choice.parent } : {}),
      ...(choice.policy === "reject_descendants" && choice.overwrite ? { overwrite: true } : {}),
    }
    : {};

  /** A `reparent` commits to the draft: carry its new head into every later call, with no "draft changed" banner. */
  function adoptOwnHead(result: DecisionResult, target: ComparePair) {
    if (!result.head_sha || result.head_sha === target.head_sha) return;
    setAdopted({ pairKey, seen, base_sha: target.base_sha, head_sha: result.head_sha });
    setUndoStack([]);
  }

  /** Best effort: the names of the parents an accepted class lost to a rejection. */
  async function rejectedParentsOf(target: ComparePair, orphans: Orphan[]) {
    if (orphans.length !== 1) return [];
    try {
      const page = await backend.compare({ base: target.base, head: target.head, entity: [orphans[0].iri], limit: MAX_COMPARE_PAGE_SIZE });
      const links = page.items.filter((entry) => entry.change_type === "parent_added" && entry.after?.kind === "iri");
      const rejected = links.filter((entry) => entry.decision?.decision === "rejected");
      return (rejected.length ? rejected : links).map((entry) => getLocalName(entry.after!.value));
    } catch {
      return [];
    }
  }

  /** Hold a write and ask what happens to the classes it would leave without a parent. */
  async function askOrphans(
    target: ComparePair, orphans: Orphan[], held: HeldWrite,
    prompt: Pick<OrphanPrompt, "kind" | "decision" | "confirmation" | "item" | "again" | "problem" | "cascade" | "intent">,
  ): Promise<ReviewOutcome> {
    prompt = { ...prompt, cascade: prompt.cascade ?? prompt.confirmation?.preview.cascade };
    const guard: OrphanGuard = prompt.decision === "accepted" ? "accept" : "reject";
    const rejectedParents = guard === "accept" ? await rejectedParentsOf(target, orphans) : undefined;
    setConfirmation(undefined);
    setOrphanPrompt({ ...prompt, guard, orphans, rejectedParents, held });
    return { status: "confirm" };
  }

  /** A refused orphan write the dialog can recover from: say why and keep it open. */
  function orphanProblem(failure: unknown): OrphanPrompt["problem"] | undefined {
    const parent = invalidOrphanParent(failure);
    if (parent) return { kind: "parent", message: parent };
    if (failure instanceof ApiError && failure.status === 503) {
      return { kind: "retry", message: "The draft could not take the new parent link. Nothing was saved. Try again." };
    }
    // A reparent that lost a race answers with a plain 409 and stores nothing.
    if (failure instanceof ApiError && failure.status === 409 && typeof failure.detail === "string") {
      return { kind: "retry", message: "The draft changed while the classes moved. Nothing was saved. Try again." };
    }
    return undefined;
  }

  async function writeSingle(
    current: ComparePair, item: CompareItem, mark: DecisionMark, previous: DecisionMark,
    confirmed?: ReviewConfirmation, onSaved?: () => void, orphan?: OrphanChoice, prompt?: OrphanPrompt,
  ): Promise<ReviewOutcome> {
    let target = current;
    const request = { decision: mark.decision, change_ids: [mark.change_id] };
    const mayExpand = mayHaveClosure(item, mark.decision);
    const guard: OrphanGuard = mark.decision === "accepted" ? "accept" : "reject";
    const describe = (preview: DecisionPreview): ReviewConfirmation => ({
      kind: "single", decision: mark.decision, preview, item, mark,
      overwrite: false, undoable: false, onSaved: confirmed?.onSaved ?? onSaved,
    });
    const hold = (orphans: Orphan[], preview: DecisionPreview | undefined, extra?: Pick<OrphanPrompt, "again" | "problem" | "cascade">) =>
      askOrphans(target, orphans, { mark, previous, onSaved: confirmed?.onSaved ?? onSaved }, {
        kind: "single", decision: mark.decision, item, confirmation: preview && describe(preview),
        ...(prompt?.intent ? { intent: prompt.intent } : {}), ...extra,
      });
    const ask = async (preview: DecisionPreview, again?: ReviewConfirmation["again"]): Promise<ReviewOutcome> => {
      const moveClosureIds = isParentChange(item) ? await loadMoveClosureIds(backend, target, item, preview.closure) : undefined;
      if (activePair.current !== pairKey) return { status: "blocked" };
      setConfirmation({ ...describe(preview), again, moveClosureIds });
      return { status: "confirm" };
    };
    if (!confirmed && !orphan && mayExpand) {
      const previewed = await previewAt(target, request);
      target = previewed.pair;
      const orphans = previewed.preview.orphans ?? [];
      if (orphans.length) {
        // Ask before the write, unless the reviewer already chose for this session.
        if (!rememberedApplies(rememberedOrphanPolicy, orphans, guard, previewed.preview.cascade)) return hold(orphans, previewed.preview);
        orphan = { policy: rememberedOrphanPolicy };
        confirmed = describe(previewed.preview);
      } else if (hasClosure(previewed.preview)) return ask(previewed.preview);
    }
    const closure = confirmed !== undefined;
    const options: DecisionWriteOptions | undefined = confirmed?.preview.reverses_rejections.length || orphan
      ? { ...(confirmed?.preview.reverses_rejections.length ? { reverse_rejections: true } : {}), ...policyOptions(orphan) }
      : undefined;
    let result: DecisionResult;
    try {
      result = await backend.setDecisions(target, [mark], options);
    } catch (failure) {
      const stranded = orphansNeedingDecision(failure);
      if (stranded) {
        // The fallback for a write no preview caught, and for a policy the API refused: nothing was stored.
        let preview: DecisionPreview | undefined;
        try { preview = await backend.previewDecisions(target, request); } catch { /* the dialog shows no count */ }
        if (rememberedApplies(rememberedOrphanPolicy, stranded, guard, preview?.cascade ?? cascadeOfError(failure)) && !orphan) {
          return writeSingle(target, item, mark, previous, preview && describe(preview), onSaved, { policy: rememberedOrphanPolicy });
        }
        return hold(stranded, preview, { cascade: cascadeOfError(failure), ...(orphan ? { again: "policy_refused" as const } : {}) });
      }
      const overturned = orphan?.policy === "reject_descendants" && !orphan.overwrite ? cascadeRefused(failure) : undefined;
      if (overturned) {
        // An acceptance landed after the preview: nothing was stored. Show the count and ask again.
        const preview = await backend.previewDecisions(target, request);
        if (preview.orphans?.length) return hold(preview.orphans, preview, { again: "overturns", cascade: preview.cascade ?? overturned });
      }
      if (orphan && prompt) {
        const problem = orphanProblem(failure);
        if (problem) {
          setOrphanPrompt((open) => open && { ...open, problem });
          if (problem.kind === "retry") await settle();
          return { status: "confirm" };
        }
        if (isHeadMovedError(failure)) {
          // Never a second write on a moved draft: count again and ask again.
          target = adopt(failure, target);
          const preview = await backend.previewDecisions(target, request);
          if (preview.orphans?.length) return hold(preview.orphans, preview, { again: "refs_moved" });
          setOrphanPrompt(undefined);
          return hasClosure(preview) ? ask(preview, "refs_moved") : writeSingle(target, item, mark, previous, undefined, onSaved);
        }
      }
      const reconfirm = closure && (isHeadMovedError(failure) || errorCode(failure) === "closure_rejected");
      if (reconfirm) {
        // A closure write never retries: preview against what is there now and ask again.
        const moved = isHeadMovedError(failure);
        const previewed = await previewAt(moved ? adopt(failure, target) : target, request);
        target = previewed.pair;
        return ask(previewed.preview, moved ? "refs_moved" : "closure_changed");
      }
      if (!isHeadMovedError(failure)) throw failure;
      target = adopt(failure, target);
      try {
        // A declaration or move can pick up linked changes even if its own ID stays the same.
        if (mayExpand) {
          const preview = await backend.previewDecisions(target, request);
          if (hasClosure(preview)) return ask(preview, "refs_moved");
        }
        result = await backend.setDecisions(target, [mark], options);
      } catch (second) {
        if (isHeadMovedError(second)) {
          adopt(second, target);
          setError("The draft changed again before your decision saved. Decide once more.");
          return { status: "error" };
        }
        if (second instanceof ApiError && (second.status === 404 || second.status === 422)) {
          setError("A newer proposal replaced this change. Review the new proposal.");
          await settle();
          return { status: "replaced" };
        }
        throw second;
      }
    }
    setConfirmation(undefined);
    setOrphanPrompt(undefined);
    adoptOwnHead(result, target);
    if (orphan) orphanWrite.current = { choice: orphan, updated: result.updated };
    const label = `${VERBS[mark.decision].toLowerCase()} ${changeSummary(item)}`;
    const canUndo = !needsRenewal(item.decision) && !result.closure_applied && !orphan;
    setUndoStack((entries) => canUndo
      ? [...entries.slice(-49), { label, marks: [previous], expected: [mark], snapshot: JSON.stringify([pairKey, target.base_sha, target.head_sha]) }]
      : []);
    await settle({ keepMoves: !isParentChange(item) && !result.closure_applied });
    return saved(result);
  }

  async function decide(item: CompareItem, decision: CompareDecision | null): Promise<ReviewOutcome> {
    const previous = recoverMark(item);
    const mark: DecisionMark = { ...previous, decision: decision ?? "pending", edited_value: decision === "accepted" ? previous.edited_value : null };
    orphanWrite.current = undefined;
    const outcome = await run((current) => writeSingle(current, item, mark, previous), "Could not save the decision.");
    if (outcome?.status === "saved") {
      const verb = decision === "accepted" ? "Accepted" : decision === "rejected" ? "Rejected" : "Cleared decision on";
      // A remembered orphan policy answered without a dialog; say what it did.
      const auto = orphanWrite.current as { choice: OrphanChoice; updated: number } | undefined;
      announce(auto
        ? `${verb}: ${changeSummary(item)}. Your saved choice for classes without a parent applied; ${countLabel(auto.updated, "change")} decided.`
        : `${verb}: ${changeSummary(item)}.`);
    }
    return outcome ?? { status: "blocked" };
  }

  /**
   * Give a "Needs parent" class a parent. The API moves a class as part of accepting
   * it, so this previews that acceptance and opens the same dialog the accept would.
   */
  async function chooseParent(item: CompareItem): Promise<ReviewOutcome> {
    const previous = recoverMark(item);
    const mark: DecisionMark = { ...previous, decision: "accepted" };
    const outcome = await run(async (current): Promise<ReviewOutcome> => {
      const request = { decision: "accepted" as const, change_ids: [item.change_id] };
      const previewed = await previewAt(current, request);
      const orphans = previewed.preview.orphans ?? [];
      if (!orphans.length) {
        await settle();
        announce(`${item.entity.label || "This class"} already has a parent.`);
        return { status: "blocked" };
      }
      return askOrphans(previewed.pair, orphans, { mark, previous }, {
        kind: "single", decision: "accepted", item, intent: "choose_parent",
        confirmation: { kind: "single", decision: "accepted", preview: previewed.preview, item, mark, overwrite: false, undoable: false },
      });
    }, "Could not load the parent choices.");
    return outcome ?? { status: "blocked" };
  }

  /** Accept a literal change with the reviewer's own wording; `null` restores the proposed value. */
  async function saveEdit(item: CompareItem, value: string | null, onSaved?: () => void): Promise<ReviewOutcome> {
    const previous = recoverMark(item);
    const mark: DecisionMark = { ...previous, decision: "accepted", edited_value: value };
    const outcome = await run((current) => writeSingle(current, item, mark, previous, undefined, onSaved), "Could not save the edit.");
    if (outcome?.status === "saved") {
      announce(value === null ? `Restored the AI value: ${changeSummary(item)}.` : `Saved your edit: ${changeSummary(item)}. Accepted your replacement.`);
    }
    return outcome ?? { status: "blocked" };
  }

  function bulkRequest(decision: CompareDecision, options: BulkOptions) {
    const scoped = { ...filters, ...options.filters };
    const clearing = decision === "pending";
    const overwrite = clearing || options.overwrite === true;
    const decided = (scoped.decision ?? []).filter((value) => value === "accepted" || value === "rejected");
    // Clearing replaces decisions by definition, so it always names the decided states it covers.
    const scope: CompareFilters = clearing ? { ...scoped, decision: decided.length ? decided : ["accepted", "rejected"] } : scoped;
    return { filters: scope, overwrite };
  }

  async function writeBulk(
    current: ComparePair, alive: () => boolean, decision: CompareDecision, options: BulkOptions,
    confirmed?: ReviewConfirmation, orphan: OrphanChoice | undefined = confirmed?.orphan, prompt?: OrphanPrompt,
  ): Promise<ReviewOutcome> {
    const { filters: scope, overwrite } = bulkRequest(decision, options);
    const request = { decision, filters: scope, overwrite };
    const guard: OrphanGuard = decision === "accepted" ? "accept" : "reject";
    const describe = (preview: DecisionPreview, again?: ReviewConfirmation["again"]): ReviewConfirmation => ({
      kind: "bulk", decision, preview, filters: scope, overwrite, again, undoable: options.undoable === true,
      scope: describeFilters({ ...filters, ...scope, entity: [...(scope.entity ?? [])] } as NormalizedCompareFilters),
    });
    let target = current;
    let preview = confirmed?.preview;
    if (!preview) {
      const previewed = await previewAt(target, request);
      target = previewed.pair;
      preview = previewed.preview;
      if (!alive()) return { status: "blocked" };
      // The orphan dialog was the confirmation; only a moved draft asks again.
      const quiet = orphan
        ? !previewed.moved
        : options.preconfirmed && !previewed.moved && !hasClosure(preview) && (!overwrite || decision === "pending");
      if (!quiet) {
        // The confirmation counts decisions, as the tree row that offered it does.
        let moveDelta = 0;
        try {
          const covered = scope.decision?.length ? scope : { ...scope, decision: ["undecided" as const, "pending" as const] };
          moveDelta = (await loadMoveAdjustment(backend, target, covered)).total;
        } catch { /* the confirmation falls back to the item count */ }
        if (!alive()) return { status: "blocked" };
        const pending = { ...describe(preview, previewed.moved ? "refs_moved" : undefined), moveDelta };
        const orphans = preview.orphans ?? [];
        // One question for the whole batch, before anything is written.
        if (orphans.length && (orphan || !rememberedApplies(rememberedOrphanPolicy, orphans, guard, preview.cascade))) {
          return askOrphans(target, orphans, { options }, { kind: "bulk", decision, confirmation: pending, ...(orphan ? { again: "refs_moved" as const } : {}) });
        }
        setOrphanPrompt(undefined);
        setConfirmation(orphans.length ? { ...pending, orphan: { policy: rememberedOrphanPolicy! } } : pending);
        return { status: "confirm" };
      }
      const orphans = preview.orphans ?? [];
      if (orphans.length && !orphan) {
        if (!rememberedApplies(rememberedOrphanPolicy, orphans, guard, preview.cascade)) {
          return askOrphans(target, orphans, { options }, { kind: "bulk", decision, confirmation: describe(preview) });
        }
        orphan = { policy: rememberedOrphanPolicy };
      }
    }

    let marks: DecisionMark[] = [];
    if (options.undoable && data && data.total <= MAX_DECISION_BATCH && !hasClosure(preview)) {
      try {
        const before = await backend.compare({ ...scope, base: target.base, head: target.head, limit: Math.max(1, data.total) });
        if (before.base_sha === target.base_sha && before.head_sha === target.head_sha && !before.next_cursor) {
          marks = before.items.filter((item) => overwrite || untouched(item)).map(recoverMark);
        }
      } catch (failure) {
        if (!isOversizedPage(failure)) throw failure;
      }
      if (!alive()) return { status: "blocked" };
    }

    let result: DecisionResult;
    try {
      result = await backend.setDecisionsByFilter(target, decision, scope, {
        ...(overwrite ? { overwrite: true, expected_count: preview.will_overwrite } : {}),
        ...(preview.reverses_rejections.length ? { reverse_rejections: true } : {}),
        // On a batch, `overwrite` means "replace decided marks in the filter" and needs its count. A cascade's
        // overturn cannot ride on it, so the batch's own setting stands and the dialog withholds that option.
        ...(({ overwrite: _cascade, ...rest }) => rest)(policyOptions(orphan)),
      });
    } catch (failure) {
      const moved = isHeadMovedError(failure);
      const code = errorCode(failure);
      const stranded = orphansNeedingDecision(failure);
      if (stranded) {
        // Nothing was stored. Count again and ask, even if a remembered policy was refused.
        let again: DecisionPreview | undefined;
        try { again = await backend.previewDecisions(target, request); } catch { /* the dialog shows no count */ }
        return askOrphans(target, stranded, { options }, {
          kind: "bulk", decision, confirmation: again && { ...describe(again), moveDelta: confirmed?.moveDelta }, cascade: cascadeOfError(failure),
          ...(orphan ? { again: "policy_refused" as const } : {}),
        });
      }
      const overturned = orphan?.policy === "reject_descendants" && !orphan.overwrite ? cascadeRefused(failure) : undefined;
      if (overturned) {
        // An acceptance landed after the preview: nothing was stored. Show the count and ask again.
        const again = await backend.previewDecisions(target, request);
        if (again.orphans?.length) {
          return askOrphans(target, again.orphans, { options }, {
            kind: "bulk", decision, confirmation: { ...describe(again), moveDelta: confirmed?.moveDelta }, cascade: again.cascade ?? overturned, again: "overturns",
          });
        }
      }
      const problem = orphan && prompt ? orphanProblem(failure) : undefined;
      if (problem) {
        setOrphanPrompt((open) => open && { ...open, problem });
        if (problem.kind === "retry") await settle();
        return { status: "confirm" };
      }
      if (moved || code === "count_mismatch" || code === "closure_rejected") {
        // Never a second bulk write: count again and let the reviewer decide.
        const previewed = await previewAt(moved ? adopt(failure, target) : target, request);
        const again = moved ? "refs_moved" : code === "count_mismatch" ? "count_changed" : "closure_changed";
        if (previewed.preview.orphans?.length) {
          return askOrphans(previewed.pair, previewed.preview.orphans, { options }, {
            kind: "bulk", decision, confirmation: describe(previewed.preview, again), ...(moved ? { again: "refs_moved" as const } : {}),
          });
        }
        setOrphanPrompt(undefined);
        setConfirmation(describe(previewed.preview, again));
        return { status: "confirm" };
      }
      setOrphanPrompt(undefined);
      // Report how far the write got, so the reviewer knows what a retry still covers.
      let remaining = preview.will_change;
      try {
        remaining = (await backend.previewDecisions(target, request)).will_change;
      } catch { /* the count stays at the confirmed total */ }
      setConfirmation(undefined);
      setBulkFailure({
        decision, options, remaining, decided: Math.max(0, preview.will_change - remaining),
        message: reviewErrorMessage(failure, "Could not apply the bulk decision."),
      });
      await settle();
      return { status: "error" };
    }
    setConfirmation(undefined);
    setOrphanPrompt(undefined);
    adoptOwnHead(result, target);
    await settle();
    if (!alive()) return { status: "blocked" };
    const total = result.updated;
    if (total) {
      // Say decisions, the number the confirmation showed.
      const said = Math.max(1, total + (confirmed?.moveDelta ?? 0));
      const label = `${VERBS[decision].toLowerCase()} ${countLabel(said, "change")}${describe(preview).scope ? ` (${describe(preview).scope})` : ""}`;
      const canUndo = options.undoable === true && marks.length === total && !orphan;
      const expected: DecisionMark[] = marks.map(({ change_id }) => ({ change_id, decision }));
      if (options.undoable) setUndoUnavailable(!canUndo);
      setUndoStack((entries) => canUndo
        ? [...entries.slice(-49), { label, marks, expected, snapshot: JSON.stringify([pairKey, target.base_sha, target.head_sha]) }]
        : []);
      const closure = result.closure_applied ? `, including ${countLabel(result.closure_applied, "linked change")}` : "";
      if (!prompt) announce(`${VERBS[decision]} ${countLabel(said, "change")}${closure}.`);
    } else {
      announce(decision === "pending" ? "No decisions to clear in this filter." : "No undecided changes in this filter.");
    }
    return saved(result);
  }

  /** Decide every change the filters match. `null` clears decisions. Always previews before writing. */
  async function bulk(decision: CompareDecision | null, options: BulkOptions = {}): Promise<ReviewOutcome> {
    const outcome = await run((current, alive) => writeBulk(current, alive, decision ?? "pending", options), "Could not apply the bulk decision.");
    return outcome ?? { status: "blocked" };
  }

  /** Carry out the write the open confirmation describes. */
  async function confirm(): Promise<ReviewOutcome> {
    const pending = confirmation;
    if (!pending) return { status: "blocked" };
    const outcome = await run((current, alive) => {
      if (pending.kind === "bulk") {
        return writeBulk(current, alive, pending.decision, { filters: pending.filters, overwrite: pending.overwrite, undoable: pending.undoable }, pending);
      }
      const item = pending.item!;
      return writeSingle(current, item, pending.mark!, recoverMark(item), pending);
    }, "Could not save the decision.");
    if (outcome?.status === "saved" && pending.kind === "single") {
      const linked = outcome.closureApplied ? ` with ${countLabel(outcome.closureApplied, "linked change")}` : "";
      announce(`${VERBS[pending.decision].replace(" decisions on", " decision on")}: ${changeSummary(pending.item!)}${linked}.`);
      pending.onSaved?.();
    }
    return outcome ?? { status: "blocked" };
  }

  const cancel = useCallback(() => setConfirmation(undefined), []);

  /** Send the held write with the reviewer's answer for the classes it strands. */
  async function resolveOrphans(choice: OrphanChoice): Promise<ReviewOutcome> {
    const pending = orphanPrompt;
    // One answer per question: a second submit while the first is in flight writes nothing.
    if (!pending || resolving.current) return { status: "blocked" };
    resolving.current = true;
    setOrphanPrompt({ ...pending, problem: undefined });
    const { held } = pending;
    const outcome = await run((current, alive) => pending.kind === "bulk"
      ? writeBulk(current, alive, pending.decision, { ...held.options, preconfirmed: true }, pending.confirmation, choice, pending)
      : writeSingle(current, pending.item!, held.mark!, held.previous!, pending.confirmation, held.onSaved, choice, pending),
    "Could not save the decision.").finally(() => { resolving.current = false; });
    if (outcome?.status === "saved") {
      if (choice.remember && pending.guard === "reject") setRememberedOrphanPolicy(choice.policy);
      announce(orphanAnnouncement(choice, pending.guard, pending.orphans, pending.decision, outcome.updated));
      if (pending.kind === "single") held.onSaved?.();
    }
    // An error the dialog cannot fix shows in the bar; close the dialog so it is seen.
    if (!outcome) setOrphanPrompt(undefined);
    return outcome ?? { status: "error" };
  }

  const cancelOrphans = useCallback(() => setOrphanPrompt(undefined), []);
  const forgetOrphanPolicy = useCallback(() => setRememberedOrphanPolicy(undefined), []);

  /** The first class flagged "Needs parent", found by walking the tree's counts. */
  async function firstNeedsParent(): Promise<string | undefined> {
    if (!base || !head) return undefined;
    try {
      let parent: string | undefined;
      for (let depth = 0; depth < 64; depth += 1) {
        const level = await backend.tree({ base, head, kind: "class", ...(parent ? { parent } : {}) });
        const found = level.nodes.find((node) => (node.counts.needs_parent ?? 0) > 0 && node.status !== "moved_from");
        if (!found) return undefined;
        if (found.counts.self_needs_parent) return found.iri;
        parent = found.iri;
      }
    } catch { /* the caller says nothing was found */ }
    return undefined;
  }

  /** Retry a failed bulk action. The retry counts again and asks before writing. */
  async function retryBulk(): Promise<ReviewOutcome> {
    const failure = bulkFailure;
    if (!failure) return { status: "blocked" };
    return bulk(failure.decision === "pending" ? null : failure.decision, { ...failure.options, preconfirmed: false });
  }

  async function undo() {
    const entry = currentUndo;
    if (!entry || !pair) return;
    const result = await run(async (current, alive) => {
      const expectedById = new Map(entry.expected.map((mark) => [mark.change_id, mark]));
      const ids = [...expectedById.keys()].sort();
      const limit = ids.length === 1 ? 1 : MAX_COMPARE_PAGE_SIZE;
      const first = BigInt(`0x${ids[0]}`);
      let cursor = first > 0n ? (first - 1n).toString(16).padStart(32, "0") : undefined;
      while (expectedById.size) {
        const stored = await backend.listDecisions({ ...current, cursor, limit });
        if (!alive()) return undefined;
        if (stored.base_sha !== current.base_sha || stored.head_sha !== current.head_sha) return "moved";
        for (const mark of stored.items) {
          const expected = expectedById.get(mark.change_id);
          if (!expected) continue;
          if (needsRenewal(mark) || mark.orphaned || mark.decision !== expected.decision
            || (mark.edited_value?.value ?? null) !== (expected.edited_value ?? null)
            || mark.comment !== (expected.comment ?? null)) return "changed";
          expectedById.delete(mark.change_id);
        }
        if (expectedById.size && (!stored.next_cursor || stored.next_cursor >= ids[ids.length - 1])) return "changed";
        cursor = stored.next_cursor ?? undefined;
      }
      await backend.setDecisions(current, entry.marks);
      await settle();
      return "restored";
    }, "Could not undo.");
    if (result === "moved") setHeadMoved(true);
    if (result === "changed") {
      setUndoStack([]);
      setError("Decisions changed since this action. Review the latest marks before making another decision.");
      await settle();
    }
    if (result === "restored") {
      setUndoStack((entries) => entries.slice(0, -1));
      announce(`Undid: ${entry.label}.`);
    }
  }

  /** Ask the AI to replace one proposal. The new proposal arrives undecided and supersedes the old decision. */
  async function revise(changeId: string): Promise<ReviseResult | undefined> {
    return run(async (current) => {
      const result = await backend.revise(current, changeId);
      // The reviewer's own revise moved the head, so no "draft changed" banner.
      setAdopted({ pairKey, seen, base_sha: current.base_sha, head_sha: result.head_sha });
      setUndoStack([]);
      await settle();
      const earlier = result.supersedes?.decision;
      announce(earlier === "accepted" || earlier === "rejected"
        ? "AI revised the proposal. Your earlier decision no longer counts; decide the new proposal."
        : "AI revised the proposal. Decide the new proposal.");
      return result;
    }, "The AI could not revise this change.");
  }

  /** Fixture-only: revise several selected proposals with one instruction (List view). */
  async function reviseSelected(changeIds: string[], instruction: string): Promise<RevisionResult | { error: string } | undefined> {
    if (!pair || blocked || !backend.requestRevision) return undefined;
    const started = pairKey;
    setBusy(true);
    try {
      const result = await backend.requestRevision(pair, changeIds, instruction);
      if (activePair.current !== started) return undefined;
      setUndoStack([]);
      return result;
    } catch (failure) {
      if (activePair.current !== started) return undefined;
      if (isHeadMovedError(failure)) { adopt(failure, pair); return undefined; }
      return { error: reviewErrorMessage(failure, "The AI could not revise these changes.") };
    } finally {
      setBusy(false);
    }
  }

  /** The next or previous change in tree order; undecided changes unless the filters name a decision. */
  const next = useCallback(async (direction: "next" | "prev", after?: string): Promise<CompareNextResponse | undefined> => {
    if (!base || !head) return undefined;
    try {
      return await backend.next({ ...filters, base, head, kind, after, direction });
    } catch (failure) {
      setError(getApiErrorMessage(failure, "Could not find the next change."));
      return undefined;
    }
  }, [backend, base, head, filters, kind, setError]);

  async function createPullRequest(title?: string) {
    setPullRequestError(undefined);
    if (!pair || blocked) return undefined;
    const started = pairKey;
    setBusy(true);
    try {
      const result = await backend.createPullRequest(pair, title);
      if (activePair.current !== started) return undefined;
      setPullRequest(result);
      setLeftOutNeedsParent(result.left_out?.needs_parent ?? 0);
      announce(`${result.already_existed ? "Updated" : "Opened"} pull request #${result.pull_request_number}.`);
      await refresh();
      return result;
    } catch (failure) {
      if (activePair.current !== started) return undefined;
      if (isHeadMovedError(failure)) adopt(failure, pair);
      else {
        // Apply refuses when every accepted change sits on a class without a parent.
        const leftOut = failure instanceof ApiError && failure.status === 422 && failure.detail && typeof failure.detail === "object"
          ? (failure.detail as { left_out?: { needs_parent?: number } }).left_out?.needs_parent ?? 0 : 0;
        setLeftOutNeedsParent(leftOut);
        setPullRequestError(leftOut
          ? "No pull request yet: every accepted change sits on a class without a parent."
          : getApiErrorMessage(failure, "Could not create the pull request."));
      }
      return undefined;
    } finally {
      setBusy(false);
    }
  }

  const byDecision = data?.summary.by_decision;
  const totalChanges = data?.summary.total_changes;
  const unitDelta = source ? undefined : moves.data;
  const counts = useMemo(() => {
    if (!byDecision) return undefined;
    const { accepted = 0, rejected = 0, pending = 0, undecided = 0 } = byDecision;
    const delta = unitDelta ?? { total: 0, accepted: 0, rejected: 0, undecided: 0 };
    const yes = Math.max(0, accepted + delta.accepted);
    const no = Math.max(0, rejected + delta.rejected);
    // The API leaves stale and superseded marks out of `by_decision`. Those changes still
    // wait for a decision, so what is open comes from the total, not from the buckets.
    const whole = totalChanges === undefined ? undefined : totalChanges + delta.total;
    const open = Math.max(0, whole === undefined ? pending + undecided + delta.undecided : whole - yes - no);
    return { accepted: yes, rejected: no, undecided: open, decided: yes + no, total: yes + no + open };
  }, [byDecision, totalChanges, unitDelta]);
  const shownDelta = filtered ? shownMoves.data : unitDelta;
  const existing: ComparePullRequestRef | undefined = data?.summary.pull_request ?? undefined;

  // The actions close over this render's state. Views get fixed wrappers that call the latest
  // closures, so the session object changes only when something it shows changes, not on every
  // render, and the tree rows that read it do not re-render for nothing.
  const latestActions = useRef({ decide, saveEdit, bulk, confirm, retryBulk, undo, revise, reviseSelected, createPullRequest, resolveOrphans, chooseParent, firstNeedsParent });
  useLayoutEffect(() => {
    latestActions.current = { decide, saveEdit, bulk, confirm, retryBulk, undo, revise, reviseSelected, createPullRequest, resolveOrphans, chooseParent, firstNeedsParent };
  });
  const actions = useMemo(() => ({
    decide: (...args: Parameters<typeof decide>) => latestActions.current.decide(...args),
    saveEdit: (...args: Parameters<typeof saveEdit>) => latestActions.current.saveEdit(...args),
    bulk: (...args: Parameters<typeof bulk>) => latestActions.current.bulk(...args),
    confirm: () => latestActions.current.confirm(),
    retryBulk: () => latestActions.current.retryBulk(),
    undo: () => latestActions.current.undo(),
    revise: (...args: Parameters<typeof revise>) => latestActions.current.revise(...args),
    reviseSelected: (...args: Parameters<typeof reviseSelected>) => latestActions.current.reviseSelected(...args),
    createPullRequest: (...args: Parameters<typeof createPullRequest>) => latestActions.current.createPullRequest(...args),
    resolveOrphans: (...args: Parameters<typeof resolveOrphans>) => latestActions.current.resolveOrphans(...args),
    chooseParent: (...args: Parameters<typeof chooseParent>) => latestActions.current.chooseParent(...args),
    firstNeedsParent: () => latestActions.current.firstNeedsParent(),
  }), []);
  const acknowledgeMove = useCallback(() => setHeadMoved(false), []);
  const clearUndo = useCallback(() => setUndoStack([]), []);

  const summary = data?.summary;
  const matching = data ? Math.max(0, data.total + (shownDelta?.total ?? 0)) : undefined;
  const needsRenewalCount = trackRenewal ? summary?.needs_renewal ?? renewal.data?.total : undefined;
  const isLoading = !source && own.isLoading;
  const loadError = source ? undefined : own.error ?? undefined;
  const reload = own.refetch;
  const undoLabel = currentUndo?.label;
  const needsParentCount = trackRenewal ? needsParent.data : undefined;
  const existingPullRequest = useMemo((): ComparePullRequestRef | undefined => pullRequest
    ? { id: pullRequest.pull_request_id, number: pullRequest.pull_request_number, branch: pullRequest.branch, status: "open" }
    : existing, [pullRequest, existing]);

  return useMemo(() => ({
    pair,
    /** Whole-comparison numbers; `undefined` until the API answers. */
    summary,
    counts,
    /** Decisions matching the session filters; a move's parent changes count once. */
    matching,
    /** Changes whose decision needs renewal; `undefined` until counted. */
    needsRenewalCount,
    isLoading,
    loadError,
    reload,
    busy,
    blocked,
    announcement,
    announce,
    error,
    setError,
    superseded,
    headMoved,
    /** Dismiss the "draft changed" banner once the view shows the new commits. */
    acknowledgeMove,
    ...actions,
    confirmation,
    cancel,
    bulkFailure: bulkFailure as BulkFailure | undefined,
    undoLabel,
    undoUnavailable,
    clearUndo,
    next,
    pullRequest,
    /** The open review pull request for this pair; a new apply updates it instead of opening a second. */
    existingPullRequest,
    pullRequestError,
    setPullRequestError,
    /** The write waiting on the reviewer's answer for the classes it would leave without a parent. */
    orphanPrompt: orphanPrompt as OrphanPrompt | undefined,
    cancelOrphans,
    rememberedOrphanPolicy,
    forgetOrphanPolicy,
    /** Classes flagged "Needs parent"; `undefined` until counted. */
    needsParentCount,
    /** Classes the last pull request attempt left out for lacking a parent. */
    leftOutNeedsParent,
    refresh,
  }), [
    pair, summary, counts, matching, needsRenewalCount, isLoading, loadError, reload, busy, blocked, announcement, announce,
    error, setError, superseded, headMoved, acknowledgeMove, actions, confirmation, cancel, bulkFailure, undoLabel,
    undoUnavailable, clearUndo, next, pullRequest, existingPullRequest, pullRequestError, refresh,
    orphanPrompt, cancelOrphans, rememberedOrphanPolicy, forgetOrphanPolicy, needsParentCount, leftOutNeedsParent,
  ]);
}

export type ReviewSession = ReturnType<typeof useReviewSession>;
