---
title: Wait for webhook retry readiness - Plan
type: test
date: 2026-12-10
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-plan-bootstrap
execution: code
---

# Wait for webhook retry readiness - Plan

## Goal Capsule

The webhook settings integration test reliably verifies recovery from two consecutive HTTP failures for ow-17 and issue #66. This unit ends with verified local commits and a worker report for orchestrator review.

## Product Contract

### Summary

Exercise the existing automatic failure, manual failure, and successful retry through the mocked HTTP client.

### Problem Frame

The test on `dev` looks up the retry button synchronously after each failure. Both errors use the same text, so the second appearance must be tied to the second attempt. [GitHub issue #66](https://github.com/alea-institute/ontokit-web/issues/66)

### Requirements

- R1. Wait for the retry button after the automatic failure and again after the manual failure has completed, even when the errors are identical.
- R2. Preserve the setup request counts and the successful GitHub configuration assertion.
- R3. Limit implementation changes to the named integration test and verify the full test file in 20 runs with the existing HTTP mocks.

## Planning Contract

### Key Technical Decisions

- KTD1. Observe the original message clear when manual setup starts, then wait for it to reappear. `runWebhookSetup` in `app/projects/[id]/settings/page.tsx` clears the message and hides the retry control while checking. Await the control by role after each rendered failure.

## Implementation Units

### U1. Synchronize the automatic and manual failure case

- **Goal** — Prove both failures finish before starting the next request.
- **Requirements** — R1–R3.
- **Files** — `__tests__/app/project-settings-webhooks.integration.test.tsx`.
- **Approach** — Apply KTD1 in the named case using the existing Testing Library queries and HTTP fixture.
- **Execution note** — Run the original case before changing its waits and record the observed result.
- **Test scenario** — Enabling webhooks triggers a 403. The first manual retry triggers the same 403. The second manual retry reaches “Webhook configured on GitHub” after the third setup request.

## Verification Contract

Run the targeted Vitest file 20 times with two concurrent runs using the installed Node 22 package tree. Run the documented offline test suite before committing and record counts, exit statuses, and any unavailable checks.

## Definition of Done

The second click follows the completed second failure, the request counts and configured-state assertion are retained, and the plan and test are committed by explicit path. Keep experimental changes out of the diff and record verification in the untracked worker report.
