---
title: Scope Class Relationship Labels to the Active Branch - Plan
type: fix
date: 2026-12-10
product_contract_source: ce-plan-bootstrap
---

# Scope Class Relationship Labels to the Active Branch - Plan

## Goal Capsule

Relationship labels in the class panel reflect the active ontology even when the same target IRI has different labels across branches. The worker implements and verifies the fix in the assigned worktree. The orchestrator owns publication.

## Product Contract

At `origin/dev` (`d5af3472`), `ClassDetailPanel.tsx` caches labels by target IRI alone. Branch changes carry that cache into both relationship rendering and edit state.

- **R1** — Use labels from the active project, branch, and access context. Show the target's IRI suffix while its label is unresolved.
- **R2** — Ignore results from superseded lookups in read and edit mode, including when the panel stays mounted.
- **R3** — Keep class detail as the first lookup and exact-IRI entity search as the fallback.

## Planning Contract

- **KTD1** — Follow the panel's existing scoped detail result pattern. Key label data by the arguments that determine the lookup context, and invalidate prior edit labels during render so a later effect cannot expose them.
- **KTD2** — Keep effect cleanup for pending requests and check the context before merging results. Keep the current edit groups and target IRIs so a label refresh does not remove edits.

## Implementation Units

### U1 — Scope target resolution and edit labels

**Covers** R1–R3.

**Files** `components/editor/ClassDetailPanel.tsx` and `__tests__/components/editor/ClassDetailPanel.branches.integration.test.tsx`.

**Approach** Write the mounted integration regressions first. Scope the cache, its read paths, and the edit labels to the active context. Preserve the existing API order and suffix behavior.

**Test scenarios**

1. Resolve a target on the original branch, then rerender with a new branch and the same class and target IRIs. Leave the new lookup pending and assert that read and edit views use the suffix until the new label arrives.
2. Complete a deferred original-branch lookup after the branch changes while the new target is still unresolved. Assert that neither view accepts the old label, then prove the active branch can resolve it through the search fallback.
3. Switch the project or access context with the branch and target IRI held constant. Verify that the panel requests and displays the new context's label.

**Verification** Run the branch suite and check that the new regressions fail against the original component and pass with the fix.

## Verification Contract

- `node node_modules/vitest/vitest.mjs run --maxWorkers=2 __tests__/components/editor/ClassDetailPanel.branches.integration.test.tsx`
- Run `node node_modules/vitest/vitest.mjs run --maxWorkers=2 --no-coverage` with the installed dependencies before each commit. Compare unexpected failures with the base at `d5af3472`.

## Definition of Done

The scoped lookup and regressions are committed with this plan, the dependency link is removed, and the untracked worker report records test outcomes and orchestrator follow-up.
