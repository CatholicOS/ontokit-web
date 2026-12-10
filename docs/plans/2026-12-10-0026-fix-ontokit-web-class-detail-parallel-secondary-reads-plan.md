---
title: Start class detail secondary reads on selection
type: fix
date: 2026-12-10
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-plan-bootstrap
execution: code
---

# Start class detail secondary reads on selection

## Goal Capsule

Remove the request waterfall for cross-references, history and similar concepts. Start the existing queries from the selected project, class and branch. Verify with mocked APIs in jsdom.

## Product Contract

### Summary

Start all eligible secondary reads while class detail is pending. Display their results in the existing detail sections when the primary view is ready.

### Problem Frame

On `origin/dev` at `eb3aafd15`, the loading and no-detail returns run before the secondary panels mount. The November 4 follow-up recorded this waterfall in the banner and facet performance handoff at `0d41d0a5`.

### Requirements

- R1. Start each eligible secondary read as soon as the selection is known.
- R2. Keep the existing query keys, request arguments, auth gating, panel placement and loading, empty and error behavior.
- R3. Keep late results from a previous class or branch out of the current detail.

## Planning Contract

### Key Technical Decisions

- KTD1. Move the existing query hooks above the detail returns and pass their results to the existing panel rendering logic. Keep the standalone panel entry points backed by the same hooks. A single observer per read in the class-detail path avoids a second subscription or retry when detail appears.
- KTD2. Let the existing project, class and branch query keys isolate responses. Keep the current primary detail and fallback rendering paths.

## Implementation Units

### U1. Prove request timing and selection isolation

R1–R3. Add `__tests__/components/editor/ClassDetailPanel.secondary-reads.test.tsx` first. Use real query hooks and panel rendering with deferred API responses. This verifies client request order and visible results with synthetic data.

- Hold class detail pending and verify all three signed-in reads have started. Settle the secondary responses and check that loading detail still gates the panels. Resolve detail and verify the results render from the same requests.
- Switch class or branch while secondary reads are pending. Resolve the current responses first and the previous responses last. Expand the panels and verify the current results remain visible.
- Verify an anonymous selection starts the public reads while similarity stays disabled.

### U2. Start queries from the active selection

R1–R3. Depends on U1. Update `ClassDetailPanel.tsx`, `CrossReferencesPanel.tsx`, `EntityHistoryTab.tsx` and `SimilarConceptsPanel.tsx` under `components/editor/`. Reuse panel rendering for the parent-owned reads and update affected class-detail test mocks. Preserve each panel's interpretation of its query result.

## Verification Contract

Run the five-file Vitest acceptance suite and the documented offline suite. Check any failing test against the base. The companion suites cover panel loading, empty and error states. No browser or live API is required.

## Definition of Done

Deferred tests reproduce the original waterfall and pass with the fix. Every eligible read starts during detail loading, and changes to class or branch isolate older responses. The worker report records commands, counts and commit SHAs.
