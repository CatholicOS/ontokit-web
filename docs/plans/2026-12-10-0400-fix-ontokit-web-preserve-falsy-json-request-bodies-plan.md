---
title: Preserve Falsy JSON Request Bodies - Plan
type: fix
date: 2026-12-10
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-plan-bootstrap
execution: code
---

# Preserve Falsy JSON Request Bodies - Plan

## Goal Capsule

- **Objective** API servers receive the JSON value the caller supplied.
- **Means** Distinguish supplied data from `undefined` at serialization (KTD1).
- **Delivery** Follow the worker task and repository instructions. Commit locally and hand verification evidence to the orchestrator. Stop if the fix is already upstream or a stop request applies.

## Product Contract

### Summary

Send falsy JSON values through the shared POST, PUT, and PATCH helpers while preserving the behavior for requests without a body.

### Problem Frame

The live `dev` branch and the local base at `17cf5a82` have the same client blob. Each helper checks the truthiness of the input and silently drops valid JSON values such as `false` and `null`.

### Requirements

- R1. POST, PUT, and PATCH must send explicitly supplied JSON values and default to `application/json` when a body is present.
- R2. An omitted or explicitly `undefined` argument produces no body and no default content type.
- R3. Preserve caller headers, including an explicit content type.

## Planning Contract

- KTD1. Use an explicit check for `undefined` in the three JSON helpers. Each serialized JSON value is a nonempty string, so the existing header logic can detect the body and preserve caller overrides.

## Implementation Units

### U1. Preserve supplied JSON bodies

- **Goal** Exercise and restore the request behavior in R1–R3.
- **Files** `lib/api/client.ts` and `__tests__/lib/api/client.test.ts`.
- **Approach** Reuse the response helpers in `__tests__/helpers/mockFetch.ts` and follow KTD1 in the existing request wrappers.
- **Execution note** Run the regression tests against the base implementation before changing the client.
- **Test scenarios**
  - For each method, assert the HTTP verb, the raw JSON body for `false`, `0`, `""`, and `null`, and the default JSON content type.
  - For each method, assert an undefined body and absent content type when the argument is omitted or explicitly `undefined`.
  - For each method, pass a custom header with the default content type and verify an explicit content type override on a request with a falsy JSON body.
- **Verification** The focused run fails for dropped bodies before the implementation and passes afterward.

## Verification Contract

- Run `node node_modules/vitest/vitest.mjs run --cache=false --maxWorkers=2 __tests__/lib/api/client.test.ts` with the existing read-only dependencies.
- Run the documented Vitest suite serially within offline limits before committing. Compare unexpected failures against the worktree base and record results.

## Definition of Done

The request tests prove all three requirements. The plan, tests, and fix are committed by explicit path. The untracked worker report contains test evidence and any pending host gates. Remove the temporary dependency symlink.
