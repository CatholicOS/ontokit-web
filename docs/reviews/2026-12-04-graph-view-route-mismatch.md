# OntoKit entity Graph route review

## Web call sites

The assigned web base, `origin/drain/1120-integration` at `9ae31511`, has
no request to an entity graph endpoint. The Graph panel appears in
`components/editor/standard/StandardEditorLayout.tsx` and
`components/editor/developer/DeveloperEditorLayout.tsx`. Both render
`components/graph/OntologyGraph.tsx`, which delegates loading and expansion
to `lib/hooks/useGraphData.ts`. The hook calls the following methods in
`lib/api/client.ts`, with the project's optional branch and access token.

| Call | GET path under `/api/v1/projects/{project_id}` |
| --- | --- |
| `fetchDetail` via `getClassDetail`, for the selected class, neighbors, and expansion | `/ontology/classes/{class_iri}` |
| `resolveAncestry` via `getClassAncestors` | `/ontology/tree/{class_iri}/ancestors` |
| `resolveNonClassLabels` via `searchEntities`, with local name in `q` | `/ontology/search` |

`lib/graph/buildGraphData.ts` assembles the relationship graph from these
responses. The local web `origin/dev` and `origin/main` refs also use class
lookups. `components/revision/RevisionHistoryPanel.tsx` passes revision
history to `components/revision/GitGraph.tsx` for a separate visualization
of commits. It has no entity graph request.

The reported URL and silent error match the historical server-backed loader
in web commit `62af2994`. Its `lib/hooks/useGraphData.ts` called
`graphApi.getEntityGraph` for the initial load and node expansion. The
client in `lib/api/graph.ts` used `/ontology/graph/{class_iri}`. Initial
failure cleared the graph and expansion failure was swallowed. The active
base has a separate error-handling defect. While loading, the toolbar
substitutes zero counts for absent data. If the selected class lookup fails,
the hook builds a graph with an unresolved focus and presents the result as
a lack of relationships.

## API route inventory

Inspected the local API refs with `git show <ref>:ontokit/api/routes/projects.py`
and searched the mounted routers under `ontokit/api/routes/`.
`ontokit/api/routes/__init__.py` mounts the project router at `/projects`.
`ontokit/main.py` mounts the API router at `/api/v1`.

| API ref | GET path under `/api/v1/projects/{project_id}` |
| --- | --- |
| `review/compare-stack-1204` (`5dda8f7b`), the supplied reference checkout | `/ontology/classes/graph?class_iri=…` |
| `origin/drain/1120-diff-generative` (`11868392`), `origin/drain/1120-feed-scale` (`469667a8`), and `origin/claude/compare-review-1204` (`c36b6a68`) | Same current route |
| `origin/dev` (`d0cbea9f`) | Same current route |
| `origin/main` (`9c35db40`) | No entity graph route. The greedy class-detail route can treat `graph` as a class IRI. |
| `origin/entity-graph-migration` (`9c8d1b48`) | `/ontology/graph/{class_iri:path}` (legacy) |

The historical migration branch also defines
`/api/v1/ontologies/{ontology_id}/graph/{class_iri:path}` in
`ontokit/api/routes/classes.py`. The entity Graph panel uses the project
route. In the current router, the static path is registered ahead of the
greedy class-detail route. Both project routes accept optional `branch`
(defaults to the project's Git default), `ancestors_depth` (default 5,
range 0–10), `descendants_depth` (default 2, range 0–10), `max_nodes`
(default 200, range 1–500), and `include_see_also` (default true). The
current route requires `class_iri` in the query. The legacy route reads the
IRI from the path. A missing class can also yield 404 from a mounted route.

## Response and deployment

Both project routes serialize `EntityGraphResponse` from
`ontokit/schemas/graph.py`. The top-level fields are `focus_iri`,
`focus_label`, `nodes`, `edges`, `truncated`, and
`total_concept_count`. Each node returns `id`, `iri`, `label`,
`definition`, `is_focus`, `is_root`, `depth`, `node_type`, and
nullable `child_count`. Edges return `id`, `source`, `target`,
`edge_type`, and optional `label`. The current Pydantic schema constrains
the node and edge types to named values. The migration schema used strings
and emitted compatible values. The web model in `lib/graph/types.ts` uses
`nodeType`, `childCount`, and `edgeType`. Its layout expects subclass
edges pointing from the child to its parent. The API service in
`ontokit/services/ontology.py` returns them from parent to child.

The historical URL will return 404 against the current API router. The
reported production response and the deployed revisions were unavailable
for independent verification in this offline review. A deployment already
serving the current API route needs the web fix. A deployment pinned to the
inspected API `main` still renders a graph with the updated web client: when
both graph routes answer 404, the client builds the graph from class lookups.
That graph shows the focus class's lineage and related classes but not its
children, so the full view needs a graph-capable API release.

The updated `lib/api/graph.ts` client requests the current route and makes
one legacy request on 404. It validates the JSON before adapting it to the
web model. `lib/hooks/useGraphData.ts` supplements that graph with existing
class detail data for relationships outside the API traversal, including
`isDefinedBy`, and retains expansion from those details. Any other graph
request failure, or a class that no source knows, leaves the canvas in an
error state with Retry.

A host browser run on 2026-12-04 against the reference API checkout, with
disposable PostgreSQL and Redis and a seeded class hierarchy, confirmed one
`/ontology/classes/graph` request per view, a rendered lineage graph (9 nodes,
10 edges), the empty state for an isolated class, the error state and Retry
recovery on a forced 500, and the class-lookup graph when both routes were
forced to 404.

## Browser verification

With web and API running, open a class with known relationships in the
standard and developer Graph views. In the network panel, check the
`/ontology/classes/graph` request, selected branch, and URL-encoded IRI.
Verify layout direction, navigation, and expansion of an unexplored node.
On a known legacy server, verify a current-route 404 leads to one legacy
request. Throttle the network to observe the loading status, select a
disconnected class to verify the empty message, and block the graph request
or return a server error. Check that the alert appears, Tab reaches Retry,
and activating Retry restores the graph once requests succeed.

Run the synthetic browser regression on the host with
`npx playwright test --config playwright.ui.config.ts e2e/ui/entity-source-preview.spec.ts`.
It covers loading, empty, and keyboard Retry recovery. The live route
and deployment revision still need the manual check above.
