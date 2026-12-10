---
title: Sitemap XML URL Round Trip - Plan
type: fix
date: 2026-12-10
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-plan-bootstrap
execution: code
---

# Sitemap XML URL Round Trip - Plan

## Goal Capsule

- **Objective** Crawlers can parse sitemap entries and recover the original locations. Incremental edits affect only the requested URL.
- **Means** Serialize sitemap text consistently across writes and exact matches (KTD1).
- **Delivery** One focused branch with local commits and an offline test receipt. The orchestrator owns publication.

## Product Contract

### Problem Frame

On `origin/dev` at `7f92ed393`, `buildUrlEntry` writes raw text into XML. Query separators can make that XML invalid, and incremental edits currently search for the raw URL.

### Requirements

- R1. XML-encode location and last-modified text in generated and incrementally added entries.
- R2. Use the serialized location for exact replacement and removal. Preserve entries for similar URLs.
- R3. Preserve static route filtering and the existing generation fallbacks.

## Planning Contract

- KTD1. **Shared XML text encoding**. Escape the full site URL plus path before writing or matching a location. Keep regex escaping at the pattern boundary and use literal insertion so replacement tokens in text are preserved. This governs R1 and R2.
- **Operational note** If a deployed sitemap contains old unescaped entries, regenerate it with the existing generator to rewrite the entire file.

## Implementation Units

### U1. Cover serialization and implement exact incremental edits

- **Goal** Preserve the original URL through sitemap writes and edits. Covers R1–R3.
- **Dependencies** The installed Node environment from the main checkout.
- **Files** `lib/sitemap.ts`, `__tests__/lib/sitemap.test.ts`, and `__tests__/app/sitemap-route.integration.test.ts`.
- **Approach** Follow KTD1 in the existing formatter and incremental matcher. Use the mock generator test to exercise XML parsing and the existing in-process route fixture to check persistence across edits.
- **Execution note** Run the focused tests with the new assertions before changing the implementation.
- **Test scenarios**
  - Generate one backend project whose location and last-modified text contain XML metacharacters. Parse the XML and assert both values round-trip.
  - Add two similar URLs with two query parameters, replace the target with a new last-modified value, then remove it. Check serialized locations, exact entry count, and survival of the similar entry.
  - Re-run the existing route filtering, backend error and missing-file cases.

## Verification Contract

- Run `node node_modules/vitest/vitest.mjs run --maxWorkers=2 __tests__/lib/sitemap.test.ts __tests__/app/sitemap-route.integration.test.ts` with the borrowed dependencies.
- Run the full offline test suite before each commit. Record counts and exit statuses and compare any failures with the unchanged base.

## Definition of Done

- The new assertions fail against the base implementation and pass after the fix.
- The plan and fix have focused commits. The borrowed dependency link is removed and the untracked worker report records the exact verification results.
