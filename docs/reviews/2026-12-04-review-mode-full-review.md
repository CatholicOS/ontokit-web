# Review mode: full pre-merge review

- **Date:** 2026-12-04
- **Scope:** PR #97, `feat/review-mode-1204` into `claude/compare-review-1204-reviewed`, reviewed as a whole: review bar, URL state, pruned review tree, inline detail-pane changes, graph diff overlay, the fixture backend, and the real-API browser spec.
- **Reviewed head:** `1799ec99`. **Head after fixes:** `cf2f311f` (this document lands in the commit after it).
- **Contract:** `docs/api/compare-review-tree-contract.md` on ontokit-api `drain/1120-diff-generative` (`e85ad4fc`).
- **Verdict:** no P1. Ten P2 defects found, all fixed with tests. P3 items listed below stay open.

## Findings fixed (P2)

1. **Review changed the member's saved branch.** Entering review moved the branch selector through `switchBranch`, which wrote the draft branch to session storage and to the server's branch preference. A reviewer who closed the tab mid-review opened the editor on the AI draft next time, with normal editing on. Review now moves the tab only (`switchBranch(name, { persist: false })`); Exit restores the tab the same way. Decision: review leaves the saved preference untouched.
2. **Graph links sometimes never drew.** React Flow drops a node's measured handles whenever its node object is replaced and draws no edge to a node without them. Review rebuilds the nodes twice in quick succession, and the second rebuild could land before the first measurement rendered. The fixture browser test showed cards with no links in 4 of 14 runs at the reviewed head. The layout already fixes every card's size, so each node now states its handles; 16 of 16 runs draw the links. The same panel draws the plain Graph view, which gains the same protection.
3. **Previous and Next reported the end for a change the draft no longer holds.** The API answers an unknown anchor with nothing. The resume point in local storage and any shared link can name a replaced change, so J announced "No more undecided changes" on a draft full of them. Previous and Next now start from the edge when the anchor is not the change on screen. The fixture hid this by restarting from the top; it now follows the contract.
4. **The bar lost changes whose decision went stale.** The API leaves stale and superseded marks out of `by_decision`. The bar summed the buckets, so its total shrank and "Every change is decided" could show while decisions waited for renewal. Open decisions now come from `total_changes`. The fixture counted stale marks under their decision; it now omits them, and the List page test that relied on the old count was corrected.
5. **Revise always announced a lost decision.** The API always returns `supersedes` and sets `decision` to null when no mark fell. The client tested the object, so every revise said "Your earlier decision no longer counts". It now reads the decision. The type and the fixture follow the contract.
6. **The fixture's subtree filter dropped a move at its new place.** The contract matches a move's parent changes when the moved entity is in scope. The fixture matched them only under the old parent, and a test asserted that. A branch-level preview or bulk accept therefore covered different changes in tests than in production.
7. **A change row pulled focus out of the tree.** After any Previous or Next, a row that mounted again as the current change took focus, so returning to a class from the tree moved focus into the detail pane. The provider now records which step was answered.
8. **The phone sheet did not hold focus.** The open sheet sits over a scrim, and Tab left it for controls hidden behind the scrim. Tab now wraps inside the open sheet; Escape and the handle close it as before.
9. **"Needs renewal" was unreadable on hover in the dark theme** (light amber text on a light amber background). It now has a dark hover colour.
10. **Every decision re-read every parent change.** The move counts page through all parent changes (up to 20 requests of 500), and each decision invalidated them. Only a decision on a parent change, or one with a closure, can alter them; other single decisions now leave them cached. See the residual item on move-heavy drafts.

Also corrected: the filter dialog said filters apply to the Graph, which marks every change on the classes it draws; and the real-API recipe now names the `ONTOKIT_SMOKE_AUTH_BYPASS=1` flag the smoke server requires.

## Checked and found sound

- **URL state and Exit:** the provider builds each URL from the last one it wrote, Exit sets a guard before it restores the branch, and the editor's own branch handler returns early when the branch already matches. The fixture and real-API browser specs both exercise entry, view switches, and Exit.
- **Cache refresh:** the bar summary, renewal count, tree levels, individuals list, graph changes, entity changes, and the List page all sit under one `diff` query key that every write invalidates. The class detail refetches when the head commit changes.
- **Writes:** one write at a time per session; a late answer for another pair is dropped; bulk writes always preview and never write twice; `count_mismatch`, `closure_rejected`, and moved refs lead to a fresh counted confirmation; `change_superseded` offers the newer proposal; a failed bulk write reports how far it got and offers a retry. Confirmation dialogs disable their buttons while a write runs, including Create pull request.
- **Outside review:** every review surface reads a context that is null outside review; the tree, detail panels, graph, and layouts fall through to their earlier code paths. Ordinary editing props are forced off only while the URL holds a review.
- **Permissions:** client role checks only hide controls; every write goes to the API, which decides. A read-only member can open a review link and reads it without controls.
- **Security:** no `dangerouslySetInnerHTML`; IRIs, labels, and AI text render as text; the only new link is an internal route; storage holds a change ID and a branch name; the demo backend is off in production builds; the real-API recipe adds no flag to the web app, answers the session in the browser only, and refuses a non-loopback API.
- **Accessibility:** controls reach by keyboard, shortcuts stand down while typing or in a dialog, dialogs are Radix dialogs, markers and graph nodes carry words as well as colour, announcements cover step, decide, bulk, undo, pull request, and Exit, and new motion respects reduced motion.
- **Scale:** tree levels load one parent at a time; the graph reads changes only for the classes it draws, 50 per request; the individuals list stops at 500 with a notice; counts come from the API's summary.

## Open (P3)

- **Move-heavy drafts:** a decision on a parent change still pages through all parent changes, and past 10,000 the move adjustment stops silently. The API should return decision-unit counts in `summary`.
- **Render cost:** the session object and context value are new on every provider render, so tree rows re-render on each step. Tree levels are unpaginated and unvirtualized, as in the ordinary tree.
- **Graph and filters:** the graph overlay ignores the filters; only the copy was corrected.
- **Exit from a copied link:** a link that already carries `branch=<draft>` stores no earlier branch, so Exit leaves the editor on the draft branch.
- **Branch selector in review:** a manual branch switch is pulled back to the draft.
- **Current change:** the current item is held beside the URL's `change`; a hand-edited URL takes effect when a row syncs.
- **Fixture gaps:** default bulk scope includes stale decided marks; `will_overwrite` leaves out stale marks and closure; no `change_superseded` or move-partner `count_mismatch` refusals; a cursor reused under another scope answers 422 where the contract lists 409; `summary.needs_renewal` is missing (the client counts renewal with its own request).
- **Seed script:** `ui-tests/real-api/seed_review_project.py` writes to whatever `DATABASE_URL` names; it should refuse a non-local host.
- **Newer proposal:** the jump falls back to the first 500 changes.
- **API smoke server:** on `drain/1120-diff-generative` the script declares `Request` inside a function under postponed annotations, so FastAPI treats it as a query parameter and every request answers 422. The real-API run below used a local one-line patch (import at module scope). That fix belongs in ontokit-api.

## Residual risks

- Ask AI to revise has not run against a live model.
- The real-API spec covers classes only; properties and individuals rest on fixture tests.
- The List view counts changes while the bar counts decisions.
- The unit and fixture browser tests inherit any remaining fixture divergence from the API.
- One unit test fails intermittently in GitHub Actions and is not yet identified (see Gates). Printing failures in the CI log needs a workflow change, which this review did not make.

## Gates on `cf2f311f`

| Gate | Result |
| --- | --- |
| `npm run lint` | exit 0; 0 errors, 22 warnings, none in touched files |
| `npm run type-check` | exit 0 |
| `npx vitest run --maxWorkers=4` (8G cap) | exit 0; 416 files, 6,153 tests passed |
| `npx playwright test --config playwright.compare.config.ts --trace off` | exit 0; 13 passed, 1 skipped |
| `playwright.review-mode.config.ts` against ontokit-api `e85ad4fc` | exit 0; 10 passed (run on `36090183`, before the graph and copy commits) |
| `gitleaks git` over the branch range | no leaks |

GitHub Actions (public repository, so it counts as added evidence): the `test` job is intermittent on this branch. It failed on the reviewed head `1799ec99`, on `cf2f311f`, and on `fa15e617`, and passed on `36090183` and on `86d1dca5`; the last three hold the same code. Every other job passed on all five. The job reports through JUnit, and its log does not name the failing test. Six full local runs of the unit suite passed: four on Node 22, one on Node 22 with coverage, and one on Node 24 with coverage pinned to four cores, as CI runs it. No test runs near its time limit locally. The failing test is not identified; it first failed before any change from this review. Beyond the local gates, Actions runs the unit suite with coverage on Node 24, `next build`, the `e2e-unit` suite, a Docker build, and two Docker sign-in smoke runs.

## Hardening follow-up (2026-12-04)

- **Flaky CI test named.** The `test` job's failing test is `Compare page > restarts at page one when the next page cursor belongs to a moved ref` in `__tests__/app/project-compare.integration.test.tsx`. The job log hides it because the JUnit reporter writes failures to a file, and the four failed logs hold only the same stderr as the passing ones. Pinning the unit suite to two cores with coverage on and `CI=1` reproduced it on the first run: `Test timed out in 5000ms` (the test took 5.6 s; its neighbours in the file took 3 to 4.7 s). The file holds 35 page-level tests that render 100-row pages, so any of them can cross the 5 s default on a slow runner. Fix: `testTimeout: 20_000` in `vitest.config.ts`. The evidence shows slowness, not a hang: every other test in the run passed, and no run produced an unhandled error.
- **Closed from the open list:** the seed script refuses a `DATABASE_URL` that is not a loopback host; the review session and the context value keep one identity across renders that change nothing they show (render-count test); the current change follows the URL's `change` key, so a hand-edited link drops it at once; the fixture now answers 409 for a cursor reused under other filters and sends `summary.needs_renewal`, which the session reads before it falls back to its own request.
- **Still open (fixture gaps):** default bulk scope with stale decided marks; `will_overwrite` leaving out stale marks and closure; no `change_superseded` refusal; no move-partner `count_mismatch`.
- **Left to the owner:** whether the graph overlay honours filters; Exit from a copied link; the branch selector during review.
