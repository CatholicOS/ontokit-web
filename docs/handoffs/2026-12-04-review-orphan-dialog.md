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

1. Unit tests for the optional `cascade` / `overwrite` fields.
2. Dark-scheme screenshots; real-API pass for `reject_descendants` and `reparent`.
3. Gates: lint, type-check, vitest, compare Playwright config, gitleaks.
4. Merge `drain/1120-integration`, push, open the pull request. Do not merge it.

## Known simplifications

- The fixture reports orphans only when a parent class is rejected; the API
  also reports a class whose own last parent link is rejected.
- `cascade.changes` is read as the extra changes beyond `will_change`; confirm
  against the API contract once it lands.
