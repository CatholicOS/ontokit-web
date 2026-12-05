# Compare and review page adversarial review

Reviewed the original web change at `55bf1382` against the local
`origin/drain/1120-integration` ref and the owner's December 4 handoff.
The sibling API received fixes during the review. The contract below is
based on its ending revision, listed in Verification. All fixes are
local commits on `review/compare-page-1204`.

## Contract mismatches

Paths in the table are relative to `/api/v1/projects/{project_id}`.
API paths in the evidence are relative to the sibling repository’s `ontokit/` directory. Web finding lines refer to the original web revision. The separately
maintained [wire contract](../api/compare-review-contract.md) describes the
current client.

| Surface | Original web client and fixture | Real API and resulting change |
| --- | --- | --- |
| Compare read and authentication | The method, prefix, named refs, repeated filters, and optional bearer header already matched. Anonymous queries could race session hydration and share a cache with authenticated reads. Mutation controls appeared for viewers. | `GET /compare` takes a project UUID, optional authentication, and project access. Decision and apply writes and draft intake require an authenticated owner, admin, or editor. Disabled-auth mode permits reads and rejects these writes. Reads wait for session resolution and the compare cache is scoped by account. Review controls follow the real project role. API `routes/compare.py:133`, `:195`, `:259`, `routes/drafts.py:132`, `core/auth.py:289`. |
| Compare queries and enums | No axiom change types or `pending` filter. Entity type was limited to three values. The language regex rejected valid filter text. Cursors allowed up to 4,096 characters. | The API adds `axiom_added` and `axiom_removed`. The origins still match. Decision filters distinguish `pending` from `undecided`. Entity type and language are strings up to 64 characters with no NUL on the compare GET. The UI offers the six emitted OWL entity types. The API lowercases languages and allows up to 50 values where applicable, three origins and four decisions. Refs are nonempty up to 255 characters with no NUL. Compare cursors permit 512 characters. Default and maximum page sizes were already 100 and 500. API `schemas/compare.py:9`, `:102`, `routes/compare.py:68`, `:195`, `services/compare_service.py:54`. |
| Summary and rows | `matching_count`, scalar before/after values, nullable property, nullable entity label, a three-value entity type, flat decision and string `edited_value`, no dependency. Zero-valued decision keys were always populated in the fixture. | Filtered `total` and whole-compare summary with sparse decision counts. Values carry `kind`, `value`, `language`, and `datatype`. `property` is a string, empty on anonymous axioms. Entity label is a string and type is nullable. Items carry nullable `depends_on` and a nested mark with the edited RDF value, comment, reviewer, timestamp, and stale flag. The view handles nulls and zero counts. API `schemas/compare.py:31`, `:69`, `:80`, `:106`. |
| Single decisions and stored marks | `PUT /compare/decisions` sent `marks`, allowed null/reset and standalone edits, and expected `by_decision` and `previous`. There was no stored-marks client. Fixture IDs could contain nonhex prefixes. | PUT takes `decisions` with 1–500 entries, hex change IDs, nonnull `accepted`, `rejected`, or `pending`, optional comment, and nullable text edit limited to 10,000 characters. Edits are accepted literal changes and the API validates the replacement against its RDF datatype. Both ref SHAs are required. Writes return `{ updated }` and the page re-reads results. `GET /compare/decisions` takes the refs and keyset `cursor` and `limit`, returns nullable `next_cursor` and marks with SHAs and stale/orphaned flags. API `schemas/compare.py:119`, `:155`, `routes/compare.py:345`, `:389`. |
| Bulk decisions | `POST /compare/decisions/by-filter` returned an `affected` count, new tallies, and prior marks in the fixture. The fixture skipped existing identical decisions and kept edits. | `POST /compare/decisions/bulk` takes refs and SHAs, a filter object, a nonnull decision, and optional comment. `{ updated }` counts upserted matches, including existing marks. Bulk replaces prior edited text and comments. The UI warns and uses a bounded snapshot for undo. API `schemas/compare.py:141`, `routes/compare.py:368`, `services/compare_decision_service.py:129`. |
| Apply | `POST /compare/pull-request` expected `pr_number`, `accepted_count`, and `branch`. The fixture could succeed without dependency checks. | `POST /compare/apply` returns 201 with `pull_request_number`, `pull_request_id`, `applied`, `commit_sha`, and `branch`. Optional title and description limits are 500 and 20,000 characters. Apply needs a Turtle project, a base branch, and fresh accepted changes, including required entity additions. It opens a PR into the base branch. API `schemas/compare.py:183`, `routes/compare.py:464`. |
| Draft intake and AI revising | No draft intake client. The live client called a fixture-only `POST /compare/revisions`. | `POST /drafts` accepts multipart `file` and optional `name`, `base`, and `model`. Their character limits are 80, 255, and 255. The API defaults the base to the project's default branch and returns 201 with branch, base and SHAs, batch and statement/change counts, and an API-relative `compare_url`. The typed upload uses browser multipart headers. Live projects review committed proposals. The interactive revise loop is a demo capability. API `routes/drafts.py:42`, `:128`, `schemas/compare.py:91`. |
| Errors and paging | A fake `COMPARE_HEAD_MOVED` code, 409 conflated with all apply conflicts, fixture offsets independent of filters or SHAs, and no reload from a stale cursor. | A moved-ref write uses 409 with `detail.message`, `base_sha`, and `head_sha`. A stale cursor uses a description string, including when membership changes under decision/origin filtering. An invalid cursor or decision and incompatible apply input use 422. Apply can return a different 409 for stale decisions, concurrent decision changes, or an apply conflict. Missing dependencies return 422 with `missing_entity_changes`. The client uses the provided explanation, restarts expired pages at page one, and lets PR errors stay in the PR form. API `routes/compare.py:235`, `:259`, `:478`, `services/compare_service.py:605`. |
| Other failures and branch refs | The branch endpoint and bearer forwarding already matched. Most action failures were covered only by a generic mocked request. The initial web page had no response-size recovery. | Reads report missing history/refs/file (404), parser or malformed input problems (422), and oversized comparison (413), including RDF sources over 50 MiB, more than 250,000 changes, or serialized pages over 8 MiB. Response-size errors offer a smaller page. Project access produces 401 or 403 where applicable. Intake also reports oversized requests/files (413), unsupported media (415), rate limit (429), and metering or persistence failure (503). Apply branch creation can report 503. Existing bearer and branch behavior was retained. API `routes/compare.py:133`, `routes/drafts.py:145`. |

## Findings by priority

| Priority | Evidence from the original web change | Fix or disposition |
| --- | --- | --- |
| P1 | `lib/api/compare.ts:46`, `:254`; `app/projects/[id]/compare/page.tsx:415`. A live compare crashed on the missing `matching_count` even before a reviewer could reach the incompatible write paths. | Matched the real RDF/decision/summary shape, paths, multipart request and response fields. Replaced permissive mocks with wire assertions. `f00dc6de`, `0d28b2db`. |
| P1 | `app/projects/[id]/compare/page.tsx:229`; `lib/hooks/useCompare.ts:15`. An older acceptance could feed a PR on a changed draft, and every 409 looked like a moved head. | Mark stale rows, allow reaffirming them, preserve domain-specific apply errors, and exercise the API's current rejection of stale marks in the fixture. `2e93ac0e`, `88e4936c`. |
| P2 | `app/projects/[id]/compare/page.tsx:245`, `:491`; `lib/compare/fixtureBackend.ts:105`. Reload reused expired cursors and an offset could skip changes after filtered membership moved. | Restart at page one on stale cursor recovery and after decision-filter mutations. Keep range/status honest during placeholder reads. Added stale-cursor, decision-membership, and fresh-cache persistence tests. `2e93ac0e`, `21a56785`, `88e4936c`. |
| P2 | `components/compare/CompareControls.tsx:190`. A bulk confirmation kept its state across filter changes, allowing a reviewer to confirm a new target through a dialog opened for the old one. | Key the confirmation by filter and snapshot. Require a fresh confirmation on scope change. `21a56785`. |
| P2 | `app/projects/[id]/compare/page.tsx:197`, `:229`. Undo assumed an unavailable API receipt. Late results, including PR links, could appear on another ref pair. Undo could overwrite a newer mark. | Recover prior marks from the viewed snapshot, verify stored marks before undo, keep entries scoped to their commit pair, and ignore late action feedback after navigation. Single-change undo verifies one keyset row. `f00dc6de`, `e1483775`, `05749f23`, `0d28b2db`. |
| P2 | `lib/hooks/useCompare.ts:18`; `app/projects/[id]/compare/page.tsx:380`. Reads started before auth resolved, shared cache entries across accounts, and exposed write actions to readers. | Gate reads during session hydration, partition caches, and show read-only context when the authenticated role cannot review. `f6680389`. |
| P2 | `app/projects/[id]/compare/page.tsx:268`; `components/compare/CompareChangeRow.tsx:151`. Row shortcuts stole keys from controls and keyboard reopening could reuse canceled text. Full IRIs required pointer hover. Long RTL text had no direction/language isolation. | Limit shortcuts to the focused row, reset keyboard and button edits through a shared path, and add keyboard disclosure and bidirectional RDF rendering. `6a259e7f`, `0e898dcc`, `a1873677`. |
| P2 | `app/projects/[id]/compare/page.tsx:368`. A failed background read could leave stale rows and unresponsive controls with no visible reason or retry. A server response cap could strand both a page and its bulk action. | Show a refresh error with retry, disable writes while the current page is stale, and offer a smaller page on the server's response-size error. A bulk write can proceed without its undo snapshot when the optional snapshot is too large. `a61dcbf4`, `d8c779c2`. |
| P2 | `lib/api/compare.ts:33`; `components/compare/CompareControls.tsx:150`. Three emitted property types were absent from the filter controls. | Add object, datatype, and annotation property filters. `f08a7d03`. |
| P2 | API `routes/compare.py:202`, `:354`; web `lib/api/compare.ts:100`. Predicate-level bulk scope, such as all `rdfs:seeAlso` changes, is absent from the API filter schema. | Open. The active change-type, language, origin, entity-type, and decision filters are supported. Accurate predicate-wide bulk review requires an API filter before the UI can use one. |
| P2 | API `schemas/compare.py:119`, `routes/compare.py:345`. Undo has no compare-and-set condition on the old marks. A concurrent edit between the verification read and the write can race it. | Mitigated in the web with preflight validation. A reliable atomic undo needs a server-side expected-mark revision or a transactional undo receipt. Bulk verification can require multiple bounded decision pages. Undo cannot restore true mark absence and uses `pending` instead. |
| P3 | `app/projects/[id]/compare/page.tsx:491`. The page holds at most 100 rows at once, but moving across 500 pages is sequential. The fixture builds its 50,000 synthetic records in memory. | Server fetches stay cursor-bounded and the app re-renders a single page. Kept the pager and original grouping. Jump-to-entity and persistent page position were considered and deferred. Fixture scale and page transitions are tested. |
| P3 | `components/compare/CompareControls.tsx:295`; `lib/compare/fixtureBackend.ts:19`. The demo resets on hard reload, the live upload client has no intake form here, and the page presents the finished PR link for the active pair. | Live marks are durable and read back after reload. Demo persistence, an upload form, and a richer post-creation review workflow were considered and deferred. The demo does not simulate every RDF datatype validator. |

## First click-through

- The filter chips show counts for the entire comparison. The list's range and bulk button show the narrower filtered count.
- Bulk accept and reject replace existing edits, and actions over 500 matches cannot be undone in one API request.
- A PR can fail dependency validation after the reviewer finishes a long pass. The reviewer still has to find the corresponding entity additions.
- A large review depends on the filter chips and sequential pages. There is no jump to a particular entity.
- Live reviewers arrive at the page after draft intake. The demo exposes an AI revise loop, while the live API only supports committed draft proposals.

## Verification

Verified web code at `d8c779c2` against the sibling route and schema
snapshot at API commit `18bfdf39`. The API worktree was inspected read-only.
Production reads and writes were verified at the HTTP client boundary with
contract-shaped responses. No live API round trip was run.

| Check | Result |
| --- | --- |
| `npm run type-check` | Passed, exit 0, including the Playwright TypeScript files. |
| `npm run lint` | Passed, exit 0. Zero errors and 21 warnings outside the compare files. |
| `npm run test -- --run` | Passed, exit 0. 396 test files and 5,945 tests, zero skipped. |
| `npm exec --offline -- playwright test --config playwright.compare.config.ts --list` | Passed, exit 0. Discovered six desktop and phone cases. |
| Playwright execution | Pending on the host. The workspace instructions prohibit launching Chromium under the sandbox because it cannot start with the restricted socket syscall. The existing desktop-only dark check remains configured to skip the duplicate phone run. |
| `git diff --check 55bf1382..d8c779c2` | Passed. |

Run the browser suite on the host with
`npm exec -- playwright test --config playwright.compare.config.ts`.
The Playwright config starts and stops its own local Next.js test server.
No test server or browser was launched for this review.

Each fix was exercised by a focused failing regression before its
implementation and verified again after the fix. The fixture scale test
checks 50,000 changes and a 100-row page. Integration tests verify decisions
after paging, filter changes, and remounting with a fresh cache, along with
P1/P2 boundary failures and recovery. The existing browser-level scale,
layout, and accessibility checks remain pending execution.
