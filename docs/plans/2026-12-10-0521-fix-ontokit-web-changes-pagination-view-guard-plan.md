---
title: Scope Changes Pagination to the Active View - Plan
type: fix
date: 2026-12-10
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-plan-bootstrap
execution: code
---

# Scope Changes Pagination to the Active View - Plan

## Goal Capsule

People can change filters while loading another page and trust that the announcement and focus belong to the view they are reading. Use a page-local view identity to guard pagination effects. The worker delivers local commits and verification evidence for the orchestrator.

## Product Contract

### Problem Frame

On `origin/dev` at `7f92ed39`, `loadMore` can overwrite the current announcement after a filter change. A late cursor error can also move focus or reset the previous feed. The existing render guard hides mismatched notices after the shared state has already been replaced.

### Requirements

- R1. Only the view that started a page load may announce its outcome, move focus for stale-cursor recovery, or start that recovery.
- R2. An active view with a stale cursor still reloads from the first page, retains its filters, and uses the existing announcement and focus recovery.

## Planning Contract

- KTD1. Use a fresh identity for each committed view. Derive it from the project and effective filters, including client-side net change, and the feed's access and author readiness. A committed view change invalidates pending continuations even when the user later returns to the same filters.
- KTD2. Check the captured identity after the page fetch, before stale-cursor recovery, and after the restart fetch. Keep the hook's query-scoped reset and the page's existing render-time notice checks.

## Implementation Units

### U1. Guard pagination effects and prove the race

- Covers R1 and R2 in `app/projects/[id]/changes/page.tsx` and `__tests__/app/project-changes.integration.test.tsx`. Follow the integration suite's real React Query and mocked network pattern.
- Add deferred tests first. Hold an old page pending, switch an origin or window filter, and finish pagination in the new view. Release the old request as a success or a stale-cursor response. Check that the new announcement and focus survive and that the old feed never restarts.
- Exercise switching views during a pending restart and keep the existing active-view recovery test as the compatibility check.

## Verification Contract

Run `node node_modules/vitest/vitest.mjs run --maxWorkers=2 __tests__/lib/hooks/useProjectChanges.test.tsx __tests__/app/project-changes.integration.test.tsx` and the full offline suite before each commit. Compare failures against the base. Use the installed dependency tree read-only and record any host-only browser gates.

## Definition of Done

Both late-response regressions pass with the guard and reproduce the race on the unmodified page. Active-view recovery still passes. Deliver the plan, focused local commits, and the untracked worker report, and remove the dependency link.
