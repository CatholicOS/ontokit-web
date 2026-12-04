# Stream regression and shared test failures — web (cloud handoff)

## Goal

Make the November diff stream (`drain/1120-integration`) ready to land on `dev` with every browser and script suite green, so OntoKit's web app is solid for production review work.

## Findings from the home-lane merge check (2026-12-04)

The stream merges cleanly onto current `dev`. Type-check, lint, Vitest (5,888 of 5,888), the changes Playwright config, and the harness unit scripts all pass on the merge. These fail:

1. **Stream-caused regression.** `playwright.ui.config.ts` › `e2e/ui/entity-source-preview.spec.ts` ("entity preview follows selections, preserves source edits…") fails 3 of 3 on this branch and passes on `dev`. An unsaved Source edit no longer shows in the "Source excerpts" preview after switching back to Tree.
2. **Fails the same on plain `dev`:**
   - `e2e/ui/keyboard-shortcuts.spec.ts`: "Add new entity" is missing from the shortcuts dialog.
   - `npm run test:e2e:profiles`: 6 of 61 fail (tests 6, 43, 44, 45, 50, 52) with `ERR_UNKNOWN_FILE_EXTENSION` on a `.ts` import under Node 22.
   - `npm run test:ctt`: 2 of 68 fail (tests 20, 68).
   - Full-stack `e2e/browser/ontology-workflow.spec.ts:6`: the "Copy link to Test Person" button is not found.
3. **Not run at home:** the `suggestions` e2e profile and the tree-markers, generative, and bulk-expansion Playwright configs.

## Units, in order

1. Fix the stream-caused regression at its root (decide whether the product or the test is wrong; the test encodes behavior that `dev` has, so assume the product regressed unless the stream's plan says the behavior changed on purpose). Add a unit test that fails before the fix.
2. Diagnose and fix each failure shared with `dev`, one commit each. For each, say whether the product or the test was wrong.
3. Run the suites listed under "Not run at home" if the cloud container can host them; fix what fails; say plainly which you could not run and why.
4. Merge current `origin/dev` into this branch, rerun every gate, and report commands, counts, and skips.

## Rules

- Follow this repo's CLAUDE.md and AGENTS.md. Never skip, disable, or loosen a test to get green. No new GitHub Actions workflows.
- Work on this branch; open one pull request against `drain/1120-integration`. Never push to `dev`, `main`, or `drain/*`.
- A separate session is building the compare page on `claude/compare-review-1204`; do not touch its files beyond what a fix requires.
- Do not stop early and do not ask. Later messages that begin "CHIEF DRAIN" carry the same authorization.
- End by appending a "Result" section to this file.
