"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useSession } from "next-auth/react";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { AlertTriangle, ArrowLeft, GitCompare, Keyboard, RefreshCw } from "lucide-react";
import { Header } from "@/components/layout/header";
import { Button } from "@/components/ui/button";
import { CompareChangeRow } from "@/components/compare/CompareChangeRow";
import {
  BulkActions,
  CompareDigest,
  CreatePullRequest,
  RefPickers,
  ReviewProgress,
  RevisePanel,
  UndoButton,
} from "@/components/compare/CompareControls";
import {
  COMPARE_PAGE_SIZE,
  MAX_DECISION_BATCH,
  MAX_COMPARE_PAGE_SIZE,
  normalizeCompareFilters,
  sanitizeRef,
  type CompareDecision,
  type CompareFilters,
  type CompareItem,
  type ComparePair,
  type ComparePullRequestResult,
  type DecisionMark,
} from "@/lib/api/compare";
import { ApiError, getApiErrorMessage } from "@/lib/api/client";
import { canRevise, changeControlLabel, changeSummary, countLabel, describeFilters, entityTypeLabel, shortIri } from "@/lib/compare/format";
import { compareKey, isHeadMovedError, useCompare, useCompareBackend, useComparePermission, useCompareRefs } from "@/lib/hooks/useCompare";
import { useProjectHomeHref } from "@/lib/hooks/useProjectHomeHref";

const FILTER_KEYS = ["change_type", "language", "origin", "entity_type", "decision"] as const;

interface UndoEntry { label: string; marks: DecisionMark[]; expected: DecisionMark[]; snapshot: string }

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

function groupByEntity(items: CompareItem[]) {
  const groups: Array<{ iri: string; items: CompareItem[] }> = [];
  for (const item of items) {
    const last = groups.at(-1);
    if (last?.iri === item.entity.iri) last.items.push(item);
    else groups.push({ iri: item.entity.iri, items: [item] });
  }
  return groups;
}

export default function ComparePage() {
  const { data: session, status: sessionStatus } = useSession();
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const projectHomeHref = useProjectHomeHref(id);
  const backend = useCompareBackend(id, session?.accessToken);
  const queryClient = useQueryClient();
  const revisionAvailable = backend.requestRevision !== undefined;
  const viewer = revisionAvailable ? "demo" : sessionStatus === "loading" ? null
    : session?.accessToken ? `account:${session.user?.id ?? session.user?.email ?? ""}` : "anonymous";
  const refsQuery = useCompareRefs(id, backend, viewer);
  const permission = useComparePermission(id, viewer, session?.accessToken);
  const canReview = revisionAvailable || (permission.isSuccess && permission.data);

  const urlBase = sanitizeRef(searchParams.get("base"));
  const urlHead = sanitizeRef(searchParams.get("head"));
  const base = urlBase ?? (searchParams.has("base") ? undefined : refsQuery.data?.default_base ?? undefined);
  const head = urlHead ?? (searchParams.has("head") ? undefined : refsQuery.data?.suggested_head ?? undefined);
  const filters = useMemo(() => normalizeCompareFilters(
    Object.fromEntries(FILTER_KEYS.map((key) => [key, searchParams.getAll(key)])) as CompareFilters,
  ), [searchParams]);
  const pairKey = JSON.stringify([id, viewer, base, head]);
  const [pageSize, setPageSize] = useState(COMPARE_PAGE_SIZE);
  const filterKey = JSON.stringify([pairKey, filters, pageSize]);

  const [cursors, setCursors] = useState<{ key: string; stack: Array<string | undefined> }>({ key: filterKey, stack: [undefined] });
  const stack = cursors.key === filterKey ? cursors.stack : [undefined];
  if (cursors.key !== filterKey) setCursors({ key: filterKey, stack: [undefined] });
  const cursor = stack.at(-1);
  const sameRefs = !!base && base === head;
  const query = base && head && !sameRefs ? { base, head, ...filters, cursor, limit: pageSize } : undefined;
  const compare = useCompare(id, backend, query, viewer);
  const data = compare.data && compare.data.base === base && compare.data.head === head ? compare.data : undefined;
  const pair: ComparePair | undefined = data && { base: data.base, head: data.head, base_sha: data.base_sha, head_sha: data.head_sha };

  const [busy, setBusy] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [headMoved, setHeadMoved] = useState(false);
  const [actionError, setActionError] = useState<string>();
  const [undoUnavailable, setUndoUnavailable] = useState(false);
  const [undoStack, setUndoStack] = useState<UndoEntry[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<string>();
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [reviseError, setReviseError] = useState<string>();
  const [prResult, setPrResult] = useState<ComparePullRequestResult>();
  const [prError, setPrError] = useState<string>();
  const [activeIndex, setActiveIndex] = useState(0);
  const [showKeys, setShowKeys] = useState(false);
  const cursorExpired = !!cursor && compare.error instanceof ApiError && compare.error.status === 409;
  const needsReload = headMoved || cursorExpired;
  const snapshot = JSON.stringify([id, viewer, base, head, pair?.base_sha, pair?.head_sha]);
  const currentUndo = undoStack.at(-1)?.snapshot === snapshot ? undoStack.at(-1) : undefined;
  const actionsBlocked = !canReview || busy || needsReload || compare.isFetching || compare.isError || compare.isPlaceholderData;
  const rowRefs = useRef<Array<HTMLLIElement | null>>([]);
  const listHeading = useRef<HTMLHeadingElement>(null);
  const listSection = useRef<HTMLElement>(null);

  const items = useMemo(() => data?.items ?? [], [data]);
  const groups = useMemo(() => groupByEntity(items), [items]);
  const names = useMemo(() => {
    const byLabel = new Map<string, CompareItem[]>();
    for (const item of items) {
      const label = changeControlLabel(item);
      const same = byLabel.get(label);
      if (same) same.push(item);
      else byLabel.set(label, [item]);
    }
    const labels = new Map<string, string>();
    for (const [label, entries] of byLabel) {
      if (entries.length === 1) {
        labels.set(entries[0].change_id, label);
        continue;
      }
      entries.forEach((item, index) => {
        const value = (item.decision?.edited_value ?? item.after ?? item.before)?.value;
        const detail = value ? `, ${Array.from(value).slice(0, 80).join("")}` : "";
        labels.set(item.change_id, `${label}. Change ${index + 1} of ${entries.length}${detail}`);
      });
    }
    return labels;
  }, [items]);
  const scope = describeFilters(filters);
  const hasFilters = FILTER_KEYS.some((key) => filters[key].length > 0);

  const pairContext = useMemo(() => ({ pairKey }), [pairKey]);
  const activePair = useRef<typeof pairContext | null>(pairContext);
  useLayoutEffect(() => {
    activePair.current = pairContext;
    return () => { activePair.current = null; };
  }, [pairContext]);

  // Review actions and their feedback belong to the current ref pair.
  const [statePair, setStatePair] = useState(pairKey);
  if (statePair !== pairKey) {
    setStatePair(pairKey);
    setAnnouncement("");
    setUndoUnavailable(false);
    setUndoStack([]);
    setSelected(new Set());
    setFresh(new Set());
    setPrResult(undefined);
    setHeadMoved(false);
    setEditing(undefined);
    setActionError(undefined);
    setPrError(undefined);
    setReviseError(undefined);
  }
  useEffect(() => { setActiveIndex(0); }, [filterKey, cursor]);

  // Quick successive filter clicks must build on each other, not on the URL the
  // router has not committed yet.
  const latestQuery = useRef(searchParams.toString());
  useEffect(() => { latestQuery.current = searchParams.toString(); }, [searchParams]);

  function updateUrl(update: (next: URLSearchParams) => void) {
    const next = new URLSearchParams(latestQuery.current);
    update(next);
    const queryString = next.toString();
    latestQuery.current = queryString;
    router.push(queryString ? `${pathname}?${queryString}` : pathname, { scroll: false });
  }

  function toggleFilter(key: keyof CompareFilters, value: string) {
    updateUrl((next) => {
      const values = next.getAll(key);
      next.delete(key);
      const toggled = values.includes(value) ? values.filter((entry) => entry !== value) : [...values, value];
      for (const entry of toggled) next.append(key, entry);
    });
  }

  function clearFilters() {
    updateUrl((next) => FILTER_KEYS.forEach((key) => next.delete(key)));
  }

  const handleError = useCallback((error: unknown, fallback: string) => {
    if (isHeadMovedError(error)) {
      setHeadMoved(true);
    } else {
      setActionError(getApiErrorMessage(error, fallback));
    }
  }, []);

  async function run<T>(action: () => Promise<T>, fallback: string) {
    if (!pair || actionsBlocked) return undefined;
    setBusy(true);
    setActionError(undefined);
    setUndoUnavailable(false);
    try {
      const result = await action();
      if (activePair.current === pairContext && filters.decision.length) {
        if (listSection.current?.contains(document.activeElement)) {
          listHeading.current?.focus();
        }
        await restartComparison();
      } else {
        await queryClient.invalidateQueries({ queryKey: [...compareKey(id, viewer), "diff"] });
      }
      return activePair.current === pairContext ? result : undefined;
    } catch (error) {
      if (activePair.current === pairContext) handleError(error, fallback);
      return undefined;
    } finally {
      setBusy(false);
    }
  }

  async function decide(item: CompareItem, decision: CompareDecision | null) {
    const previous = recoverMark(item);
    const mark = { ...previous, decision: decision ?? "pending", edited_value: decision === "accepted" ? previous.edited_value : null } as const;
    const result = await run(() => backend.setDecisions(pair!, [mark]), "Could not save the decision.");
    if (!result) return;
    const verb = decision === "accepted" ? "Accepted" : decision === "rejected" ? "Rejected" : "Cleared decision on";
    const label = `${verb.toLowerCase()} ${changeSummary(item)}`;
    setUndoStack((entries) => item.decision?.stale ? [] : [...entries.slice(-49), { label, marks: [previous], expected: [mark], snapshot }]);
    setAnnouncement(`${verb}: ${changeSummary(item)}.`);
  }

  async function saveEdit(item: CompareItem, value: string | null) {
    const previous = recoverMark(item);
    const mark = { ...previous, decision: "accepted", edited_value: value } as const;
    const result = await run(() => backend.setDecisions(pair!, [mark]), "Could not save the edit.");
    if (!result) return;
    setEditing(undefined);
    const label = value === null ? `restored AI value on ${changeSummary(item)}` : `edited ${changeSummary(item)}`;
    setUndoStack((entries) => item.decision?.stale ? [] : [...entries.slice(-49), { label, marks: [previous], expected: [mark], snapshot }]);
    setAnnouncement(value === null ? `Restored the AI value: ${changeSummary(item)}.` : `Saved your edit: ${changeSummary(item)}. Accepted your replacement.`);
    rowRefs.current[items.indexOf(item)]?.focus();
  }

  async function bulk(decision: CompareDecision | null) {
    const result = await run(async () => {
      let marks: DecisionMark[] = [];
      if (data!.total <= MAX_DECISION_BATCH) {
        try {
          const snapshot = await backend.compare({ ...filters, base: pair!.base, head: pair!.head, limit: data!.total });
          if (snapshot.base_sha === pair!.base_sha && snapshot.head_sha === pair!.head_sha && !snapshot.next_cursor
            && !snapshot.items.some((item) => item.decision?.stale)) {
            marks = snapshot.items.map(recoverMark);
          }
        } catch (error) {
          if (!isOversizedPage(error)) throw error;
        }
      }
      if (activePair.current !== pairContext) return undefined;
      const response = await backend.setDecisionsByFilter(pair!, decision ?? "pending", filters);
      return { ...response, marks };
    }, "Could not apply the bulk decision.");
    if (!result || !result.updated) return;
    const verb = decision === "accepted" ? "Accepted" : decision === "rejected" ? "Rejected" : "Cleared decisions on";
    const label = `${verb.toLowerCase()} ${countLabel(result.updated, "change")}${scope ? ` (${scope})` : ""}`;
    const expected: DecisionMark[] = result.marks.map(({ change_id }) => ({ change_id, decision: decision ?? "pending" }));
    const canUndo = result.marks.length === result.updated;
    setUndoUnavailable(!canUndo);
    setUndoStack((entries) => canUndo
      ? [...entries.slice(-49), { label, marks: result.marks, expected, snapshot }]
      : []);
    setAnnouncement(`${verb} ${countLabel(result.updated, "change")}.`);
  }

  async function undo() {
    const entry = currentUndo;
    if (!entry || !pair) return;
    const result = await run(async () => {
      const expectedById = new Map(entry.expected.map((mark) => [mark.change_id, mark]));
      const ids = [...expectedById.keys()].sort();
      const limit = ids.length === 1 ? 1 : MAX_COMPARE_PAGE_SIZE;
      const first = BigInt(`0x${ids[0]}`);
      let cursor = first > 0n ? (first - 1n).toString(16).padStart(32, "0") : undefined;
      while (expectedById.size) {
        const stored = await backend.listDecisions({ ...pair, cursor, limit });
        if (activePair.current !== pairContext) return;
        if (stored.base_sha !== pair.base_sha || stored.head_sha !== pair.head_sha) return "moved";
        for (const mark of stored.items) {
          const expected = expectedById.get(mark.change_id);
          if (!expected) continue;
          if (mark.stale || mark.orphaned || mark.decision !== expected.decision
            || (mark.edited_value?.value ?? null) !== (expected.edited_value ?? null)
            || mark.comment !== (expected.comment ?? null)) return "changed";
          expectedById.delete(mark.change_id);
        }
        if (expectedById.size && (!stored.next_cursor || stored.next_cursor >= ids[ids.length - 1])) return "changed";
        cursor = stored.next_cursor ?? undefined;
      }
      await backend.setDecisions(pair, entry.marks);
      return "restored";
    }, "Could not undo.");
    if (result === "moved") setHeadMoved(true);
    if (result === "changed") {
      setUndoStack([]);
      setActionError("Decisions changed since this action. Review the latest marks before making another decision.");
    }
    if (result === "restored") {
      setUndoStack((entries) => entries.slice(0, -1));
      setAnnouncement(`Undid: ${entry.label}.`);
    }
  }

  async function revise(instruction: string) {
    setReviseError(undefined);
    if (!pair || actionsBlocked || !backend.requestRevision) return false;
    setBusy(true);
    try {
      const result = await backend.requestRevision(pair, [...selected], instruction);
      if (activePair.current !== pairContext) return false;
      setFresh(new Set(result.items.map((item) => item.change_id)));
      setSelected(new Set());
      setUndoStack([]);
      await restartComparison();
      if (activePair.current !== pairContext) return false;
      setAnnouncement(`AI revised ${countLabel(result.items.length, "change")} in batch ${result.batch_id}. Review the new proposals.`);
      return true;
    } catch (error) {
      if (activePair.current !== pairContext) return false;
      if (isHeadMovedError(error)) handleError(error, "");
      else setReviseError(getApiErrorMessage(error, "The AI could not revise these changes."));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function createPullRequest(title: string) {
    setPrError(undefined);
    if (!pair || actionsBlocked) return;
    setBusy(true);
    try {
      const result = await backend.createPullRequest(pair, title);
      if (activePair.current !== pairContext) return;
      setPrResult(result);
      setAnnouncement(`Created pull request #${result.pull_request_number}.`);
    } catch (error) {
      if (activePair.current !== pairContext) return;
      if (isHeadMovedError(error)) handleError(error, "");
      else setPrError(getApiErrorMessage(error, "Could not create the pull request."));
    } finally {
      setBusy(false);
    }
  }

  async function restartComparison() {
    await queryClient.invalidateQueries({ queryKey: [...compareKey(id, viewer), "diff"], refetchType: "none" });
    setCursors((current) => current.key === filterKey ? { key: filterKey, stack: [undefined] } : current);
    if (!cursor) await compare.refetch();
  }

  async function reloadAfterMove() {
    if (busy) return;
    setBusy(true);
    setUndoStack([]);
    setSelected(new Set());
    setEditing(undefined);
    setPrError(undefined);
    setActionError(undefined);
    try {
      await restartComparison();
    } finally {
      setHeadMoved(false);
      setBusy(false);
    }
  }

  function toggleSelect(item: CompareItem) {
    if (!revisionAvailable || !canRevise(item)) return;
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(item.change_id)) next.delete(item.change_id);
      else next.add(item.change_id);
      return next;
    });
  }

  function focusRow(index: number) {
    const bounded = Math.max(0, Math.min(items.length - 1, index));
    setActiveIndex(bounded);
    rowRefs.current[bounded]?.focus();
  }

  function onRowKeyDown(event: KeyboardEvent<HTMLLIElement>, item: CompareItem, index: number) {
    if (event.target !== event.currentTarget || event.metaKey || event.ctrlKey || event.altKey) return;
    const key = event.key;
    const handled = (() => {
      if (key === "ArrowDown" || key === "j") { focusRow(index + 1); return true; }
      if (key === "ArrowUp" || key === "k") { focusRow(index - 1); return true; }
      if (key === "Home") { focusRow(0); return true; }
      if (key === "End") { focusRow(items.length - 1); return true; }
      if (key === "a") { void decide(item, item.decision?.decision === "accepted" && !item.decision.stale ? null : "accepted"); return true; }
      if (key === "r") { void decide(item, item.decision?.decision === "rejected" && !item.decision.stale ? null : "rejected"); return true; }
      if (key === "x" || key === " ") { toggleSelect(item); return true; }
      if (key === "u") { void undo(); return true; }
      return false;
    })();
    if (handled) event.preventDefault();
  }

  const refs = refsQuery.data?.refs ?? [];
  const error = compare.error;
  const notFound = error instanceof ApiError && (error.status === 404 || error.status === 422);
  const oversized = error instanceof ApiError && error.status === 413;
  const canShrinkPage = isOversizedPage(error) && pageSize > 1;
  const shrinkPage = () => setPageSize((size) => Math.max(1, Math.floor(size / 2)));
  const pageStart = (stack.length - 1) * pageSize;
  const counts = data?.summary.by_decision;
  const status = !query ? "" : compare.isLoading ? "Loading changes." : compare.isError && !data ? "Failed to load changes." : announcement;

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 dark:bg-slate-950">
      <Header />
      <main id="main-content" className="mx-auto w-full max-w-6xl flex-1 space-y-4 px-4 py-6 sm:py-8">
        <Link
          href={projectHomeHref}
          className="inline-flex items-center gap-1 rounded-sm text-sm text-slate-600 hover:text-slate-900 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 dark:text-slate-400 dark:hover:text-slate-200 dark:focus-visible:ring-primary-400"
        >
          <ArrowLeft aria-hidden="true" className="h-4 w-4" />
          Back to project
        </Link>

        <div className="space-y-1">
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Compare and review</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Review each change the draft makes to the original. Accepted changes go into a pull request; rejected changes stay out.
          </p>
        </div>

        <section aria-label="Branches to compare" className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900 sm:p-5">
          {refsQuery.isError ? (
            <p role="alert" className="flex items-center gap-2 text-sm text-red-700 dark:text-red-400">
              <AlertTriangle aria-hidden="true" className="h-4 w-4" />
              Could not load branches.
              <Button type="button" size="sm" variant="outline" onClick={() => void refsQuery.refetch()}>Retry</Button>
            </p>
          ) : (
            <RefPickers
              refs={refs}
              base={base}
              head={head}
              onChange={(next) => updateUrl((params) => {
                params.set("base", next.base ?? "");
                params.set("head", next.head ?? "");
              })}
            />
          )}
        </section>

        <p role="status" aria-live="polite" className="sr-only">{status}</p>

        {needsReload && (
          <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-400 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100">
            <AlertTriangle aria-hidden="true" className="h-4 w-4" />
            <span className="flex-1">{cursorExpired
              ? getApiErrorMessage(compare.error, "These pages changed. Reload to start from the first page.")
              : "The compared refs changed since you loaded them. Reload to review the latest changes and check earlier decisions."}</span>
            <Button type="button" size="sm" disabled={busy} onClick={() => void reloadAfterMove()} className="gap-1"><RefreshCw aria-hidden="true" className="h-4 w-4" />Reload</Button>
          </div>
        )}
        {data && compare.isError && !needsReload && (
          <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-red-300 p-4 text-sm text-red-800 dark:border-red-700 dark:text-red-300">
            <span className="flex-1">{oversized ? error.userMessage : "Could not refresh changes. Retry before saving a decision."}</span>
            <Button type="button" size="sm" variant="outline" disabled={compare.isFetching} onClick={canShrinkPage ? shrinkPage : () => void compare.refetch()}>
              {canShrinkPage ? "Try smaller page" : "Retry refresh"}
            </Button>
          </div>
        )}
        {undoUnavailable && (
          <p role="status" className="text-sm text-slate-700 dark:text-slate-300">Undo is unavailable for this batch.</p>
        )}
        {actionError && (
          <p role="alert" className="flex items-center gap-2 text-sm font-medium text-red-700 dark:text-red-400">
            <AlertTriangle aria-hidden="true" className="h-4 w-4" />
            {actionError}
          </p>
        )}

        {!query || viewer === null ? (
          <div className="space-y-2 rounded-lg border border-dashed border-slate-300 bg-white p-8 text-center dark:border-slate-700 dark:bg-slate-900">
            <GitCompare aria-hidden="true" className="mx-auto h-5 w-5 text-slate-500 dark:text-slate-400" />
            <p className="text-sm font-medium text-slate-900 dark:text-white">
              {sameRefs ? "Base and head are the same branch" : viewer === null || refsQuery.isLoading ? "Loading branches…" : "Choose a base and a head to compare"}
            </p>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              {sameRefs ? "Pick a different head, such as the AI draft branch." : "The base holds the original; the head holds the draft to review."}
            </p>
          </div>
        ) : !data && compare.isFetching ? (
          <div aria-hidden="true" className="space-y-3 rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-slate-900">
            {[0, 1, 2, 3].map((row) => (
              <div key={row} className="space-y-2 border-b border-slate-100 pb-3 last:border-0 dark:border-slate-800">
                <div className="h-4 w-40 animate-pulse rounded-sm bg-slate-200 dark:bg-slate-700" />
                <div className="h-3 w-72 max-w-full animate-pulse rounded-sm bg-slate-200 dark:bg-slate-700" />
              </div>
            ))}
          </div>
        ) : !data && cursorExpired ? null : !data ? (
          <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-8 text-center dark:border-slate-700 dark:bg-slate-900">
            <p className="flex items-center justify-center gap-2 text-sm font-medium text-red-700 dark:text-red-400">
              <AlertTriangle aria-hidden="true" className="h-4 w-4" />
              {notFound ? "These branches could not be compared" : "Failed to load changes"}
            </p>
            {(notFound || oversized) && <p className="text-sm text-slate-600 dark:text-slate-400">{getApiErrorMessage(error, "Check that both branches still exist.")}</p>}
            <Button type="button" size="sm" onClick={canShrinkPage ? shrinkPage : () => void compare.refetch()}>
              {canShrinkPage ? "Try smaller page" : "Retry"}
            </Button>
          </div>
        ) : (
          <>
            <CompareDigest summary={data.summary} filters={filters} onToggle={toggleFilter} onClear={clearFilters} />

            {canReview ? <section aria-label="Review actions" className="z-10 space-y-3 rounded-lg sm:sticky sm:top-0 border border-slate-200 bg-white/95 p-3 shadow-xs backdrop-blur-sm dark:border-slate-700 dark:bg-slate-900/95 sm:p-4">
              <div className="flex flex-wrap items-center gap-3">
                {counts && <ReviewProgress counts={counts} />}
                <UndoButton label={currentUndo?.label} disabled={actionsBlocked} onUndo={() => void undo()} />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <BulkActions key={JSON.stringify([filterKey, snapshot])} matching={data.total} scope={scope} disabled={actionsBlocked} onBulk={(decision) => void bulk(decision)} />
                <CreatePullRequest
                  key={pairKey}
                  projectId={id}
                  accepted={counts?.accepted ?? 0}
                  head={data.head}
                  busy={actionsBlocked}
                  result={prResult}
                  error={prError}
                  onCreate={(title) => void createPullRequest(title)}
                />
              </div>
            </section> : (
              <p role="status" className="text-sm text-slate-600 dark:text-slate-400">
                {permission.isLoading ? "Checking review access…" : permission.isError
                  ? "Could not check review access. Reload to try again."
                  : "Only project editors, admins, and owners can save review decisions."}
              </p>
            )}

            {revisionAvailable && <RevisePanel
              selectedCount={selected.size}
              busy={actionsBlocked}
              error={reviseError}
              onSubmit={revise}
              onClear={() => setSelected(new Set())}
            />}

            <section ref={listSection} aria-labelledby="compare-list-heading" aria-busy={compare.isFetching} className="rounded-lg border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-700 sm:px-5">
                <h2 id="compare-list-heading" ref={listHeading} tabIndex={-1} className="font-semibold text-slate-900 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 dark:text-white">
                  Changes by entity
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  {compare.isPlaceholderData ? "Loading changes…" : data.total === 0 ? "No matching changes"
                    : `${(pageStart + 1).toLocaleString("en-US")}–${(pageStart + items.length).toLocaleString("en-US")} of ${countLabel(data.total, "matching change")}`}
                </p>
                <button
                  type="button"
                  aria-expanded={showKeys}
                  aria-controls="compare-keys"
                  onClick={() => setShowKeys(!showKeys)}
                  className="inline-flex items-center gap-1 rounded-sm text-sm text-slate-700 hover:text-slate-900 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 dark:text-slate-300 dark:hover:text-white"
                >
                  <Keyboard aria-hidden="true" className="h-4 w-4" />
                  Keyboard shortcuts
                </button>
              </div>
              {showKeys && (
                <dl id="compare-keys" className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 border-b border-slate-200 px-4 py-3 text-sm text-slate-700 dark:border-slate-700 dark:text-slate-300 sm:grid-cols-[auto_1fr_auto_1fr] sm:px-5">
                  {[["↓ or J", "Next change"], ["↑ or K", "Previous change"], ["A", "Accept or clear"], ["R", "Reject or clear"], ["E", "Edit proposed value"], ["X or Space", "Select for AI revision"], ["U", "Undo last decision"], ["Ctrl+Enter", "Save an edit"]].map(([keys, action]) => (
                    <div key={keys} className="contents">
                      <dt><kbd className="rounded-sm border border-slate-300 px-1 font-mono text-xs dark:border-slate-600">{keys}</kbd></dt>
                      <dd>{action}</dd>
                    </div>
                  ))}
                </dl>
              )}

              {items.length === 0 ? (
                <div className="space-y-2 p-8 text-center">
                  <p className="text-sm font-medium text-slate-900 dark:text-white">
                    {hasFilters ? "No changes match these filters" : "No differences between these branches"}
                  </p>
                  <p className="text-sm text-slate-600 dark:text-slate-400">
                    {hasFilters ? "Clear a filter to see more changes." : "The head matches the base, so there is nothing to review."}
                  </p>
                  {hasFilters && <Button type="button" size="sm" variant="outline" onClick={clearFilters}>Clear filters</Button>}
                </div>
              ) : (
                <div>
                  {groups.map((group) => {
                    const entity = group.items[0].entity;
                    return (
                      <section key={`${group.iri}-${group.items[0].change_id}`} aria-labelledby={`entity-${group.items[0].change_id}`} className="border-b border-slate-200 last:border-0 dark:border-slate-700">
                        <div className="flex flex-wrap items-baseline gap-x-2 bg-slate-50 px-4 py-2 dark:bg-slate-800/60 sm:px-5">
                          <h3 id={`entity-${group.items[0].change_id}`} className="min-w-0 wrap-anywhere font-semibold text-slate-900 dark:text-white"><bdi dir="auto">{entity.label || shortIri(entity.iri)}</bdi></h3>
                          <span className="text-xs text-slate-600 dark:text-slate-400">{entityTypeLabel(entity.type)}</span>
                          <span className="min-w-0 truncate font-mono text-xs text-slate-500 dark:text-slate-400" title={entity.iri}>{entity.iri}</span>
                          <span className="ml-auto text-xs text-slate-600 dark:text-slate-400">{countLabel(group.items.length, "change")}</span>
                        </div>
                        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                          {group.items.map((item) => {
                            const index = items.indexOf(item);
                            return (
                              <CompareChangeRow
                                key={item.change_id}
                                ref={(element) => { rowRefs.current[index] = element; }}
                                item={item}
                                actionLabel={names.get(item.change_id)!}
                                canReview={canReview}
                                revisionAvailable={revisionAvailable}
                                isFresh={fresh.has(item.change_id)}
                                isSelected={selected.has(item.change_id)}
                                isEditing={editing === item.change_id}
                                isBusy={actionsBlocked}
                                tabIndex={index === activeIndex ? 0 : -1}
                                onFocusRow={() => setActiveIndex(index)}
                                onKeyDown={(event) => onRowKeyDown(event, item, index)}
                                onDecide={(decision) => void decide(item, decision)}
                                onToggleSelect={() => toggleSelect(item)}
                                onStartEdit={() => setEditing(item.change_id)}
                                onCancelEdit={() => { setEditing(undefined); rowRefs.current[index]?.focus(); }}
                                onSaveEdit={(value) => void saveEdit(item, value)}
                              />
                            );
                          })}
                        </ul>
                      </section>
                    );
                  })}
                </div>
              )}

              {(!compare.isPlaceholderData && (stack.length > 1 || data.next_cursor)) && (
                <nav aria-label="Change pages" className="flex items-center justify-between gap-2 border-t border-slate-200 px-4 py-3 dark:border-slate-700 sm:px-5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={stack.length <= 1 || busy || needsReload || compare.isFetching}
                    onClick={() => { setCursors({ key: filterKey, stack: stack.slice(0, -1) }); listHeading.current?.focus(); }}
                  >
                    Previous
                  </Button>
                  <span className="text-sm text-slate-600 dark:text-slate-400">
                    Page {stack.length.toLocaleString("en-US")} of {Math.max(1, Math.ceil(data.total / pageSize)).toLocaleString("en-US")}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!data.next_cursor || busy || needsReload || compare.isFetching}
                    onClick={() => { setCursors({ key: filterKey, stack: [...stack, data.next_cursor ?? undefined] }); listHeading.current?.focus(); }}
                  >
                    Next
                  </Button>
                </nav>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
