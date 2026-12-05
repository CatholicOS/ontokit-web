# Web stream to `dev`: release readiness

Date: 2026-12-04, refreshed 2026-12-05. Scope: `drain/1120-integration` → `dev` in `ontokit-web`,
carried by the branch `release/1120-stream-to-dev-1204`.

## Verdict

**Ready.** On 2026-12-05 this branch took the whole stream through pull
request 103 (`drain/1120-integration` at `fd12f97b`). Every local gate passes
on the code head `ef71e827`; the commits after it change only this file and
a handoff. Conditions:

1. The API stream sits on API `dev` (`b3cd9c7f`). Met on 2026-12-05.
2. Every stream pull request has merged into `drain/1120-integration`, this
   branch has taken them, and the gates ran again on the new head. Met on
   2026-12-05; see "Included pull requests".
3. The required GitHub checks on the pull request pass: `build`, `lint`,
   `test`, `type-check`, `docker-build`, and `scan`.

The stream adds a repaired and redrawn Graph view, a Compare and review List
page, review mode inside Tree and Graph, an orphan dialog for rejected
parents, and a Changes page.

## Included pull requests

| Pull request | Subject |
| --- | --- |
| 93 | Restore the unsaved Source preview; repair five test failures on the diff stream |
| 95 | Load the entity graph from the served route, with honest loading, empty, and error states |
| 96 | Labelled lineage layout, sibling and children switches, designed states |
| 94 | Compare and review page, with review mode in Tree and Graph (carries 97) |
| 99 | Fix a flaky CI test; harden review session identity, URL state, and the seed script |
| 100 | Dim graph changes outside the filters; Exit from a copied link goes to the default branch |
| 102 | Prove properties, individuals, and filtered graph reads against the real API |
| 98 | Ask what happens to children before rejecting their parent |
| 103 | Reader privacy: null-safe web for withheld identities |

The earlier `drain/1120-*` branches (generative UI, diff, bulk expansion,
review fixes) merged into the stream directly, before these pull requests.

## Gates

All ran on the home box on the code head `ef71e827` (the stream merge
`ecb39c71` plus the Semgrep rewrite). The unit suite ran under an 8 GB
memory cap.

| Gate | Command | Result | Exit |
| --- | --- | --- | --- |
| Lint | `npm run lint` | 0 errors, 22 warnings | 0 |
| Types | `npm run type-check` | no errors | 0 |
| Unit and integration | `box-run --max 8G -- npx vitest run --maxWorkers=4` | 426 files, 6,301 tests passed | 0 |
| Browser: Compare, review mode, orphan dialog (fixtures) | `npx playwright test --config playwright.compare.config.ts --trace off` | 31 passed, 3 skipped by design (desktop-only checks on the phone project), 0 failed | 0 |
| Browser: reader privacy (mocked API) | `npx playwright test --config playwright.reader-privacy.config.ts --trace off` | 9 passed | 0 |
| Browser: review mode against the real API | `npx playwright test --config playwright.review-mode.config.ts --trace off` | 27 passed, 2 skipped (the two `test.fixme` open defects below), 0 failed | 0 |
| Signed-out pull request page against the real API | one-off headless script, light and dark | names withheld; no "undefined", "null", or "Unknown"; no page errors | 0 |
| Secrets | `gitleaks git --log-opts="origin/dev..HEAD"` | 126 commits scanned, no leaks found | 0 |
| Machine paths | search the diff against `dev` for home-directory paths | 0 added lines | 0 |

- **Real-API stack:** ontokit-api `dev` at `b3cd9c7f`, its smoke server
  (`ONTOKIT_SMOKE_AUTH_BYPASS=1`), PostgreSQL 17 with pgvector and Redis 7 in
  throwaway containers, migrations at head. The config's global setup seeded
  the class and the properties projects; seven more projects from
  `scripts/seed_compare_review_smoke.py` fed `REVIEW_ORPHAN_PROJECT_IDS`, so
  the seven orphan tests ran rather than skipped.
- **Signed-out pull request page:** the smoke API signs every caller in, so
  the browser held no session and each API request named a user outside the
  project; the API redacts such a reader exactly as it redacts a signed-out
  one. On a public project's pull request with one review and one comment,
  the page showed the bodies, dates, and states, with no author names, IDs,
  or emails. The review and comment bodies stay visible: the API withholds
  identities on pull requests, not their text.
- **Not run locally this pass:** the production build, the hermetic node
  suites, and the Docker image. Actions runs `build`, `e2e-unit`,
  `docker-build`, and `docker-auth-smoke` on the pull request. The bundle
  and image findings below come from the 2026-12-04 pass on `db3ca203`.

### GitHub Actions on the pull request

On head `613e5b49`, `build`, `lint`, `test`, `type-check`, `e2e-unit`,
`docker-build`, and both `docker-auth-smoke` jobs passed. `scan` (Semgrep,
a required check) failed with two blocking findings of one rule,
`detect-non-literal-regexp`, in two browser specs. Pull requests into the
stream branch never ran Semgrep, which runs only for `dev`, so the stream
carried them unseen.

- **Fixed by rewrite:** the stream merge brought a third instance (pull
  request 100's branch-selector lookup). All three sites now find elements
  without building a pattern: the tree-row lookups in
  `ui-tests/review-mode.spec.ts` and `ui-tests/review-mode-real-api.spec.ts`
  match the row's `aria-label` prefix, as `ui-tests/review-orphans.spec.ts`
  already did, and the branch selector is the button holding the draft's
  exact name. No `nosemgrep` mark remains in `ui-tests/`.

## Build and bundle

`next build` (Turbopack) prints no size table, so the numbers below sum the
client JavaScript each route's page entry loads, read from the route's client
reference manifest. Lazy chunks (the Graph canvas, Monaco) load on demand and
sit outside these sums. Both builds used the same lockfile and dependencies.

| Route | `dev` raw / gzip | Stream raw / gzip | Change |
| --- | --- | --- | --- |
| `/projects/[id]/editor` | 1,513 kB / 442 kB | 1,906 kB / 566 kB | +393 kB raw (+26%), +124 kB gzip (+28%) |
| `/projects/[id]` (viewer) | 1,281 kB / 380 kB | 1,617 kB / 488 kB | +336 kB raw (+26%), +109 kB gzip (+29%) |
| `/projects/[id]/compare` | not on `dev` | 638 kB / 211 kB | new |
| `/projects/[id]/changes` | not on `dev` | 510 kB / 168 kB | new |
| All static chunks | 8,368 kB in 162 files | 7,275 kB in 169 files | −1,092 kB (−13%); cause not investigated |

- **Dependencies:** none added. `package.json` changes one script line and
  `package-lock.json` matches `dev`, so no license entry is due. The
  repository keeps no third-party notice file.
- **Editor growth:** review mode loads with the editor entry. Loading it
  only when a review starts would recover most of the increase.
- **Unreachable fixture code:** the in-memory compare backend and its demo
  data ship in one client chunk of about 50 kB. Production code cannot reach
  it (see "Production image"), so it costs bytes, not exposure.

## Production image

The image ran on a loopback port against a disposable ontokit-api at
`drain/1120-diff-generative` (PostgreSQL 17 and Redis 7 in throwaway
containers, a seeded 44-class project with a 48-change draft).

- **Serves:** `/` 200; the editor and Compare pages 200.
- **Editor and Graph:** a headless browser opened the editor, selected the
  root class, and opened the Graph: 27 cards, one call to the graph route, no
  page errors, in light and dark.
- **Compare:** the List showed 48 changes across 20 entities from the real
  API.
- **Demo projects are off:** `isCompareDemoProject` tests
  `process.env.NODE_ENV !== "production"`. The production chunk holds it as
  `function D(e){return!1}`. In the image, `/projects/compare-demo/compare`
  called the real API for that ID and showed no fixture rows.
- **Smoke identity:** no application code reads or sends `X-Smoke-User`.
  The header belongs to the API's local smoke server, which refuses to start
  in a container or a deployment; only one browser spec in `ui-tests/` names
  it. A search of the built `.next` output found no match.
- **Source files in the image (finding, also on `dev`):** Turbopack warns
  that `lib/sitemap.ts` reads a file by a dynamic path, so the standalone
  output traces the whole project. The image therefore carries `ui-tests/`,
  `e2e/`, `docs/`, and `lib/compare/fixture*.ts` as inert files. The server
  does not serve them: requests for five such paths returned 404. `dev`
  shows the same warning. A follow-up should scope that read or mark it
  `turbopackIgnore`, then confirm the sitemap still works.

## Compatibility matrix

"Stream API" means API `dev` after tonight's merge. API `dev` today has the
graph route but no compare or changes routes. API `main` has none of them.

| Feature | Stream API | API `dev` before the merge | API `main` |
| --- | --- | --- | --- |
| Editor Tree and detail pane | Works | Works | Works |
| Graph | Full: lineage, children, siblings, relations | Full | Lineage only. The current route and the legacy route both answer 404, so the Graph builds from class lookups. The focus card and its ancestors draw; the Children switch shows a count but draws no child cards |
| Compare List | Works | Says "Compare is not available on this server" and hides the Review in Tree and Review in Graph links (fixed here) | Same |
| Review mode in Tree and Graph (reached by link) | Works | The review bar says "Could not load review counts" with Retry; the editor underneath keeps working | Same |
| Changes page | Works | "Failed to load changes" with Retry | Same |
| Recent-changes markers in the Tree | Works | The toggle reports its own load error; the Tree is unaffected | Same |

- **Verified by a run:** the Stream API column, and the Graph and Compare
  cells of the older columns. For the older columns the production image ran
  with the browser answering the compare and graph routes with a bare 404, as
  an API without them would.
- **Verified by reading code:** review mode, Changes, and Tree markers
  against older APIs.
- **Owner decision:** the API adds no alias for the old graph route, so the
  web and the API ship together. The web still tries the legacy path after a
  404, which costs one extra request on API `main`.
- **Not fixed:** against API `main` the project header still shows the
  Compare and Changes links, and the Graph's Children switch shows a count
  with nothing drawn. Each lands on an explained error or a partial view,
  not a crash or a blank page.

## Privacy fit

The stream API withholds identity from signed-out readers and non-members:
reviewer `comment` and `user_id` are null, change events carry null `user_id`
and `user_name`, author lists are empty, and
`GET /analytics/changes?author=` answers 403.

- **Changes page (fixed here):** an event with withheld authorship rendered
  "Unknown author", or "Run by Unknown author" for system work. The row now
  omits the author. The event type now allows a null `user_id`. A test
  covers both a human edit and a system run, and asserts the page prints
  none of "undefined", "null", "Unknown author", "Run by", or
  "Participants".
- **Author filter:** with an empty author list the Author group does not
  render. A shared link's `author=` value resolves against that list first,
  so it never reaches the API and cannot draw the 403. The same test asserts
  no request carries `author`.
- **Everywhere else (pull request 103):** the API (its pull request 99)
  also withholds names, IDs, and emails on pull requests, revision history,
  commits, analytics, members, and branches. The web omits the byline when a
  person is withheld, never prints a placeholder, and never treats a withheld
  author as the current user. Entity history no longer says "Unknown".
- **Compare and review:** pull request 98 handles null reviewer fields.

## Accessibility

axe ran through the browser suite on the editor (review off), the Graph
(review off), the review Tree, and the review Graph, in light and dark, on
the desktop layout. The Compare List already had axe coverage in both
schemes. The new test fails on any serious or critical finding.

| View | Light | Dark |
| --- | --- | --- |
| Editor Tree and detail pane, review off | pass after fix | pass |
| Graph, review off | pass after fix | pass after fix |
| Review Tree | pass, one rule exempted | pass, one rule exempted |
| Review Graph | pass | pass |
| Compare List (`main` landmark) | pass | pass |

- **Fixed, Graph cards:** a card showed "Contract" and "1 child" but named
  itself "Contract" (WCAG 2.5.3, label in name; axe rates it serious). Plain
  cards now take their name from their own text. Review cards keep their
  spoken summary.
- **Fixed, Propose Edit button:** emerald-600 text on white measured about
  3.8:1 at 12 px. It now uses emerald-700, about 5.5:1. The button predates
  the stream and shows only when the viewer may propose edits.
- **Fixed, layout button:** it showed "Top-Down" but named itself "Switch to
  left-to-right layout". The name now leads with the visible text.
- **Exempted, review Tree:** axe reports the same rule on a branch row,
  because the row contains its child rows as the ARIA tree pattern requires.
  The test filters that one rule for tree rows and says why.
- **Seen once, not reproduced:** a contrast finding on the Tree toolbar's
  "Collapse" label while the tree loaded. That toolbar matches `dev`. The
  test now waits for the view to settle.
- **Not covered:** phone layouts, and keyboard-only passes beyond the
  existing suite.

### Regression sweep, review off

The full unit and integration suite passes, including the editor, Tree,
detail pane, and Graph tests the stream did not write. With review off the
editor shows no review bar (asserted in the new browser test). Intended Graph
changes: the redrawn lineage layout, sibling and children switches, designed
loading, empty, and error states, and child counts on cards.

## Rollout

Owner's order: back up, migrate, deploy the API, deploy the web.

1. Back up the API database; confirm the backup restores.
2. Run the API migrations (`alembic upgrade head`); the stream adds compare
   decision, ledger, receipt, and change-event tables and indexes.
3. Deploy the API stream image. Check `/health`, then one compare read and
   one changes read on a known project.
4. Deploy this web image. Check the editor, the Graph on a class with
   children, the Compare List, and the Changes page, signed in and signed
   out.

### Rollback

Redeploy the previous web image, then the previous API image if the API is
at fault. The earlier web calls none of the new routes, so it runs against
the new API. The new tables can stay in place; reverse the migrations only
if the API rollback requires it, and only from the backup plan in step 1.

## Branch rules and deploys

- **Classic branch protection on `dev`:** none (the endpoint answers
  "Branch not protected").
- **Ruleset on `dev`:** active, no bypass actors. Changes arrive by pull
  request (0 approvals required; merge, squash, or rebase), no deletion, no
  force-push, and these checks must pass: `build`, `lint`, `test`,
  `type-check`, `docker-build`, `scan`. The checks need not run against the
  latest `dev`.
- **Push to `dev`:** runs the Distribution checks and Semgrep. No workflow
  deploys. The publish jobs run only for `ontokit-web-*` tags, which push
  the image to the container registry. The repository has a `dev-deploy`
  environment with no recorded deployments, and no workflow refers to it.

## Residual risks

- **Graph on API `main`:** lineage only, with a Children count that draws
  nothing. Acceptable while the web and the API ship together.
- **Editor entry size:** up about a quarter. No user-facing budget exists;
  lazy-loading review mode is the follow-up.
- **Source files in the image:** inert but unnecessary; inherited from
  `dev`.
- **Intermittent browser test:** "reviews in the detail pane" timed out
  twice in four full runs, once per layout, while other suites loaded the
  box; it then passed 6 of 6 when repeated alone. It exercises review code
  this branch did not change. Treat one red run as a rerun, two as a defect.
- **Signed-out privacy against a live API:** proven for the pull request
  page with a non-member reader (see "Gates"); a true anonymous call to a
  live API, through real sign-in, remains unproven.
- **Ask AI to revise:** never run against a live model (carried from the
  stream handoff).
- **Graph card names:** a plain card's name now includes its child count
  ("Contract 1 child"). Scripts or tests that look cards up by exact name
  need the new form.

## Fixes made on this branch

- `components/changes/ChangeRow.tsx`, `lib/api/changes.ts`: omit withheld
  authorship; allow a null `user_id`.
- `app/projects/[id]/compare/page.tsx`: explain an API without Compare; hide
  the review links in that state.
- `components/graph/OntologyNode.tsx`, `components/graph/OntologyGraph.tsx`:
  label-in-name fixes.
- `components/editor/ClassDetailPanel.tsx`: Propose Edit text contrast.
- `ui-tests/review-mode.spec.ts`: axe sweep in light and dark; the sibling
  card lookup accepts a child count.
- Stream merge (`ecb39c71`): kept the stream's null-returning
  `changeAuthorLabel` (same output as this branch's version, which it
  replaces); a graph card's name keeps both the child count (this branch)
  and the filter note (the stream); the spec keeps both the axe sweep and
  the owner-decision tests.
- `ui-tests/review-mode.spec.ts`, `ui-tests/review-mode-real-api.spec.ts`:
  element lookups without built regular expressions (Semgrep).
- Tests: `__tests__/app/project-changes.integration.test.tsx`,
  `__tests__/app/project-compare.integration.test.tsx`,
  `__tests__/lib/api/changes.test.ts`,
  `__tests__/components/graph/OntologyNode.test.tsx`.

### New and changed interface text

- "Compare is not available on this server"
- "This server runs an API release without Compare. Update the API, then
  retry."
- Layout button name: "Top-Down. Switch to left-to-right layout" and
  "Left-Right. Switch to top-to-bottom layout"
