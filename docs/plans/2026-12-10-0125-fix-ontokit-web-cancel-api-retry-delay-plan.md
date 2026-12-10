---
title: Stop API retry delays when callers cancel
date: 2026-12-10
type: fix
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-plan-bootstrap
execution: code
---

# Stop API retry delays when callers cancel

## Goal Capsule

Cancelling an API request before its first attempt or during retry backoff should reject promptly and prevent any subsequent fetch. Deliver one local fix with regression tests on the assigned branch.

## Product Contract

At `origin/dev` (`8761e17b`), the request loop forwards caller aborts to the active fetch. The retry delay continues to run after cancellation, and the loop calls fetch again with an aborted controller.

### Requirements

- R1. Reject with the caller's abort reason before the first fetch or during either retry delay.
- R2. Clean up timers and abort listeners when their fetch attempt or delay ends.
- R3. Preserve the 30-second timeout for each attempt and the existing 1- and 2-second retry schedule for GET, HEAD, and explicit retry overrides.

## Planning Contract

KTD1. End the fetch attempt's timeout and abort forwarding in its existing cleanup block before starting backoff. Give the delay its own timer and caller abort listener, and check the signal at the start of each attempt so cancellation at the boundary cannot start another fetch.

## Implementation Units

### U1. Cover and fix retry cancellation

- **Requirements** R1–R3.
- **Files** `lib/api/client.ts`, `__tests__/lib/api/client-retry.test.ts`, and `__tests__/lib/api/client-errors.integration.test.ts`.
- **Tests first** Use fake timers to show that a pre-aborted request starts no fetch, cancellation during each delay settles without advancing to its deadline, and a live signal allows recovery after both delays. Check timer and listener cleanup. Update the transport integration test's old expectation of a fetch on pre-abort.
- **Verification** Rerun the focused retry and integration cases after the fix and keep the existing method-policy and deadline coverage passing.

## Verification Contract

Run `node node_modules/vitest/vitest.mjs run --maxWorkers=2 __tests__/lib/api/client-retry.test.ts` with the existing Node 22 dependencies. Run the full Vitest suite before each commit and compare any failures with the unmodified base using the same installed dependencies.

## Definition of Done

The cancellation regressions fail against the old transport and pass with the fix. Record the full-suite results and any base failures with the local commit SHAs in the worker report.
