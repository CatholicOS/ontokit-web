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

## Remaining

1. Review and merge the pull request into `drain/1120-integration` (the
   orchestrator runs a separate review first).
2. The `test` job in Actions failed twice on the pull request. Its JUnit
   reporter hides the failing test name. Locally the plain unit run passes;
   under coverage load, one existing focus test in
   `__tests__/app/editor-actions.integration.test.tsx` fails and passes alone.
3. When the API's cascade contract lands, confirm what `cascade.changes` counts.

## Real-API check

`ui-tests/review-orphans-real-api.spec.ts` runs in
`playwright.review-mode.config.ts` against the ontokit-api smoke server. Seed
three projects with the API's `scripts/seed_compare_review_smoke.py` and pass
their ids in `REVIEW_ORPHAN_PROJECT_IDS`; without them the tests skip.

## Known simplifications

- The fixture reports orphans only when a parent class is rejected; the API
  also reports a class whose own last parent link is rejected.
- `cascade.changes` is read as the extra changes beyond `will_change`; confirm
  against the API contract once it lands.
