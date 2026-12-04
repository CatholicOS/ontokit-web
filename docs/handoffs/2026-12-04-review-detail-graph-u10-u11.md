# Review mode: detail pane and graph overlay (U10, U11)

Branch `feat/review-mode-1204` now holds the review tree (U9), the detail pane (U10), the graph repair and polish (PRs #95, #96), and the graph diff overlay (U11).

## What shipped

- **Detail pane (U10):** each change sits in the entity's own section as an inline diff line with one decision control. `components/review/ReviewChangeRow.tsx` holds the presentation; `lib/compare/fixtureEditor.ts` serves the demo ontology to the editor's own reads on either side of the comparison.
- **Graph overlay (U11):** `lib/graph/reviewOverlay.ts` merges the head and base reads around the focus class with the comparison's items. `components/graph/OntologyGraph.tsx` runs the overlay ahead of `buildGraphView`; `OntologyNode.tsx` and `OntologyEdge.tsx` draw the change marks. In the Standard layout the graph and the detail pane share the area.
- **API contract:** the client follows `docs/api/compare-review-tree-contract.md` in the API repository as merged: per-row `accepted`, `rejected`, and `ai` counts (no second AI-narrowed tree read), a move counted once at its new parent with a zero-count ghost at the old one, `multi_parent_entities` as a number, `unplaced` at the roots only, and the coded error bodies.

## Known gaps

- **Counts differ by surface:** the tree counts a move as one decision; the graph node and the progress bar count its two parent changes separately.
- **Graph on a phone:** the canvas shares the screen with the detail pane and shows only a strip. It needs its own layout.
- **Graph Key:** when the project header wraps to two rows, the Key falls below the fold.
- **Developer layout:** it draws the overlay but has no graph-beside-detail split.
- **Zero-count ancestors:** a branch that leads only to a moved-from ghost shows no count.
- **Old batch revise type:** `RevisionResult` in `lib/api/compare.ts` belongs to the older compare page and does not match the review API's revise response; review mode uses `ReviseResult`, which does.

## Next (U12)

- Run review mode against the real API with its smoke scripts (`scripts/seed_compare_review_smoke.py`, `scripts/compare_review_smoke_server.py`).
- Cover the F1 to F3 flows end to end, properties and individuals, live-region announcements, and the `change_superseded` and `model_failed` errors in a browser.

## Gates

Run `npm run lint`, `npm run type-check`, `npx vitest run --maxWorkers=4`, and `npx playwright test --config playwright.compare.config.ts --trace off`. The browser suite needs port 8921 free and no other `next dev` in the checkout.
