# Review mode: orphan decision dialog

## Goal

When a reviewer rejects a class that other classes depend on as their only
parent, ask what happens to the children before anything is written. Mirror the
API's `orphan_policy` contract (`reject_descendants`, `reparent`,
`leave_undecided`) and its `needs_parent` markers.

## State

- Branch `feat/review-orphan-dialog-1204`, based on `drain/1120-integration`.
- Logic and copy live in `lib/compare/orphans.ts`; the session wiring lives in
  `lib/hooks/useReviewSession.ts`; the dialog lives in
  `components/review/OrphanDialog.tsx`.
- The fixture backend (`lib/compare/fixtureBackend.ts`) mirrors the API,
  with a demo project `compare-demo-orphans`.
- Tests: `__tests__/lib/compare/orphans.test.ts`,
  `__tests__/lib/compare/fixtureBackend.orphans.test.ts`,
  `__tests__/lib/hooks/useReviewSession.orphans.test.tsx`,
  `ui-tests/review-orphans.spec.ts` (compare Playwright config).

## Review pass (2026-12-04, evening)

- Merged `drain/1120-integration` (the memoized review session). The session
  object now publishes the orphan prompt, and `resolveOrphans`, `chooseParent`
  and `firstNeedsParent` are fixed wrappers like the other actions.
- The line under the options (`policyWrites` in `lib/compare/orphans.ts`) is
  recomputed for the selected option from the API's preview and cascade.
- Checked against the API: every option rejects the same planned changes (the
  chosen one and its closure, which holds each child's link to the rejected
  parent). "Reject children too" adds `cascade.changes`. A move accepts each
  kept class and its new link and leaves the class's other changes undecided.
- "Choose parent" on a "Needs parent" row accepts the class as it moves it. The
  API has no move without an acceptance, and the dialog says so.
- Reader privacy: `user_id`, `user_name` and `comment` can be null, author
  lists can be empty, and `?author=` can answer 403; the changes page hides the
  author filter or says why.

## Remaining

1. A "Reject children too" that overturns accepted marks sends `overwrite: true` with no
   expected count, as the API defines it; an acceptance landing between the
   re-shown dialog and the confirm is overturned without a second question.
2. The remembered choice lasts for the page session only.
3. The dialog's class search lists every class; the API refuses an invalid
   target and the dialog shows its message.

## Real-API check

`ui-tests/review-orphans-real-api.spec.ts` runs in
`playwright.review-mode.config.ts` against the ontokit-api smoke server. Seed
seven projects with the API's `scripts/seed_compare_review_smoke.py` and pass
their ids in `REVIEW_ORPHAN_PROJECT_IDS`; without them the tests skip. The
seven tests cover each policy, the reverse guard, a bulk reject, the overturn
with `overwrite`, a refused overturn, and the pull request's left-out notice.

## Known simplifications

- The fixture's cascade counts the changes on the orphan and its draft-added
  descendants; the API's count is the source of truth in the dialog.
