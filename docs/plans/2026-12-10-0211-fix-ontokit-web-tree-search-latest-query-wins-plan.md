---
title: Keep editor tree search tied to the active query
type: fix
date: 2026-12-10
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-plan-bootstrap
execution: code
---

# Keep editor tree search tied to the active query

## Goal Capsule

Readers see results and loading state for the search they are running in the current editor project and branch. The worker implements and verifies the fix locally. The orchestrator owns publication.

## Product Contract

### Problem Frame

`lib/hooks/useTreeSearch.ts` clears the debounce timer when its inputs change. A request that has already started can still display its results or error and dismiss the spinner for a newer search.

### Requirements

- R1. Only the current query, project, branch, and token may publish results, show an error as empty results, or end loading.
- R2. Closing the panel or clearing the query returns search to idle. Reopening starts a fresh search.
- R3. A context change retires the previous request as soon as the next debounce begins.

## Planning Contract

- KTD1. Use the lifetime of the existing debounce effect to guard asynchronous state updates. Its cleanup already runs on changes to all search inputs and panel visibility.
- KTD2. Match settled results to the current search context during render. From the first render of a new search, an empty list keeps the spinner visible in `components/editor/ClassTree.tsx` and prevents `lib/hooks/useFilteredTree.ts` from looking up old matches on the new branch.

### High-Level Technical Design

```mermaid
stateDiagram-v2
    Idle --> Debouncing: Open with a nonblank query
    Debouncing --> Pending: Timer fires
    Pending --> Settled: Active request succeeds or fails
    Debouncing --> Debouncing: Context changes
    Pending --> Debouncing: Retire request on context change
    Settled --> Debouncing: Context changes
    Debouncing --> Idle: Close or clear
    Pending --> Idle: Close or clear
    Settled --> Idle: Close or clear
```

## Implementation Units

### U1. Prove the race and guard the search effect

Cover R1–R3 in `__tests__/lib/hooks/useTreeSearch.test.ts` before changing `lib/hooks/useTreeSearch.ts`. Keep both frontend layouts on the shared hook and preserve the existing API call and debounce delay.

- Resolve or reject the older query after the new query starts debouncing. The new search stays loading and shows no stale matches.
- Resolve or reject the older query after the newer query succeeds. The newer matches remain visible.
- Switch just the project or branch while a same-query search is in flight. Its results and loading updates belong only to the new context.
- Switch branches after results settle. The first render for the new branch already shows loading with an empty match list.
- Close while a request is pending and reopen with a different query. Old responses can neither update the closed panel nor replace the reopened search.

## Verification Contract

Run `npm test -- --run __tests__/lib/hooks/useTreeSearch.test.ts` on the old hook and again after the fix. Before each commit, run the documented Vitest suite with coverage and the offline release checks. Compare failures against the assigned base and report the exact commands and browser gates left for the orchestrator.

## Definition of Done

Deferred-response tests reproduce the race on the base and pass with the fix. Commit the plan and the fix with explicit paths. Record results and commit SHAs in the untracked worker report.
