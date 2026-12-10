---
title: Notification Socket Retry Budget - Plan
type: test
date: 2026-12-10
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-plan-bootstrap
execution: code
---

# Notification Socket Retry Budget - Plan

## Goal Capsule

Prove that lint and index notifications stop retrying during a sustained fault and regain their full retry budget after reconnecting successfully. Verify locally with fake WebSockets and Vitest fake timers. The orchestrator owns publication.

## Product Contract

### Summary

Extend the B12 tests for both production notification managers.

### Problem Frame

The existing B12 test covers the first retry after a restart. A regression in later delays, the retry cap, constructor failure handling, or the reset after exhaustion can pass that test. See `docs/plans/2026-10-09-b12-notification-sockets-plan.md` for the original hardening scope.

### Requirements

- R1. Schedule one retry per error and close pair at 1, 2, 4, 8 and 16 seconds, then stop after the fifth retry.
- R2. Restore that budget on the first successful open after exhaustion and an explicit reconnect.
- R3. Keep constructor failures within the retry budget.
- R4. Cancel pending retries on disposal and ignore late events from a replaced connection.

## Planning Contract

### Key Technical Decisions

- KTD1. Parameterize the same cases over `LintWebSocketManager` and `IndexWebSocketManager`. Stub the global WebSocket so both production factories and managers run.
- KTD2. Advance fake time to one millisecond before each deadline and then to the deadline. Assert timer and constructor counts to distinguish a scheduled retry from a connection that actually starts.

## Implementation Units

### U1. Characterize the retry lifecycle

**Files** `__tests__/lib/api/notificationSockets.test.ts`

**Execution note** Write and run the characterization tests first. Keep production changes conditional on a failure that demonstrates a defect.

**Scenarios**

- R1 and R2. Fail each socket with back-to-back error and abnormal close events. Verify one timer per pair and both sides of each deadline. Verify no timer or connection after exhaustion. Try an explicit reconnect that fails before opening, then explicitly reconnect and open. Repeat the complete sequence after that open.
- R3. Make the fake constructor throw before recording an instance. Count each attempted construction through exhaustion.
- R4. Dispose after an error queues a timer while the socket is still active. Verify the socket closes and no retry runs. Send late open, message, error and close events from a replaced socket while a current retry is pending. Verify deliveries and recovery callbacks stay untouched and the current retry proceeds.

## Verification Contract

Run `node node_modules/vitest/vitest.mjs run --maxWorkers=2 __tests__/lib/api/notificationSockets.test.ts` and the full offline Vitest suite before committing. Compare any failures against the unchanged branch base. Use the installed dependencies read-only.

## Definition of Done

Both managers pass each scenario with fake time. The local commits and untracked worker report record the test results and any remaining verification.
