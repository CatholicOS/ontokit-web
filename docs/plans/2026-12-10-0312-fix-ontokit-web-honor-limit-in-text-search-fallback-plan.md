---
title: Honor the semantic search limit in text mode - Plan
type: fix
date: 2026-12-10
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-plan-bootstrap
execution: code
---

# Honor the semantic search limit in text mode - Plan

## Goal Capsule

- **Objective** Keep text search results within the requested limit.
- **Means** Cap the ranked rows in the Web hook (KTD1).
- **Authority and delivery** Follow the worker task and repository guidance. Deliver one logical fix with its regression tests in the assigned worktree. The orchestrator owns publication.
- **Stop condition** If `origin/dev` already caps both text paths, record the upstream evidence and end the task.

## Product Contract

### Summary

Use the requested limit whenever the hook returns results from the text endpoint.

### Problem Frame

`useSemanticSearch` sends the limit to the embedding endpoint, but callers receive every text match when they select text mode or when semantic search falls back.

### Requirements

- R1. Return at most the requested number of results, in the text endpoint's ranked order, in explicit text mode and after a 402 or 503 fallback.
- R2. Preserve `search_mode: "text_fallback"` and the score of `1` on text rows. Keep surfacing other semantic search errors.
- R3. Keep the production change inside `lib/hooks/useSemanticSearch.ts` and use the existing text API contract.

## Planning Contract

### Key Technical Decisions

- KTD1. **Share the ranked prefix mapping.** `projectOntologyApi.searchEntities` accepts no limit. Use one hook-local text fetch and mapping for both paths. Take the prefix before mapping so the endpoint's order carries through to the capped results.

### Sources

- `lib/hooks/useSemanticSearch.ts` and `lib/api/client.ts` define the current paths and API contract.
- GitHub's `dev` branch and the local `origin/dev` have the same hook blob, `0542dfd512581ec2230231f4bdbb1f0d91cdc3c3`. Both text branches map every result.

## Implementation Units

### U1. Cap both text paths

- **Goal** Return the first ranked text matches up to the caller's limit.
- **Requirements** R1–R3.
- **Dependencies** The existing text search client and hook test setup.
- **Files** `lib/hooks/useSemanticSearch.ts` and `__tests__/lib/hooks/useSemanticSearch.test.ts`.
- **Approach** Route direct text search and eligible fallback through the shared path in KTD1. Keep the existing semantic request and cache key.
- **Execution note** Expand the existing mock response and observe the tests fail on the uncapped hook before changing it. Use the existing React Query test wrapper to check the hook's response and API calls.
- **Test scenarios**
  - Ask for two of three ranked rows in explicit text mode. Expect the first two in order with their scores and text marker. The embedding client is bypassed.
  - Ask for two of three ranked rows after a 402 or 503 error. Expect the same result and the existing text API arguments.
  - Run the existing successful semantic and 403/404 cases to verify request forwarding and error propagation.
- **Verification** The focused hook suite passes after the shared mapping is in place.

## Verification Contract

Run the focused hook tests and the full `npm run test` Vitest suite in run mode with caching disabled. Compare any full-suite failures against the assigned base with the same offline dependencies.

## Definition of Done

The oversized text fixture proves the cap and ranking in each path. The plan and fix are committed, the temporary dependency link is removed, and the untracked worker report records test evidence and the handoff.
