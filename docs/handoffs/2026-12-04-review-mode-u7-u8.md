---
topic: Diff review inside the editor, units U7 and U8
plan: docs/plans/2026-12-04-1059-feat-diff-review-tree-graph-plan.md
---

# Review mode: U7 shipped, U8 in progress

## State

- **U7 (pushed):** `lib/api/compare.ts` contracts, `lib/compare/fixtureBackend.ts` with every new endpoint, `lib/hooks/useReviewSession.ts`, and the List view moved onto the hook.
- **U8 (in progress):** `lib/review/reviewUrl.ts` (tested), `components/review/ReviewModeProvider.tsx`, `components/review/ReviewBar.tsx`, and the wiring in `app/projects/[id]/editor/page.tsx` plus the controlled `reviewView` prop on both editor layouts.

## Remaining for U8

- Tests: `__tests__/components/review/ReviewBar.test.tsx` and an editor review integration test.
- Entry links: the project page beside "Compare", and "Review in Tree" in the List view header.
- Gates: lint, type-check, the full unit suite run alone, and the compare Playwright spec with `--trace off`.
- Browser check at desktop and phone widths; restore `AGENTS.md` if the dev server touches it.
- gitleaks over the branch range, then push the branch under its own name. No pull request, no merge.

## What U9 to U11 plug into

- `useReviewMode()` from `components/review/ReviewModeProvider.tsx` gives the shared session, the current change, filters, and `bulk(decision, subtree)`.
- Query keys sit under `[...compareKey(id, viewer), "diff", ...]`; keep that prefix so one invalidation covers tree, detail, and graph.
- Both editor layouts accept `reviewView` and `onReviewViewChange`; review mode owns Tree versus Graph through the URL.

## Assumed API shapes to confirm

- Error details: `closure_rejected` with `classes`, `count_mismatch` with `current_count`, and `not_revisable`.
- `DecisionResult.updated` includes closure members; `closure_applied` names the subset.
