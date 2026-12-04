---
topic: Diff review inside the editor, units U7 and U8
plan: docs/plans/2026-12-04-1059-feat-diff-review-tree-graph-plan.md
---

# Review mode: U7 and U8 shipped, U9 to U11 next

## State

- **U7 (pushed):** `lib/api/compare.ts` contracts, `lib/compare/fixtureBackend.ts` with every new endpoint, `lib/hooks/useReviewSession.ts`, and the List view moved onto the hook.
- **U8 (pushed):** `lib/review/reviewUrl.ts`, `components/review/ReviewModeProvider.tsx`, `components/review/ReviewBar.tsx`, the wiring in `app/projects/[id]/editor/page.tsx`, the controlled `reviewView` prop on both editor layouts, `requestedBranch` on the branch selector, and "Review in Tree" and "Review in Graph" links on the List view.
- **Not built:** a project-page entry link (the page knows no pair; Compare leads to the List view, which links on) and a draft-intake entry (the web has no draft-intake screen).

## Gates

- Run the unit suite with `--maxWorkers=4` on a busy box; heavy integration files hit the 5 second timeout under load.
- The compare Playwright config now runs `ui-tests/review-mode.spec.ts` too. Restore `AGENTS.md` if the dev server touches it.

## What U9 to U11 plug into

- `useReviewMode()` from `components/review/ReviewModeProvider.tsx` gives the shared session, the current change, filters, and `bulk(decision, subtree)`.
- Query keys sit under `[...compareKey(id, viewer), "diff", ...]`; keep that prefix so one invalidation covers tree, detail, and graph.
- Both editor layouts accept `reviewView` and `onReviewViewChange`; review mode owns Tree versus Graph through the URL.

## Assumed API shapes to confirm

- Error details: `closure_rejected` with `classes`, `count_mismatch` with `current_count`, and `not_revisable`.
- `DecisionResult.updated` includes closure members; `closure_applied` names the subset.
