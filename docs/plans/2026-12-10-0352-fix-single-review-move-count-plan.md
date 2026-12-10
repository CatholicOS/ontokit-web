---
title: Count a single parent move as one decision - Plan
type: fix
date: 2026-12-10
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-plan-bootstrap
execution: code
---

# Count a single parent move as one decision - Plan

## Goal Capsule

Make confirmation copy agree with the review tree for a class or property parent move. Use the server preview to determine which changes will be written and keep the existing review write protocol. Deliver focused local commits and verification evidence to the orchestrator.

## Product Contract

- R1. A single parent move counts as one decision in the title and confirm button. A separate dependent change contributes its own count and explanation, even when it belongs to the same entity.
- R2. Use the same rule when a failed confirmed write prompts a fresh preview. Keep the original preview intact and preserve the decision request and write options, so the backend still records both parent edges.
- R3. Add tests-first mocked hook coverage for a move alone, a move with a dependent change, and reconfirmation after the preview changes. Restore the existing real-API property regression for host verification.

## Planning Contract

GitHub's live `dev` matches the worktree's `origin/dev` at `67ceceed`. The December 5 drain handoff records the bad wording, and the real-API property test is still marked `fixme`. In this revision, the single confirmation feeds the raw closure to `confirmationCopy`. The existing bulk adjustment accounts for directly selected move edges. A single move's companion is in the closure, whose members identify changes by ID and carry no change type.

## High-Level Technical Design

`Backend preview → match closure IDs to the selected item's parent-move group → build copy from the remaining linked changes`

Resolve the group from a scoped parent-change read for the preview's commits. Reuse the grouping behind the tree-aligned review counts. If the read is unavailable or returns different commits, show an unnumbered confirmation and explain that the count could not be verified. Keep the API preview on the confirmation for closure guards and write options.

## Implementation Units

### U1. Count a single move as one decision

**Requirements** R1–R3

- In `__tests__/lib/hooks/useReviewSession.test.tsx`, drive all three cases through the hook and the shared formatter. Assert the exact copy, reconfirmation before retrying, the original preview, and persistence of both parent edges. Run the new cases against the base implementation first.
- In `lib/compare/decisionUnits.ts` and `lib/hooks/useReviewSession.ts`, attach the IDs of move companions present in each single confirmation preview. In `lib/compare/format.ts`, omit those IDs from the displayed linked-change count and explanation. Preserve the existing warnings about earlier decisions.
- Reenable the property regression in `ui-tests/review-mode-real-api-properties.spec.ts`. Check discovery locally when Playwright is installed and leave Chromium and real-API execution to the host.

## Verification

Run the focused Vitest files, the full documented offline suite, lint, and type checking before committing. Compare any failures with `67ceceed` and record results in `WORKER-REPORT.md`. The host should run the fixture compare and real-API review Playwright suites before publication.
