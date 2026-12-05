---
session: "d7ae53ae-0ebf-5f2d-a420-b5df7d135cd4"
written_at: "2026-12-05T14:15:40.842Z"
head: "ef71e827fecdf052936a18e1a56a8c7eeb8318fe"
worktree: "ontokit-web-dev-ready-1204"
branch: "release/1120-stream-to-dev-1204"
---
# Drain status: web stream released to `dev`

Date: 2026-12-05. Release pull request 101 carries `drain/1120-integration`
(through pull request 103, `fd12f97b`) to `dev` by the branch
`release/1120-stream-to-dev-1204`. The readiness review with the full gate
detail, compatibility matrix, and rollout lives in
`docs/reviews/2026-12-04-web-stream-to-dev-readiness.md`.

## What lands on `dev`

| Pull request | What it brings |
| --- | --- |
| 93 | Restores the unsaved Source preview; repairs five test failures on the diff stream |
| 95 | Graph view loads from the served route, with honest loading, empty, and error states |
| 96 | Graph view rebuild: labelled lineage layout, sibling and children switches, designed states |
| 94 | Compare and review List page, with review mode in Tree and Graph (carries 97) |
| 99 | Hardening: a flaky CI test, review session identity, URL state, and the seed script |
| 100 | The graph dims changes the filters exclude; Exit from a copied link goes to the default branch |
| 102 | Properties and individuals proven against the real API, with the filtered graph reads |
| 98 | Orphan dialog: asks what happens to the children before rejecting their parent |
| 103 | Reader privacy: null-safe web for withheld identities |

- **Release branch fixes:** withheld authorship on the Changes page, an
  explained Compare page on an API without Compare, Graph label-in-name fixes,
  Propose Edit contrast, an axe sweep, and Semgrep-clean browser specs.
- **Nothing deployed.** A push to `dev` runs checks only; no workflow
  deploys from it. `main` and production stay untouched; a production
  release is the owner's separate step.

## Owner decisions, 4 and 5 December 2026

- **Signed-out readers** see changes and their accept and reject state, but
  no reviewer comments, user IDs, author names, or emails. The API (its pull
  request 99, on API `dev`) withholds them; pull requests 98 and 103 make the
  web omit them cleanly.
- **Graph with filters on:** changes the filters exclude stay drawn and dim,
  and say "outside filters" in words (`ui-tests/review-mode.spec.ts`,
  `ui-tests/review-mode-real-api-graph-filters.spec.ts`).
- **Exit from a copied link** that names the draft as its branch goes to the
  project's default branch, and never saves the draft as the member's branch.
- **Rejecting a parent** asks what happens to the children: reject them too
  ("Reject children too"), move them to another parent ("Keep and move
  under…"), or leave them undecided ("Decide later").
- **Rollout order:** back up, migrate at low traffic, deploy the API, then
  deploy the web. Roll back by redeploying the previous images.
- **Pull request text for outsiders (5 December):** on public projects, pull
  request review and comment text stays visible to readers outside the
  project, with the names withheld. This is intended: the text gives people
  and agents the context of a change.
- **User search (5 December):** only a project's owner, admins, or a
  superadmin may search people to add. Resolved by API pull request 103 and
  web pull request 106: the web sends `project_id`, the API answers anyone
  else with 403, and the add-member field then says "Only project admins can
  search for people to add."

## Evidence on the release head

Code head `ef71e827`; later commits change only documents.

| Gate | Command | Result | Exit |
| --- | --- | --- | --- |
| Lint | `npm run lint` | 0 errors, 22 warnings | 0 |
| Types | `npm run type-check` | no errors | 0 |
| Unit and integration | `box-run --max 8G -- npx vitest run --maxWorkers=4` | 426 files, 6,301 tests passed | 0 |
| Browser, fixtures | `npx playwright test --config playwright.compare.config.ts --trace off` | 31 passed, 3 skipped by design | 0 |
| Browser, reader privacy | `npx playwright test --config playwright.reader-privacy.config.ts --trace off` | 9 passed | 0 |
| Browser, real API | `npx playwright test --config playwright.review-mode.config.ts --trace off` against API `dev` `b3cd9c7f`, PostgreSQL 17 with pgvector, Redis 7 | 27 passed, 2 skipped (the two `test.fixme` defects below) | 0 |
| Signed-out pull request page, real API | headless browser with no session; the API answering as a non-member | names, IDs, and emails withheld; no "undefined", "null", or "Unknown"; no page errors; light and dark | 0 |
| Secrets | `gitleaks git --log-opts="origin/dev..HEAD"` | no leaks found | 0 |
| Machine paths | search the diff against `dev` for home-directory paths | none | 0 |

The required GitHub checks on pull request 101 (`build`, `lint`, `test`,
`type-check`, `docker-build`, `scan`) are recorded on the pull request.

## Open defects

- **Removal closure:** accepting a removed entity accepts its declaration
  alone and leaves its other statements undecided, so a pull request can
  keep a label or range whose declaration is gone. The closure lives in the
  API; it needs an API change. A `test.fixme` in
  `ui-tests/review-mode-real-api-properties.spec.ts` holds it.
- **Move count:** accepting a single move from the detail pane asks "Accept 2
  changes?", while the tree and the bar count one decision. The fix belongs in
  `confirmationCopy` and the single-decision path of
  `lib/hooks/useReviewSession.ts`. Also a `test.fixme`.
- **Bulk overturns:** a batch cannot confirm overturning earlier accepts; the
  bulk route answers 422 to a cascade overwrite. The orphan dialog disables
  "Reject children too" for such a batch and says why.
- **Overwrite race:** when "Reject children too" overturns accepts, the
  re-shown dialog's confirm sends `overwrite: true`; an acceptance landing
  between the re-shown dialog and that confirm is overturned without another
  question.
- **Editor bundle:** the editor entry grew about 26% (measured on 4 December,
  not re-measured). Lazy-loading the review code would recover most of it.
- **Header links:** the project page shows Compare and Changes links
  unconditionally, so against an API without those routes (API `main` today)
  they lead to an explained error page.
- **Image source tree:** the production image carries inert source files
  (`ui-tests/`, `e2e/`, `docs/`) because a dynamic file read in
  `lib/sitemap.ts` widens the standalone trace. The server does not serve
  them. `dev` has the same issue.
- **Phone graph:** the editor's header rows leave the graph canvas about a
  third of a phone screen. The earlier note that phone cards clip is not
  borne out by the specs; the cramped canvas is the documented gap.

## Not proven

- **Ask AI to revise** against a live model.
- **Real sign-in** through the identity provider; every browser run used a
  supplied session or none.
- **A production build in a deployed environment.** This pass did not build
  the production image locally; Actions builds it on the pull request.
- **A true anonymous call to a live API:** the smoke API signs every caller
  in, so the signed-out run modelled a non-member reader.
- **Phone and keyboard-only passes** beyond the existing specs.

## Next steps

- **Near term:** move-count wording ("Accept 1 change?"), lazy-load the
  review code in the editor, and close removals with the API.
- **Next work session, 10 and 11 December:** real sign-in end to end, live
  Ask AI to revise, the production release in the rollout order above, and
  phone layout polish.
