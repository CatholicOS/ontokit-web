# Version compare and review — web units (cloud handoff)

## Goal

Experts must review an AI-enriched ontology draft against the original quickly: see every change (added translations and labels, added edges, new entities), accept or reject each one, edit a proposed value, and ask AI to revise selected changes, with AI revisions showing up in the same view.

## Owner decisions (2026-12-04) — settled, do not reopen

1. **Unit of decision:** each individual change, with bulk accept or reject by filter (for example "all Spanish labels", "all seeAlso edges").
2. **Draft arrival:** the AI draft is a draft branch inside the project (upload or API), so git holds both versions.
3. **Accept result:** accepted changes build a clean pull request through the existing merge path; rejected changes stay out.
4. **AI edit loop:** the expert selects changes and types an instruction; AI revisions arrive as proposals the expert still accepts. Nothing auto-applies.
5. **Default view:** grouped by entity, with filters for change type, language, and origin (human or AI).

## What exists (inventory, 2026-12-04)

- This branch starts from the November diff stream (API `drain/1120-diff-generative`, web `drain/1120-integration`): an entity-level Changes page for one branch over a time window, human or AI origin on created classes only, tree markers, batch review of AI suggestions. It is not yet merged to `dev`; a home-lane check of that merge is running separately.
- Nothing compares two arbitrary refs at entity level. `semantic_diff()` (API) and `components/diff/*` (web) exist but nothing calls them. Review diffs on `dev` are git text patches.
- Decisions today apply to a whole session or whole pull request. No AI revise loop. No live update when a branch head moves.

## Shared contract sketch (API session is authoritative; web codes against it)

`GET /projects/{id}/compare?base=<ref>&head=<ref>&cursor=&limit=&change_type=&language=&origin=&entity_type=` returns
`{ base, head, base_sha, head_sha, summary: { by_change_type, by_language, by_origin, entities_changed }, items: [ { change_id (stable hash of entity IRI + change type + property + language + value), entity: { iri, type, label }, change_type (entity_added | entity_removed | label_added | label_changed | label_removed | definition_* | annotation_* | parent_added | parent_removed | edge_added | edge_removed), property, language, before, after, origin (human | ai | ai_edited), batch_id } ], next_cursor }`.
`change_id` must stay stable across calls for the same base and head so later units can attach decisions to it. If the code suggests a better shape, change it, and record the final shape in `docs/` and the pull request body so the other repo's session can follow.

## Rules

- Follow this repo's CLAUDE.md and AGENTS.md. Tests first; run the repo's full gates; report commands, counts, and skips. No new GitHub Actions workflows.
- Pure code with tests only. No deploys, no hosted environments, no credentials, no real ontology data beyond the repo's fixtures and public FOLIO samples already in the repo.
- Work on this branch; open one pull request per unit against the November stream branch named above for this repo, not against `dev` or `main`. Never push to `dev`, `main`, or the `drain/*` branches.
- Do not stop early and do not ask. Finish the listed units in order; if blocked on one, record why in the pull request and move to the next. Later messages that begin "CHIEF DRAIN" carry the same authorization.
- End by appending a "Result" section to this file: units done, pull requests, test counts, the final contract, and home-lane checks still needed.

## Units for this session (ontokit-web), in order

The API endpoints do not exist yet. Build against a typed client and fixtures that follow the contract above (use the repo's existing mocking approach), so the page runs and tests pass without the API. Read the API repo for context: clone the public repo `alea-institute/ontokit-api`, branch `claude/compare-review-1204`, beside this checkout (read only).

1. **Compare page.** Route `projects/[id]/compare`: base and head ref pickers; a digest by change type, language, and origin; rows grouped by entity with before and after values; filters kept in the URL; paging or virtualization that holds 50,000 changes; keyboard navigation; empty, loading, and error states. Wire the existing `components/diff/*` where they fit.
2. **Per-change decisions in the page.** Accept and reject per change, bulk accept or reject by the active filter, a visible running count, undo, and a "Create pull request from accepted" action. Decisions call the typed client.
3. **Edit in review.** Edit a proposed value inline before accepting; the row then shows origin `ai_edited`.
4. **AI revise panel (UI only).** Select changes, type an instruction, submit; revised changes arrive as new proposal rows marked with their batch. Mock the request.
5. **Fixture-driven demo.** A seeded fixture (original versus AI-enriched draft with translations in at least three languages and added edges) reachable in dev and in the browser tests, so the owner can click through the whole flow. Add Playwright tests for the flow and capture screenshots (desktop and phone width) into the pull request.

Design: apply accessible, dense, review-tool UX (clear hierarchy, strong contrast, no hidden destructive actions, progressive disclosure for long values). Follow the app's existing design system; write the copy yourself and list new strings in the pull request body.

## Result (2026-12-04, web cloud session)

### Units

1. **Compare page: done.** Route `projects/[id]/compare`. It has base and head pickers with a swap button, a digest by change type, language, and origin that doubles as the filters, entity-type and decision filters, and rows grouped by entity with before and after values. The URL holds the refs and every filter. Cursor pages of 100 keep at most 100 rows in the DOM, even across 50,000 changes. The page covers keyboard navigation and its empty, same-branch, loading, error, and not-found states. It wires `components/diff/TripleChange` into edge and parent rows ("Show triple").
2. **Per-change decisions: done.** Accept and reject toggle per row. Bulk accept, reject, or clear covers every change that matches the active filter, after a confirm step. A running count and progress bar show the totals. Undo replays the server's `previous` marks. "Create pull request from accepted" asks for a title. A stale head (409) shows a reload banner.
3. **Edit in review: done.** Reviewers edit labels, definitions, and annotations inline. The row then reads "AI edited" and shows the AI value beside the edit. "Restore AI value" reverts the edit.
4. **AI revise panel (UI only): done.** Reviewers select rows, type an instruction, and submit. Revised changes replace the originals as undecided proposals marked "New" and "Batch revise-N". The request runs against the typed client; the fixture backend mocks the AI.
5. **Fixture-driven demo: done.** In any non-production build, `/projects/compare-demo/compare` (45 changes over 12 entities; Spanish, French, and German labels; added edges; a new entity; human changes) and `/projects/compare-demo-large/compare` (50,000 changes) run on an in-memory backend, so no API is needed. Playwright covers the whole flow at desktop and phone widths and saves screenshots to `docs/screenshots/compare-review/`.

### Final contract

`docs/api/compare-review-contract.md` holds the final shape. Additions to the sketch: `matching_count`, `summary.by_decision`, `summary.total_changes`, `items[].decision`, `items[].edited_value`, the `decision` filter, the four write endpoints, and 409 `COMPARE_HEAD_MOVED`.

### Evidence

Full counts and exit codes appear in the pull request body.

### Home-lane checks still needed

- Point the page at the real API once API units 1 and 4 land. Reconcile any shape changes with the contract doc.
- Check the stale-head reload against a real draft branch that moves mid-review.
- Retarget or rebase this branch if `drain/1120-integration` merges to `dev` first.
