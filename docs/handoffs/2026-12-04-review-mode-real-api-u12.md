---
session: "d7ae53ae-0ebf-5f2d-a420-b5df7d135cd4"
written_at: "2026-12-04T20:45:36.852Z"
head: "ac2456238049e3fe449fc9d32e8f948f9fb8a297"
worktree: "ontokit-web-review-mode-1204"
branch: "feat/review-mode-1204"
---
# Review mode against the real API (U12)

Branch `feat/review-mode-1204` now runs review mode end to end against a running ontokit-api, and fixes what that run and the last handoff's gap list turned up.

## How the editor authenticates in a local run

The API's `scripts/compare_review_smoke_server.py` skips token validation. Every request acts as the user in the `X-Smoke-User` header, `smoke-editor` by default; `smoke-viewer` is a viewer.

The editor offers decisions only when the browser holds a session with an access token and the project's `user_role` is owner, admin, or editor. With `AUTH_MODE=disabled` there is no session, so review mode is read-only for everyone, which is the right behavior for that mode but no use for this test. The working recipe:

- **Web:** start `next dev` with `AUTH_MODE=optional` and `NEXT_PUBLIC_API_URL` set to the smoke server.
- **Session:** the test answers `/api/auth/session` in the browser with `{ user, accessToken, expires }`. The token's value does not matter; the smoke server ignores it.
- **User:** the test adds `X-Smoke-User` to each API request at the network layer, so the browser sends no extra preflight.
- **CORS:** start the API with `CORS_ORIGINS` naming the web origin, for example `["http://127.0.0.1:8933"]`.

Real Zitadel sign-in is not part of this run.

## Run it

1. Start PostgreSQL 17 (pgvector) and Redis 7 on free ports. In an ontokit-api checkout that holds the compare review API, set `DATABASE_URL`, `REDIS_URL`, and `GIT_REPOS_BASE_PATH`, then run `uv run alembic upgrade head`.
2. Start the API: `ONTOKIT_SMOKE_AUTH_BYPASS=1 CORS_ORIGINS='["http://127.0.0.1:8933"]' uv run python scripts/compare_review_smoke_server.py 8731`. The script refuses to start without that flag, because it turns authentication off; it binds to loopback only.
3. In this repository, with the same three variables still set:

   ```sh
   REVIEW_API_DIR=<ontokit-api checkout> REVIEW_API_URL=http://127.0.0.1:8731 \
     npx playwright test --config playwright.review-mode.config.ts --trace off
   ```

The config's global setup seeds a fresh project on every run with `ui-tests/real-api/seed_review_project.py`, because the spec writes decisions and a pull request. Pass `REVIEW_PROJECT_ID` instead to use a project you seeded yourself. `REVIEW_SCREENSHOT_DIR` saves light and dark screenshots. `REVIEW_PORT` picks the web port (default 8933).

The seed holds 44 classes on `main`. The draft adds a class with two children and a leaf, removes a class, moves two classes, gives one class a second parent, and changes labels, synonyms, definitions, see-also links, and Spanish, French, and German labels; 18 of the changes are AI proposals. That is 48 changes and 46 decisions.

## What shipped since the last handoff

- **One count rule:** a moved class's parent changes are one decision in the tree, on graph nodes, in the review bar, and in bulk confirmations (`lib/compare/decisionUnits.ts`).
- **Closure count:** the confirmation no longer counts a closure twice. The API's `will_change` includes the closure; the in-memory backend now reports it the same way.
- **Graph:** the lineage fits the canvas on entry and after each refocus, the panes take the height the header and review bar leave, a phone gets the graph with a bottom sheet for the selected class's changes, and the Developer layout has the graph-beside-detail split.
- **Tree:** a branch that is open only because a class moved out of it says so.
- **Superseded change:** the refusal offers "Go to newer proposal".
- **Review bar:** one row at 1440 wide when no filter is active.

## Known gaps

- **Ask AI to revise:** not run against a live model. The smoke server has no AI provider. The superseded jump is tested by replaying the API's documented refusal body for one write.
- **Rejecting an added class:** the API's closure covers the class's own statements and the links that put other classes under it. The child classes themselves stay undecided, so accepting them later would leave them without that parent. The confirmation states the count the API reports.
- **Filter chips:** with a filter active, the chips take a second row in the review bar.
- **Phone graph:** the editor's header rows leave the canvas about a third of the screen.
- **Properties and individuals:** the real-API spec covers classes only.
- **List view:** it counts changes, not decisions, so its total can sit above the review bar's.
- **Old batch revise type:** `RevisionResult` in `lib/api/compare.ts` still belongs to the older compare page.

## Gates

Run `npm run lint`, `npm run type-check`, `npx vitest run --maxWorkers=4`, `npx playwright test --config playwright.compare.config.ts --trace off`, and the real-API command above. Both browser suites start their own `next dev`; only one can run in a checkout at a time.
