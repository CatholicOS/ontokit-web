---
title: Reconcile the Notification Badge After Reads - Plan
type: fix
date: 2026-12-10
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-plan-bootstrap
execution: code
---

# Reconcile the Notification Badge After Reads - Plan

## Goal Capsule

Keep the notification badge accurate after users read one or all notifications. Update the visible rows and count together after a successful POST, then reconcile both from the latest list response for the active account. Deliver one focused local change for orchestrator review.

## Product Contract

### Summary

Use the latest server list to reconcile the notification badge and preserve immediate updates after successful reads.

### Problem Frame

Two successes for the same notification currently subtract twice. A list request that started before a successful read can also restore obsolete rows and count.

### Requirements

- R1. A successful single read decrements the badge at most once for a known unread row, including overlapping success responses for the same ID. A successful mark-all clears the visible unread state immediately.
- R2. After either read action succeeds, use the server's unread count and list. Responses from requests that began before a successful mutation must lose authority at that mutation's completion.
- R3. Preserve account scoping, silent failure on rejected POSTs, and the polling stop on a current list request's 401.

## Planning Contract

### Key Technical Decisions

- KTD1. Store rows and count together so a pure functional update can observe the latest row state and decrement only for a known unread row. The list endpoint supplies the count for items outside the visible list, so an absent ID waits for reconciliation.
- KTD2. Reuse the list request sequence and session scope in `lib/hooks/useNotifications.ts` for post-success reconciliation. The two POST methods in `lib/api/notifications.ts` return void. Each success starts a fresh list so overlapping mutations can reconcile in completion order.

## Implementation Units

### U1. Apply and reconcile read successes

- Covers R1–R3. No dependencies beyond the existing notification API and hook.
- Files are `lib/hooks/useNotifications.ts` and `__tests__/lib/hooks/useNotifications.test.ts`.
- **Execution note**. Write and run regression tests against the base hook before changing it.
- **Patterns**. Reuse the hook's scope and list sequence guards and the deferred API mocks in the hook tests.
- Exercise sequential repeats, overlapping reads of the same and different IDs, a stale list response while reconciliation is pending, the server count after single and bulk reads, failed POSTs, and a pending read across an account switch. Use deferred responses to control order and assert the visible rows and badge.

## Verification Contract

Run `npm run test -- --run --no-cache __tests__/lib/hooks/useNotifications.test.ts`, then the full Vitest and coverage suites, offline harness tests, `npm run lint`, `npm run type-check` and `npm run build`. Compare failures against the base. Record browser and full-stack gates that require the host in the worker report.

## Definition of Done

The new tests reproduce the defects on the base hook and pass with the fix. The staged paths are limited to this plan, hook and tests. The branch remains local for the orchestrator.
