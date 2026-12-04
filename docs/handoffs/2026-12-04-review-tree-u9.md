---
topic: Diff review inside the editor, unit U9 (pruned tree)
plan: docs/plans/2026-12-04-1059-feat-diff-review-tree-graph-plan.md
---

# Review tree: U9 shipped on `feat/review-tree-1204`

## State

- **Hook:** `lib/hooks/useReviewTree.ts` loads the pruned tree one level at a time from `GET /compare/tree`, opens a path through `GET /compare/locate`, keeps a just-decided row until the reviewer moves on, and holds the "show every class" switch and the ghost selection.
- **Rows:** `components/editor/shared/reviewMarkers.tsx` holds the marker vocabulary; `EntityTreeNode.tsx` draws marks, counts, ghosts, the branch menu, and Retry. A node's optional `rowId` lets one class show in two places.
- **Tabs:** `components/editor/shared/ReviewTreePane.tsx` wraps `ClassTree`, `PropertyTree`, and `IndividualList`; outside review each renders as before.
- **Ghost detail:** both layouts pass `useReviewDetailRef(...)` as the class detail panel's `branch`, so a ghost reads from the base ref.

## Open points

- **Pure moves:** the tree contract lists a child only when its subtree has a matching change, and a move's two changes count on the ghost. A class whose only changes are its move therefore shows as a ghost under the old parent and nowhere under the new one. AE2 needs the API to list the moved class at its new parent too.
- **Decision state per row:** the tree endpoint returns matching and undecided counts, so a row shows "N undecided" or "decided". Accepted versus rejected shows per change in the detail pane (U10).
- **Ghosts in the full tree:** behind the switch the tree is the draft's own, so removed and moved-away classes show only in the pruned tree.
- **AI marks:** each loaded level asks the tree endpoint a second time with the origin filter narrowed to AI. A per-node origin flag in the tree response would halve the calls.
- **Branch confirmation:** the dialog states the count but not the branch's name; `confirmationCopy` in `lib/compare/format.ts` would need the label.
- **Unnamed axioms:** the "N changes sit on unnamed axioms" note sits above the tree, not in the bar.

## Merging with U10 (`feat/review-detail-1204`)

- `ReviewModeProvider.tsx` gains `backend`, `viewer`, `treeKind`, and `setTreeKind` on its value; keep both sides' additions.
- Each layout gains two imports, one `classDetailBranch` line, and `branch={classDetailBranch}` on `ClassDetailPanel`. If U10 resolves the ghost ref itself, keep one of the two.
- `ui-tests/review-mode.spec.ts` gains a second test and a `detailReadsFor` map in `stubEditor`.
