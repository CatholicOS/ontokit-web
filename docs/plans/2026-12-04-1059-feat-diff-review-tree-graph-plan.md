---
title: Diff Review in Tree and Graph Views - Plan
type: feat
date: 2026-12-04
topic: diff-review-tree-graph
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-brainstorm
execution: code
---

# Diff Review in Tree and Graph Views - Plan

## Goal Capsule

- **Objective:** An ontology expert reviews an AI-enriched draft of a large ontology such as FOLIO (about 18,000 classes) where they already work, in the class Tree and the Graph. They see where the changes cluster, judge a sample in context, decide the rest in bulk, and leave with a clean pull request of accepted changes only.
- **Means:** review as a mode of the existing editor, driven by one shared review session (KTD9) over API-computed hierarchy and counts (KTD3).
- **Authority:** the Product Contract's Requirements win on behaviour; Key Technical Decisions win on mechanism; units override neither. Product authority is Damien Riehl (project owner), whose decisions recorded below came from his answers on 2026-12-04.
- **Execution profile:** three PRs across two repositories. PR1 (U1, web) is the in-flight graph repair; PR2 (U2–U6, ontokit-api) adds the API contracts; PR3 (U7–U12, web) builds review mode. Each unit except U1 and U12 is a self-contained, test-first brief for a sandboxed Codex worker: one repository, no network, no browser.
- **Who finishes:** the orchestrating session dispatches units, verifies each worker's tests itself, runs U12 and the Postgres and browser gates on the home box, and ships each PR through the owner's standing merge and deploy authorization.
- **Stop conditions:** stop and report if an API contract in the Planning Contract proves unbuildable as written, if PR #94 or PR #89 changes the compare contract before merge, or if production cannot serve `GET /ontology/classes/graph`.
- **Open blockers:** None for planning. PR3 cannot merge until PR2 is deployed.

---

## Product Contract

### Summary

Review becomes a mode of the existing editor. A review bar across the top of the Tree and Graph views carries progress, filters, navigation, bulk decisions, and Create pull request. The tree prunes to the branches that changed and shows rolled-up counts. The detail pane shows each change in place with accept, reject, and edit. The Graph view paints the same changes onto a FOLIO-style lineage graph. The existing compare list page stays as a third view, and a repair of production's broken Graph view ships first.

### Problem Frame

OntoKit's direction is to let experts assess what an AI changed in an ontology: added translations, synonyms, new classes, and new edges between classes. The API can already compare a draft branch with its base, record a decision per change, and build a pull request from accepted changes. The web's only surface for this is a compare page that lists changes as rows grouped by class. The owner rejected it as the primary view because it strips away the structure experts judge changes by. A new subclass makes sense only beside its parent and siblings, and a new edge only in the graph it joins.

The Graph view that would supply that context is broken in production. The production web calls `GET /api/v1/projects/{id}/ontology/graph/{iri}`, the production API has no such route and answers 404, and the panel shows "0 nodes, 0 edges" with no error (verified 2026-12-04 against FOLIO, signed out). Separately, `main`'s older graph hook returns no graph to signed-out viewers of public projects.

Scale shapes everything. A draft that adds a Spanish label to every FOLIO class carries about 18,000 changes, and the API accepts drafts of up to 250,000 changed statements. No expert decides those one at a time. Experts spot-check a sample in context and decide the rest by filter.

### Key Decisions

- **Review lives inside the editor's Tree and Graph views, with the list as a secondary view.** It replaces "grouped by entity" as the default view, because experts judge structural changes by their surroundings. Governs R4, R6. (session-settled: user-approved — chosen over a queue drawer beside the tree and over retiring the list page: the list keeps its value for triage without costing the tree width.)
- **The tree prunes to changed branches by default, with a switch to the full tree.** Governs R7, R9. (session-settled: user-approved — chosen over a fully expanded tree with markers and over two side-by-side trees: pruning removes the hunt across 18,000 classes, and side-by-side halves the width.)
- **Changes appear inline in the detail pane's usual sections.** Governs R13, R14. (session-settled: user-approved — chosen over a separate Changes tab and over before/after columns: the class reads as it will after merge, with context intact.)
- **One review bar across the top of Tree and Graph.** Governs R5. (session-settled: user-approved — chosen over a right-hand queue drawer: it stays put while the reviewer moves between views.)
- **Large drafts are reviewed by filter and spot-check.** Governs R10, R19. (session-settled: user-approved — chosen over a sampled queue and over deciding every change by hand: the expert samples in the tree, then decides the filtered set in one move.)
- **Graph repair ships first as its own deliverable.** The broken production graph blocks the graph half of this work and hurts every user today. Governs R1–R3.
- **Carried from the owner's earlier 2026-12-04 decisions:** per-change accept or reject, with bulk actions by filter; the AI draft arrives as a draft branch in the project; accepting builds a clean pull request of accepted changes only; AI revisions arrive as proposals the expert still accepts; filters cover change type, language, and origin. Governs R5, R15, R16, R24, R25.
- **Graph reach follows the owner's description.** The owner asked for each class in the context of its parents, with siblings and children "sometimes". The default draws lineage to the roots (as FOLIO's Entity Graph does), children, and see-also neighbours; siblings come on demand. Governs R3, R18.

### Requirements

**Graph repair**

- R1. The Graph view renders for any class in production, for signed-in users and for signed-out viewers of public projects.
- R2. When graph data fails to load or lay out, the panel shows an error with a retry, never an empty canvas.
- R3. The graph shows the focus class with its full lineage to the root classes, its children, and its see-also neighbours, and distinguishes subclass and see-also edges, with readable labels.

**Entering review and the review bar**

- R4. A reviewer enters review for a base and head pair from the draft-intake result, from the project page, or from the List view, and the review link is shareable.
- R5. The review bar appears in Tree and Graph and shows decided out of total, a stale-decision count, filters (change type, language, origin, entity type, decision), Previous and Next undecided within the current filter, accept or reject all shown, and Create pull request.
- R6. The compare list page (web PR #94) remains as a List view of the same pair with the same filter row, and switching between Tree, Graph, and List keeps the filters and the current change.
- R21. The review bar has an explicit Exit review control; exiting with an unsaved inline edit asks whether to keep or discard it. Create pull request leaves undecided changes out, after a confirmation that states how many remain undecided, and then opens the new pull request.
- R22. Previous and Next undecided, accept, and reject have keyboard shortcuts listed in the editor's shortcut help. Navigation moves focus to the selected change, and decisions and count changes are announced to screen readers.
- R25. Bulk accept and reject, from the bar (R5) or a tree row (R10), touch only undecided changes by default, so spot-check rejections and edits survive. Overwriting earlier decisions requires the decision filter set to include them and an explicit overwrite confirmation whose count matches the changes it will replace.
- R23. Counts show a loading placeholder until the API answers. A filter that matches nothing shows an empty message naming the active filters with a clear-filters action. A failed bulk action reports how many changes were decided and offers a retry.

**Tree**

- R7. During review the tree shows only changed entities and their ancestors, and one switch shows every class.
- R8. Tree rows mark added classes, removed classes as struck-through ghosts in their old place, classes with changed fields, and moved classes at their new parent with "moved from" plus a ghost at the old parent. AI-origin changes carry their own mark. Every mark and decision state (accepted, rejected, edited, undecided) uses a distinct shape with a text label for screen readers, never colour alone.
- R9. Every row shows the number of undecided changes in its subtree that match the current filter, so collapsed ancestors reveal where changes cluster. A subtree means the distinct descendant entities, each counted once even when reachable through several parents; ghosts count only under their old parent.
- R10. A tree row offers accept or reject for all changes in its subtree that match the current filter, after a confirmation that states the count and how many of those classes also sit under another parent.
- R11. The Properties and Individuals tabs get the same review treatment. Anonymous axioms that belong to no named entity appear only in the List view.
- R12. A row whose changes are all decided shows that state, so finished branches recede.

**Detail pane**

- R13. Selecting a changed entity shows its changes inside the usual sections (labels, translations, synonyms, definitions, annotations, relationships). Each changed row shows before and after, language, origin, and accept and reject; unchanged fields stay visible for context.
- R14. Added or changed literal values (labels, translations, synonyms, definitions, annotations) also offer edit, which records "accept with my edit" for the pull request and commits nothing. Structural rows (parents, edges, added or removed entities) and removals offer accept and reject only. Ordinary editing and saving stay off until the reviewer leaves review mode.
- R15. Rejecting an added class also rejects every change that depends on it, after a warning that names the count. Any accept, single or bulk, that includes changes depending on an added class not yet accepted names those classes in its confirmation and accepts them with it; when one was rejected, the confirmation says it reverses that rejection, and cancelling leaves the dependents undecided.
- R16. AI-origin rows offer "Ask AI to revise". The revision replaces the proposal in place as a new proposal the reviewer still decides; an earlier decision on the replaced proposal shows as superseded on it. Every other decision stays current.
- R24. Create pull request includes only proposal versions that carry a current acceptance; a superseded or stale acceptance needs renewed acceptance before its change becomes eligible.

**Graph diff**

- R17. In review mode the graph marks added nodes and edges, removed nodes and edges as ghosts, and classes with changed fields; clicking a node selects it and opens its changes in the detail pane.
- R18. The graph shows lineage to the roots, children, and see-also neighbours by default. A siblings switch adds the focus class's siblings, including new sibling classes from the draft.

**Scale and continuity**

- R19. Review stays responsive on FOLIO-sized ontologies with drafts up to the API's cap. Counts, progress, and bulk actions always cover the whole comparison, not only the rows loaded on screen.
- R20. Decisions persist across sessions and reloads, and returning to a review resumes at the reviewer's last change.

### Key Flows

- F1. Spot-check and bulk-accept a translation draft
  - **Trigger:** An AI run adds Spanish labels to most FOLIO classes and lands as a draft branch.
  - **Steps:** The expert opens review from the intake result and sets the filters to language "es" and origin "AI". The pruned tree shows counts per branch. The expert opens about twenty classes across dense branches, rejects or edits the bad labels inline, and uses accept-all-shown on the rest. Then they choose Create pull request.
  - **Covered by:** R4, R5, R7, R9, R13, R14, R19, R25
- F2. Review new subclasses in context
  - **Trigger:** A draft proposes new subclasses and one re-parented class under Patent Law.
  - **Steps:** The expert selects Patent Law in the pruned tree, sees the added children and the moved class with its ghost, and opens the Graph to judge the new classes beside their siblings. They reject one new class, which also rejects its labels, and accept the rest of the branch from the tree row.
  - **Covered by:** R8, R10, R15, R17, R18
- F3. Ask the AI to revise
  - **Trigger:** An AI-proposed definition reads poorly.
  - **Steps:** The expert chooses "Ask AI to revise" on the row. The revised proposal appears in place, marked as superseding the earlier decision, while every other decision stays current. The expert decides the new proposal.
  - **Covered by:** R16, R24

The wireframe for these flows is the directional sketch page in Sources; the requirements above govern any disagreement.

### Acceptance Examples

- AE1. **Covers R7, R9.** Given a draft that changes three classes under "Area of Law" and none elsewhere, when the expert enters review, then the tree shows "Area of Law" with a count of the matching undecided changes and hides the other root classes until the full-tree switch is on.
- AE2. **Covers R8.** Given a draft that moves "Design Patent Law" from "Industrial Design" to "Patent Law", when the expert expands both parents, then the class appears under "Patent Law" marked "moved from Industrial Design" and as a struck-through ghost under "Industrial Design".
- AE3. **Covers R10, R19.** Given the filter language "es" and 640 matching undecided changes under "Forums and Venues", of which 40 are loaded, when the expert accepts all in that branch, then the confirmation states 640 and all 640 are marked.
- AE4. **Covers R15.** Given an added class with four dependent label and edge changes, when the expert rejects the class, then the warning names four dependent changes and all five end rejected.
- AE8. **Covers R15, R24.** Given the filter language "es" and an undecided added class whose Spanish label matches, when the expert accepts all shown, then the confirmation names the added class, accepts it with the label, and Create pull request succeeds.
- AE5. **Covers R14.** Given an AI-added Spanish label, when the expert edits it and confirms, then the change reads accepted with the edited value, and no commit lands on any branch until Create pull request.
- AE6. **Covers R1, R2.** Given a signed-out visitor on the public FOLIO project, when they open the Graph for "Patent Law", then the lineage graph renders. If the graph service fails, an error with Retry appears instead of an empty canvas.
- AE7. **Covers R16, R24.** Given 500 accepted changes including one AI definition, when an AI revision replaces that definition, then the new proposal shows the earlier acceptance as superseded, the other 499 acceptances stay current, and the pull request omits the definition until the expert accepts the new version.

### Success Criteria

- An expert reviewing a FOLIO-scale translation draft reaches a pull request through the Tree view alone, without opening the List view.
- Production's Graph view renders the lineage graph for FOLIO classes, matching the structure of FOLIO's public Entity Graph.
- On a 50,000-change draft, the review bar's counts and bulk actions match the API's totals exactly.

### Scope Boundaries

- **Deferred for later:**
  - a sampled review queue ("review 50 drawn across branches")
  - two side-by-side trees
  - live presence of several reviewers on one draft
  - graph editing, such as dragging to re-parent
  - a phone-optimised graph
  - per-predicate bulk scope (for example, all see-also edges) beyond the existing filters
- **Not in this work:**
  - changing the compare API's change model (an IRI rename still reads as one removal plus one addition)
  - comparing arbitrary refs outside the draft-review flow
  - retiring the compare list page

### Dependencies / Assumptions

- The compare-review API (ontokit-api PR #89, `docs/api/compare.md` on `claude/compare-review-1204-reviewed`) merges and deploys: compare, decisions, bulk decisions, apply, and draft intake.
- The API gains the capabilities it lacks today (verified absent on 2026-12-04). U2 through U6 own them, and the Planning Contract states their exact contracts:
  - change counts per entity and per subtree, with a subtree counted as distinct descendants (R9);
  - filtering compare results by entity and by subtree, and bulk decisions scoped to a subtree (R10);
  - bulk decisions that touch only undecided changes unless the caller asks to overwrite, and that carry the added classes a filtered set depends on (R15, R25);
  - a revise action for one change that commits the model's new value to the draft head and records it as an AI proposal, so it reads origin "ai" (R16);
  - per-change staleness: a decision goes stale only when its own change, or the added class it depends on, differs from what the reviewer saw, whether the head or the base moved. A revised proposal on the same entity, property, and language carries the earlier decision forward as superseded rather than orphaned, and apply accepts current decisions on unchanged changes (R16, R24). Today every decision goes stale whenever either commit moves, and apply then answers 409.
- Removed-class ghosts and "moved from" need the base side's parent links, which the compare items carry as `parent_removed` and `parent_added` changes.
- Assumption: "siblings" in the owner's request means new classes beside existing ones (new subclasses under a shared parent). They render as added classes in the tree, and the graph's siblings switch shows them.

### Sources / Research
- Directional sketches and the four picks (Claude Artifact, private to the owner): https://claude.ai/artifact/3xfqmAhfy6tkADUJzC9cMc
- API contract: ontokit-api `docs/api/compare.md` and `ontokit/schemas/compare.py` on `claude/compare-review-1204-reviewed`. These cover 17 change types; translations and synonyms (including `skos:altLabel`) are `label_*` changes carrying a language; and `depends_on` links a change to its `entity_added`.
- Compare page: web PR #94, `app/projects/[id]/compare/page.tsx` and `components/compare/` on `claude/compare-review-1204-reviewed`. Its UX critique is `docs/handoffs/2026-12-04-compare-ux-pass-cloud.md` on `claude/compare-ux-1204`.
- Graph code: `components/graph/OntologyGraph.tsx`, `lib/hooks/useGraphData.ts` (main; the signed-out guard is at line 226), `lib/api/graph.ts` on `entity-graph-pr` and `upstream-queue/entity-graph`. The API route is `ontokit/api/routes/projects.py:711` on ontokit-api `drain/1120-diff-generative`.
- Tree markers: `components/editor/shared/EntityTreeNode.tsx` (`draftIris` badge on main; `CHANGE_MARKERS` on `drain/1120-integration`).
- Visual reference: FOLIO Ontology Explorer's Entity Graph (https://folio.openlegalstandard.org/explore/tree). It uses a top-down layered layout with every ancestor drawn to the roots, solid subclass edges, dashed see-also edges, and one server call per graph.
- Prior plan: `docs/plans/2026-11-20-1545-feat-diff-and-generative-expansion-plan.md` on `drain/1120-integration`. Its U6 tree markers and A5 diff-model limits apply here.
- Planning research (2026-12-04), read at ontokit-api `claude/compare-review-1204-reviewed` @ `5dda8f7b` and web PR #94's head:
  - **Hierarchy:** only the API route's compute step (`ontokit/api/routes/compare.py`, `_compute`) holds both parsed graphs; the cached `CompareResult` keeps none, and the `/ontology/tree` endpoints are branch-scoped, not commit-scoped.
  - **Staleness:** a single comparison in `ontokit/services/compare_decision_service.py` (`apply`) compares the mark's SHA pair with the current pair; `change_id` hashes the change's content, so an unchanged change keeps its id when either commit moves.
  - **Bulk:** `POST /compare/decisions/bulk` replaces every matching mark, edits included, and its `undecided` filter matches only changes with no mark; the List view's undo writes `pending`, so reset changes fall out of "undecided".
  - **Revise template:** `ontokit/api/routes/drafts.py` (branch lock, `commit_changes(expected_head=…)`, `StatementOriginService.record`, cache update) plus the LLM gate sequence in `ontokit/api/routes/generation.py` (`generate_suggestions`).
  - **Web seams:** the editor page (`app/projects/[id]/editor/page.tsx`) fixes the pane height below the header; graph view is local state in both layouts; `ChangedEntitiesContext` feeds `EntityTreeNode` markers per IRI; `ClassTree.filteredTree` renders a pruned tree; the compare page keeps decide, bulk, undo, and Create pull request logic inline.

---

## Planning Contract

### Key Technical Decisions

- KTD1. **Web units branch from PR #94's head, `claude/compare-review-1204-reviewed`, not `drain/1120-integration`.** PR #94 is not yet an ancestor of `drain/1120-integration` (checked 2026-12-04), and every review unit builds on its compare stack. When PR #94 merges into `drain/1120-integration`, the review branch rebases onto it. U1 keeps its own base, `drain/1120-integration`.
- KTD2. **U1 owns the canonical graph route.** The in-flight graph repair aligns the web to the API's `GET /projects/{id}/ontology/classes/graph` with a one-time fallback to the legacy path. U11 consumes U1's hook and adds no graph fetching of its own. This resolves the brainstorm's open question on the canonical route.
- KTD3. **The API computes hierarchy and roll-up counts; the client never aggregates.** `_compute` builds a parent map from both graphs and caches it on `CompareResult`, so counts, subtree filters, and review order cover the whole comparison (R9, R19) without per-row recomputation. Class hierarchy uses `rdfs:subClassOf` only; property hierarchy uses `rdfs:subPropertyOf` only; individuals stay flat. One effective placement serves counts, subtree filters, bulk scope, and review order alike: an entity present in head sits under its head parents; a removed entity sits under its base parents; the two changes of a move sit on the moved-from ghost under the old parent (R9), while the moved class's other changes sit under its new parent. Client aggregation would need every item loaded, which breaks at 250,000 changes.
- KTD4. **Pending counts as undecided, in the API.** The `undecided` decision filter matches changes with no mark and changes marked `pending`, everywhere: GET /compare, bulk, counts, next. Progress counts decided as accepted plus rejected. One owner keeps Next, bulk defaults, and R12 consistent after an undo.
- KTD5. **Bulk safety lives in the API contract.** A bulk call with no decision filter touches undecided changes only. Overwriting needs `overwrite: true`, a decision filter naming the decided states, and an `expected_count` equal to what the call will replace, else 409 `count_mismatch`. A preview endpoint returns the counts each confirmation states. Governs R10, R15, R25.
- KTD6. **One closure rule for dependencies and moves, shared by single and bulk paths.** Accepting a change also accepts the `entity_added` changes it depends on; rejecting an `entity_added` change also rejects its dependents, overriding earlier acceptances and edits on them (otherwise apply would refuse those acceptances); the two halves of a move (`parent_removed` plus `parent_added` on one entity in one comparison) always take the same decision. Previews name the closure before any write. Governs R15; adds the move pairing (see Assumptions).
- KTD7. **Per-change staleness uses a stored dependency fingerprint; supersede uses an explicit link written by revise.** A new migration adds two nullable columns to `compare_decisions`: `dependency_fingerprint` (for each added class the change depends on, the sorted `change_id`s of every comparison item on that class) and `superseded_by` (a `change_id`). Every write fills the fingerprint; only U6's revise fills `superseded_by`, in the same transaction as its commit. A mark is `superseded` when `superseded_by` is set; `current` when its `change_id` appears in the comparison and its fingerprint matches; otherwise `stale` (its own change was edited or dropped by anything other than revise, or a depended-on added class was added to, edited, or removed). Because `change_id` hashes content, an added class's label edit changes that class's item set and therefore every dependent's fingerprint. Rows with a null fingerprint compare against an empty one. Slot inference is not used: in multi-valued slots such as synonyms it cannot tell which value replaced which. Governs R16, R24.
- KTD8. **Writes still name the SHAs the reviewer saw; the client retries only writes whose scope cannot grow.** The API's 409 with fresh `base_sha`/`head_sha` stays. `useReviewSession` adopts the new SHAs, refetches counts, and keeps the selection. It retries a single-change write once automatically only when that write's preview showed an empty closure, because `change_id` hashes content and the write cannot reach anything new. A bulk write, or any write with a closure, never retries: the hook re-runs preview against the new SHAs and asks the reviewer to confirm again, so changes that arrived on the moved head are never accepted unseen. A banner shows only when the reviewer's own revise did not cause the move.
- KTD9. **One shared `useReviewSession` hook drives List, Tree, and Graph.** U7 extracts the compare page's inline decide, bulk, undo, revise, and Create pull request logic into it before any second view exists, with the List view's behaviour unchanged.
- KTD10. **Review state lives in the URL.** `review=1`, `base`, `head`, the filter keys the List view already uses, `change`, and `view` (`tree`, `graph`, `list`) ride on the editor URL through the page's existing merge-and-replace pattern, so links are shareable (R4) and view switches keep state (R6). The last change per project, base, and head also persists in localStorage for resume (R20); the URL wins when both exist.
- KTD11. **Tree markers come from a generalised `ChangedEntitiesContext`.** Review mode provides a review-derived map plus a marker vocabulary (added, removed ghost, changed, moved, AI, decided states) and its own accessible label text, replacing the hard-coded "changed in the last 7 days" copy. Review mode disables the nested `RecentChangesTree` provider so the review provider wins.
- KTD12. **The pruned tree renders through `ClassTree.filteredTree`, fed by the API's tree endpoint one level at a time.** The search-oriented `useFilteredTree` (20-match cap, one ancestor call per class) does not scale and is not reused. The full-tree switch returns to the lazy `useOntologyTree` tree on the head branch, with review markers on.
- KTD13. **Ghosts load from the base ref.** Selecting a removed class or a "moved from" ghost loads its detail and graph from `base`; everything else loads from `head`.

### High-Level Technical Design

Data flow across the two repos:

```mermaid
flowchart TB
  subgraph API[ontokit-api]
    C[_compute: parse base + head] --> H[hierarchy index on CompareResult]
    C --> I[compare items + depends_on]
    H --> T[GET /compare/tree, /compare/locate, /compare/next]
    I --> G[GET /compare ?entity ?subtree]
    I --> P[POST /compare/decisions/preview]
    P --> B[POST /compare/decisions/bulk + PUT /compare/decisions]
    M[(compare_decisions + fingerprint, superseded_by)] --> S[per-change state: current / stale / superseded]
    S --> G
    S --> AP[POST /compare/apply]
    R[POST /compare/revise] --> HB[commit to draft head] --> C
  end
  subgraph WEB[ontokit-web]
    U[useReviewSession] --> BAR[Review bar]
    U --> TREE[Pruned tree + counts]
    U --> PANE[Inline detail rows]
    U --> GRAPH[Graph diff]
    U --> LIST[List view]
  end
  T --> TREE
  G --> PANE
  G --> GRAPH
  P --> BAR
  B --> U
  AP --> BAR
  R --> PANE
```

Per-change decision state (KTD4, KTD7):

```mermaid
stateDiagram-v2
  [*] --> Undecided
  Undecided --> Accepted: accept / accept with edit
  Undecided --> Rejected: reject
  Accepted --> Undecided: undo (writes pending)
  Rejected --> Undecided: undo (writes pending)
  Accepted --> Stale: own change edited or dropped outside revise
  Accepted --> Stale: depended-on added class changed
  Rejected --> Stale: own change edited or dropped outside revise
  Rejected --> Stale: depended-on added class changed
  Accepted --> Superseded: revise replaces the proposal
  Rejected --> Superseded: revise replaces the proposal
  Stale --> Accepted: renewed accept
  Stale --> Rejected: renewed reject
```

A superseded mark stays attached to the old proposal and shows on its replacement; the replacement starts Undecided. Only Accepted and current marks reach the pull request (R24). "Accepted with edit" is Accepted carrying an `edited_value`, not a separate state.

Refs-moved recovery (KTD8):

```mermaid
sequenceDiagram
  participant R as Reviewer
  participant W as useReviewSession
  participant A as API
  R->>W: accept change X
  W->>A: PUT /compare/decisions (base_sha, head_sha)
  A-->>W: 409 refs moved + new SHAs
  W->>W: adopt SHAs, invalidate counts and items
  Note over W: bulk or closure write: re-preview and re-confirm instead
  W->>A: retry single PUT once with new SHAs
  A-->>W: 200 (or X absent: show "change was replaced")
  W-->>R: announce decision, banner if someone else moved the head
```

### API Contracts

All routes sit under `/api/v1/projects/{project_id}`, require the caller's access as the existing compare routes do, and take `base` and `head` as today. "Filters" means the existing `change_type`, `language`, `origin`, `entity_type`, and `decision` keys plus the two new keys below. Errors keep the shapes in `docs/api/compare.md`.

New filter keys (U2), accepted by GET /compare, the tree, next, preview, and bulk:

| Key | Type | Meaning |
|---|---|---|
| `entity` | repeatable IRI, max 50 | Changes whose `entity.iri` is one of these |
| `subtree` | one IRI | Changes on that entity or any distinct descendant in the union hierarchy of its kind |

Both enter `CompareFilters.matches()` and `fingerprint()`, so cursors bind to them. An unknown `subtree` IRI matches nothing rather than erroring. `subtree` follows KTD3's effective placement. The `decision` key also gains the value `needs_renewal` (U5): changes whose mark reads `stale`, plus items that carry `supersedes`; the bar's stale count sets this filter.

`GET /compare/tree` (U3) returns one level of the pruned hierarchy:

- **Query:** `base`, `head`, filters, `kind` (`class` default, or `property`), `parent` (IRI; omit for roots).
- **200 body:** `base_sha`, `head_sha`, `parent`, `nodes[]`, `unplaced`.
  - **`nodes[]`** holds only children whose subtree has at least one matching change under KTD3's placement, sorted by label. A moved-from ghost carries its move's changes, so its old parent appears whenever the move matches: `iri`, `label`, `entity_type`, `status` (`added`, `removed`, `changed`, `moved`, `moved_from`, `unchanged`), `moved_from` (parent IRIs, for `moved`), `moved_to` (for a `moved_from` ghost), `has_children`, and `counts` with `matching` and `undecided` for the subtree and `self_matching` and `self_undecided` for the node alone.
  - **`unplaced`** carries `matching` and `undecided` counts for changes on no named entity of this kind (anonymous axioms, R11) at the roots level only.
- **Counting rule:** each descendant entity counts once per subtree however many paths reach it; a removed class counts under its base parent only; a move's two parent changes count on the `moved_from` ghost under the old parent only (R9), and the moved class's other changes count under its new parent.
- **Errors:** 404 unknown `parent`; 409 and 413 as GET /compare.

`GET /compare/locate` (U3): query `base`, `head`, `entity` (one IRI), `kind`. 200 body `paths`: each a list of IRIs from a root to the entity in the union hierarchy, head-side parents first, at most 10 paths. 404 when the entity appears in neither graph.

`GET /compare/next` (U3): query `base`, `head`, filters, `kind`, `after` (a `change_id`, optional), `direction` (`next` default, or `prev`). Review order is depth-first pre-order over the union hierarchy with children sorted by label, then each entity's changes in the existing change-type order. 200 body `{change: CompareItem | null, path: [IRI…]}`; `null` when no matching change remains. With `decision` unset, next applies `decision=undecided`.

`POST /compare/decisions/preview` (U4):

- **Body:** `base`, `head`, `base_sha`, `head_sha`, `decision` (`accepted` or `rejected`), and either `change_ids` (max 500) or `filters`, plus `overwrite` (default false).
- **200 body:**
  - `will_change`: changes this call will write after the undecided default or overwrite rule;
  - `will_overwrite`: decided marks it would replace;
  - `closure`: added classes and dependents pulled in by KTD6, each with `change_id`, `iri`, `label`, and `current_decision`;
  - `reverses_rejections`: closure members currently rejected (accept direction);
  - `overrides_acceptances`: dependents currently accepted or edited that a reject will override (reject direction), each with `change_id`, `iri`, and `current_decision`;
  - `multi_parent_entities`: matched entities with more than one parent in the head hierarchy, for R10.
- **Writes:** nothing.

`POST /compare/decisions/bulk` and `PUT /compare/decisions` (U4) change as follows:

- **Undecided default:** with no `decision` filter, bulk writes only undecided changes (KTD4).
- **Overwrite guard:** `overwrite: true` requires a decision filter that names `accepted` or `rejected`, plus `expected_count` equal to `will_overwrite`; a mismatch returns 409 `count_mismatch` with the current count.
- **Closure:** both endpoints apply the KTD6 closure in the same transaction. A rejected added class flips to accepted only when the body sets `reverse_rejections: true`; otherwise the call returns 409 `closure_rejected` naming those classes and writes nothing.
- **Response:** the existing body plus `closure_applied` (count).
- **Scope:** bulk accepts the `entity` and `subtree` filters.

GET /compare items and GET /compare/decisions marks (U5) gain:

- **`state`:** `current`, `stale`, or `superseded`, replacing the boolean `stale` on marks outright (the compare API has not shipped, and U7 moves the List view to `state`).
- **`superseded_by`:** on a superseded mark, the replacement `change_id`.
- **`supersedes`:** on an item that replaced a decided proposal, the old proposal's `change_id`, `decision`, and `edited_value`.

`POST /compare/apply` applies accepted marks whose state is `current` and leaves out stale and superseded acceptances (R24), plus any current acceptance whose depended-on added class was left out. The 201 and 200 bodies gain `left_out` with counts by reason (`undecided`, `stale`, `superseded`, `dependency_left_out`). Create pull request's confirmation states those counts from preview before calling apply (R21).

`POST /compare/revise` (U6):

- **Body:** `base`, `head` (must be a branch), `base_sha`, `head_sha`, `change_id`.
- **Gates:** editor role, then the LLM gates in the order `generate_suggestions` uses: role, LLM config, rate limit, budget, key.
- **Effect:** asks the model for one replacement value for a literal `_added` or `_changed` change of origin `ai` or `ai_edited`. It commits the replacement to `head` with `expected_head=head_sha` and records an AI proposal with source `compare_revise`.
- **200 body:** `head_sha` (new), `change` (the new CompareItem), `supersedes` (old `change_id`, `decision`).
- **Errors:**
  - 404 when the change is absent;
  - 422 `not_revisable` for a non-AI or structural change;
  - 409 refs moved;
  - 400, 402, and 429 from the LLM gates;
  - 502 `model_failed` when the model returns no usable value, with nothing committed.
- **Supersede:** in the same transaction as the commit, the old change's mark (when one exists) gets `superseded_by` set to the new `change_id` (KTD7).

### Assumptions

These defaults fill gaps the brainstorm left open. Each is revertible and worth the owner's glance.

- **Who may act:** editors (owner, admin, editor) decide, revise, and create pull requests; everyone else, including signed-out viewers of public projects and suggesters, sees review read-only, with markers and counts but no actions.
- **Moves:** a moved class's two parent changes are one decision unit in the UI, counts, and bulk (KTD6).
- **Entering and leaving:** entering review switches the editor to the head branch and saves the prior branch; Exit restores it. Unsaved class drafts on the head branch block entry with a prompt to save or discard them, because auto-save would otherwise commit to the draft branch.
- **Unsaved inline edits:** the keep-or-discard prompt (R21) also fires on selecting another entity, Previous or Next, switching view, and starting a bulk action.
- **Undo:** single decisions keep the List view's undo (writes `pending`); bulk actions have no undo, and their confirmation is the guard.
- **After Create pull request:** the bar shows "Pull request #N opened" with a link and stays usable; a later Create pull request reuses the open review pull request, as the API already does.
- **Two reviewers:** last write wins; counts refetch on window focus and after each of the reviewer's own writes. Interval polling is not built (live presence stays deferred).
- **Large or busy:** a 413 shows "This draft is too large to review here"; a busy compute slot shows a retrying spinner.
- **Empty draft:** base equal to head, or zero changes, shows "No changes to review" with Create pull request disabled.
- **Shortcuts in review:** Ctrl+S and Ctrl+N do nothing while ordinary editing is off.

### Sequencing

```mermaid
flowchart TB
  U1[U1 graph repair - in flight]
  U2[U2 hierarchy + entity/subtree filters] --> U4[U4 preview, bulk safety, closure]
  U2 --> U3[U3 tree, locate, next]
  U5[U5 per-change state + supersede]
  U5 --> U6[U6 revise]
  U7[U7 client contract, fixture backend, useReviewSession]
  U7 --> U8[U8 review mode + bar]
  U8 --> U9[U9 pruned tree]
  U8 --> U10[U10 inline detail rows]
  U8 --> U11[U11 graph diff]
  U1 --> U11
  U9 --> U12[U12 review-mode UI test]
  U10 --> U12
  U11 --> U12
```

- **API lane:** U2 then U4 then U3, U5 then U6. U4 and U3 both edit `routes/compare.py` and `schemas/compare.py`, so run them one after another in one worktree; U5 can run alongside U2 in its own worktree and merges after.
- **Web lane:** U7 starts at once against the contracts above, using the fixture backend; it does not wait for the API. U9, U10, and U11 can run in parallel worktrees after U8; each touches its own components, and the orchestrator merges them in that order.
- **Worker constraints:** every unit except U1 and U12 is a sandboxed Codex brief: one repo, no network, no browser, dependencies already installed in the worktree, tests written first.

---

## Implementation Units

| Unit | Title | Repo and key files | Depends on |
|---|---|---|---|
| U1 | Graph repair (in flight) | web: `lib/hooks/useGraphData.ts`, `components/graph/*` | none |
| U2 | Hierarchy index, entity/subtree filters | api: `services/compare_service.py`, `routes/compare.py` | none |
| U4 | Preview, bulk safety, closure | api: `services/compare_decision_closure.py`, `routes/compare.py` | U2 |
| U3 | Tree, locate, next | api: `services/compare_tree_service.py`, `routes/compare.py` | U2, U4 |
| U5 | Per-change state, supersede | api: migration, `services/compare_decision_service.py` | none |
| U6 | Revise action | api: `services/compare_revise_service.py`, `routes/compare.py` | U5 |
| U7 | Client contract, fixture backend, `useReviewSession` | web: `lib/api/compare.ts`, `lib/compare/*`, `lib/hooks/useReviewSession.ts` | none |
| U8 | Review mode, bar, entry points | web: `components/review/*`, editor page, layouts | U7 |
| U9 | Pruned tree, markers, counts | web: `lib/hooks/useReviewTree.ts`, `components/editor/shared/*` | U8 |
| U10 | Inline detail rows | web: `components/review/ReviewChangeRow.tsx`, `ClassDetailPanel.tsx` | U8 |
| U11 | Graph diff | web: `lib/graph/reviewOverlay.ts`, `components/graph/*` | U8, U1 |
| U12 | Review-mode browser test | web: `ui-tests/review-mode.spec.ts` | U9, U10, U11 |

### PR1: Graph repair (ontokit-web)

Waits on: nothing. Production must also serve `GET /ontology/classes/graph` before this deploys (deployment dependency, U1's own check).

### U1. Graph repair

- **Goal:** Production's Graph view renders for every class, signed in or signed out, and shows an error with retry instead of an empty canvas.
- **Requirements:** R1, R2, R3; AE6.
- **Dependencies:** none.
- **Status:** in flight on `fix/graph-view-route-1204` from `drain/1120-integration`, built by a Codex worker; not re-planned here (KTD2). Scope as dispatched: route alignment to `/ontology/classes/graph` with a one-time legacy fallback, plus loading, empty, and error states.
- **Verification:** U1's own brief; the orchestrator adds a browser check against FOLIO signed out (Verification Contract).

### PR2: Compare review API additions (ontokit-api)

Waits on: nothing. This is a separate PR because it lives in another repository. It targets PR #89's branch, `claude/compare-review-1204-reviewed`, or `main` if PR #89 has merged first.

### U2. Hierarchy index and entity/subtree filters

- **Goal:** Every comparison carries a union parent map, and GET /compare filters by entity and subtree, with `undecided` matching pending marks.
- **Requirements:** R9, R10, R19; KTD3, KTD4.
- **Dependencies:** none.
- **Files:**
  - `ontokit/services/compare_service.py` (new `CompareHierarchy` on `CompareResult`, built from both graphs; `CompareFilters` gains `entity`, `subtree`; `_retained_bytes` weighs the map; `undecided` matches pending)
  - `ontokit/api/routes/compare.py` (`_compute` builds the index; GET /compare query keys)
  - `ontokit/api/routes/drafts.py` (draft intake's cache write fills the index)
  - `ontokit/schemas/compare.py` (`CompareFilterSet`)
  - `docs/api/compare.md` (Request section)
  - Tests: `tests/unit/test_compare_hierarchy.py` (new), `tests/unit/test_compare_service.py`, `tests/unit/test_compare_routes.py`
- **Approach:**
  1. Build class and property parent maps from `rdfs:subClassOf` and `rdfs:subPropertyOf` with IRI objects, over base and head, recording which side each link comes from (KTD3).
  2. Descendant expansion uses a visited set, so cycles and multiple inheritance terminate and count each entity once.
  3. Keep cached results immutable; filters read the index, never mutate items.
  4. Carry the index on both cache paths: the compute-keyed `CompareResult` and the Postgres page-key result that `_comparison` returns on a warm request without calling `_compute`.
- **Patterns to follow:** `collect_translation_digests` for extract-at-compute-time; cycle handling in `ontokit/services/consistency_service.py`.
- **Test scenarios:**
  - A class with two parents appears once in each parent's subtree and once in their shared ancestor's subtree.
  - A subClassOf cycle (A under B under A) builds without hanging, and subtree(A) includes B.
  - `subtree=X` returns changes on X and its descendants and nothing outside.
  - `entity` with three IRIs returns only their changes; 51 values answer 422.
  - A removed class sits under its base parent in the index; an added class under its head parent.
  - A mark reset to `pending` matches `decision=undecided`.
  - A cursor issued under `subtree=X` answers 409 when replayed with `subtree=Y`.
  - Draft intake's cached result answers a `subtree` filter without recomputing.
  - A second, warm GET /compare on the Postgres page-key path still answers a `subtree` filter correctly (test with the page-key cache populated).
  - A move's two parent changes match `subtree=<old parent>` and not `subtree=<new parent>`; the moved class's label change matches the new parent only.
- **Verification:** the new and updated unit tests pass offline; existing compare tests pass unchanged except where `undecided` now includes `pending`.

### U4. Decision preview, bulk safety, and dependency closure

- **Goal:** Bulk and single decisions touch only undecided changes by default, carry their dependency and move closure atomically, and refuse unconfirmed overwrites.
- **Requirements:** R10, R15, R25; KTD5, KTD6; AE3, AE4, AE8.
- **Dependencies:** U2.
- **Files:**
  - `ontokit/services/compare_decision_closure.py` (new: closure over `depends_on_ids`, dependents, and move pairs)
  - `ontokit/api/routes/compare.py` (preview route; bulk and PUT changes)
  - `ontokit/schemas/compare.py` (preview request/response; `overwrite`, `expected_count`, `reverse_rejections`, `closure_applied`)
  - `docs/api/compare.md` (Decisions section)
  - Tests: `tests/unit/test_compare_decision_closure.py` (new), `tests/unit/test_compare_decisions.py`
- **Approach:**
  1. Compute the closure once in a pure function over items and marks, used by preview, bulk, and PUT.
  2. Preview and write share the selection logic, so the preview count equals what the write touches.
  3. Existing bulk tests that relied on overwrite-by-default are updated to pass `overwrite` explicitly.
- **Execution note:** Start with failing tests for the closure function before touching routes.
- **Patterns to follow:** `_store` and `upsert` chunking in `compare_decision_service.py`; the SQLite-backed `store` fixture in `tests/unit/test_compare_decisions.py`.
- **Test scenarios:**
  - Covers AE8. Filter language "es" matches a label on an undecided added class; preview lists the class in `closure`; bulk accept writes both and apply succeeds.
  - Covers AE4. Rejecting an added class with four dependents rejects all five, and `closure_applied` reports 4.
  - Covers AE3. Bulk accept with `subtree=Forums and Venues` and language "es" writes all 640 matching undecided changes, not only a loaded page.
  - A bulk accept with no decision filter leaves an earlier rejection and an edited acceptance untouched.
  - `overwrite: true` with `expected_count` off by one answers 409 `count_mismatch` and writes nothing.
  - Accepting a label whose added class is rejected answers 409 `closure_rejected` without `reverse_rejections`, and flips the class with it.
  - Accepting one half of a move pair accepts the other half.
  - A dependent label accepted with an edit, then a bulk reject that includes its undecided added class: preview lists the label in `overrides_acceptances`, both end rejected, and apply does not answer 422.
  - Preview reports `multi_parent_entities` for a matched class with two head parents.
- **Verification:** the closure and decision tests pass; preview and write counts agree in every scenario.

### U3. Tree, locate, and next endpoints

- **Goal:** The web can render a pruned tree one level at a time with subtree counts, locate any changed entity, and step through changes in tree order.
- **Requirements:** R7, R8, R9, R11, R12, R19, R22; KTD3.
- **Dependencies:** U2 (and U4 merged first in the same worktree).
- **Files:**
  - `ontokit/services/compare_tree_service.py` (new: level listing, counts, locate, review order)
  - `ontokit/api/routes/compare.py` (three GET routes)
  - `ontokit/schemas/compare.py` (tree node, locate, next)
  - `docs/api/compare.md` (new "Tree" section)
  - Tests: `tests/unit/test_compare_tree_service.py` (new), `tests/unit/test_compare_routes.py`
- **Approach:**
  1. Counts come from one pass over the filtered, mark-applied items, placed per KTD3, then rolled up through the index with per-subtree visited sets; cache per (comparison, filter fingerprint, ledger revision) so expanding rows reuses the work.
  2. Move status derives from paired `parent_removed`/`parent_added` items.
- **Execution note:** Implement the counting rule test-first against a hand-built hierarchy fixture.
- **Test scenarios:**
  - Covers AE1. Three changes under "Area of Law" and none elsewhere: roots return "Area of Law" only, with `undecided` 3.
  - Covers AE2. A move from "Industrial Design" to "Patent Law", with no other change under "Industrial Design": the pruned roots include "Industrial Design", which holds a `moved_from` ghost counting the move's two changes; "Patent Law" lists the class as `moved` with `moved_from` and counts its other changes.
  - A class under two changed parents counts once at their common ancestor.
  - A removed class appears under its base parent as `removed` and counts there only.
  - Accepting every change under a node drops its `undecided` to 0 while `matching` stays.
  - `unplaced` counts an anonymous axiom at the roots level.
  - `kind=property` lists a subPropertyOf hierarchy.
  - `next` after the last matching change returns `null`; `prev` from the first returns `null`; `next` skips decided changes and includes a `pending` one.
  - `locate` returns two paths for a class with two parents and 404 for an unknown IRI.
  - 2,000 changes across 18,000 synthetic classes: one roots call finishes under one second in the unit test (generous bound, guards accidental quadratic work).
- **Verification:** tests pass; docs list all three routes with their query keys.

### U5. Per-change decision state and supersede

- **Goal:** A decision goes stale only when its own change or a depended-on added class changes, a revised proposal carries the old decision as superseded, and apply applies current decisions after either ref moves while leaving out stale and superseded ones.
- **Requirements:** R16, R24; KTD7; AE7.
- **Dependencies:** none (merges after U2 in the same PR).
- **Files:**
  - `alembic/versions/<new>_add_compare_decision_state.py` (nullable `dependency_fingerprint` JSON, `superseded_by` String(32))
  - `ontokit/models/compare_decision.py`
  - `ontokit/services/compare_decision_service.py` (`upsert` stores the fingerprint; `apply` computes `state`; a `supersede` helper U6 calls)
  - `ontokit/services/compare_service.py` (`CompareFilters` gains `needs_renewal`)
  - `ontokit/api/routes/compare.py` (apply leaves out non-current acceptances and reports `left_out`)
  - `ontokit/schemas/compare.py` (`state`, `superseded_by`, `supersedes`, `left_out`; drop the boolean `stale`)
  - `docs/api/compare.md` (Decisions and Apply sections)
  - Tests: `tests/unit/test_compare_decisions.py`, `tests/unit/test_compare_decision_state.py` (new), `tests/integration/test_compare_decisions_postgres.py`
- **Approach:**
  1. Compute the fingerprint from the comparison's items at write time (KTD7).
  2. Compute state from marks and current items only, never stored on cached items.
  3. The migration needs no backfill (nullable columns, KTD7 rule for old rows); the table already sits in the ledger triggers, so no trigger change.
- **Execution note:** Add the state tests first, including the migration parity test.
- **Test scenarios:**
  - Covers AE7. 500 accepted marks; the head moves with one AI definition revised: the other 499 read `current`, the old definition's mark reads `superseded`, the new item carries `supersedes`, and apply includes 499 changes.
  - The base moves with no effect on a change: its mark stays `current` and apply succeeds without 409.
  - An added class's label is edited on head (not by revise): the old label mark reads `stale`, an accepted edge that depends on the class reads `stale`, and apply leaves both out with `left_out.stale` 2.
  - Three AI Spanish synonyms on one class; revise one: only its mark reads `superseded`, only the replacement carries `supersedes`, and the two siblings stay `current`.
  - A legacy row with a null fingerprint on a change with no dependencies reads `current` while its change exists.
  - `decision=needs_renewal` returns the stale-marked changes and the replacement carrying `supersedes`, and nothing else.
  - The migration parity test passes and downgrade drops the columns.
- **Verification:** unit tests pass offline; the Postgres integration test passes where `DATABASE_URL` is set (orchestrator run).

### U6. Revise action

- **Goal:** A reviewer can ask the AI to revise one literal AI proposal, and the replacement lands on the draft head as a new AI proposal that supersedes the old decision.
- **Requirements:** R16; KTD7, KTD8; F3.
- **Dependencies:** U5.
- **Files:**
  - `ontokit/api/routes/compare.py` (revise route)
  - `ontokit/services/compare_revise_service.py` (new)
  - `ontokit/services/llm/prompts/compare_revise.py` (new)
  - `ontokit/schemas/compare.py`
  - `docs/api/compare.md` (new "Revise" section)
  - Tests: `tests/unit/test_compare_revise.py` (new), `tests/unit/test_llm_prompt_safety.py`
- **Approach:**
  1. Mirror the draft-intake write path: branch lock, `commit_changes(expected_head=head_sha)`, `StatementOriginService.record(source="compare_revise")`, commit, cleanup on failure, cache update.
  2. Mirror the gate order in `generate_suggestions`.
  3. The prompt treats the current value and entity label as untrusted data and asks for one value in the change's language.
  4. Set `superseded_by` on the old mark through U5's helper inside the commit's transaction.
- **Patterns to follow:** `ontokit/api/routes/drafts.py`; `ontokit/api/routes/generation.py`; provider mocking via `patch(...get_provider)` in `tests/unit/test_llm_routes.py`.
- **Test scenarios:**
  - A revised AI Spanish label commits one replacement to head; the response's new item reads origin `ai` and `supersedes` the old change with its decision.
  - A human-origin change answers 422 `not_revisable`; so does a `parent_added` change.
  - A stale `head_sha` answers 409 and commits nothing.
  - The model returns empty text: 502 `model_failed`, head unchanged, no ledger row.
  - A viewer answers 403; no LLM config answers 400; an exhausted budget answers 402.
  - A current value containing prompt-injection text stays inside the data block (prompt-safety test).
  - A revise of one synonym among three sets `superseded_by` on that synonym's mark only.
- **Verification:** tests pass with the provider mocked; no network call occurs.

### PR3: Review mode in Tree and Graph (ontokit-web)

Waits on: PR2's deployment before merge (the review UI calls endpoints that do not exist until then); PR1 merge order only (U11 builds on U1's hook, so build U11 after PR1's branch is available); PR #94 merge order only (KTD1). This is a separate PR from PR2 because it lives in another repository, and it waits for a deployment.

### U7. Client contract, fixture backend, and shared review session

- **Goal:** The web speaks every new API contract, the fixture backend implements them in memory, and one `useReviewSession` hook drives decisions for every view, with the List view unchanged.
- **Requirements:** R6, R15, R19, R20, R23, R25; KTD4, KTD5, KTD6, KTD8, KTD9.
- **Dependencies:** none (contracts in this plan).
- **Files:**
  - `lib/api/compare.ts` (new filter keys; tree, locate, next, preview, revise; `state`, `supersedes`; `CompareBackend` methods)
  - `lib/compare/fixtureBackend.ts` (implements the new methods, including counts, closure, overwrite guard, supersede, refs-moved)
  - `lib/compare/fixtures.ts` (demo items gain a hierarchy: parents for the 12 demo entities, one move, one removal, one multi-parent class)
  - `lib/hooks/useReviewSession.ts` (new)
  - `app/projects/[id]/compare/page.tsx` (uses the hook)
  - Tests: `__tests__/lib/compare/fixtureBackend.test.ts`, `__tests__/lib/hooks/useReviewSession.test.tsx` (new), `__tests__/app/project-compare.integration.test.tsx`
- **Approach:**
  1. Write the fixture backend's new behaviour test-first against the API contracts, so it doubles as the contract's executable spec for web tests.
  2. Extract decide, bulk (always via preview first), undo, revise, and Create pull request into the hook, with KTD8's retry rule.
  3. Switch the compare page to the hook. Only three List view integration tests change: the fetch stub gains the preview route; the stale-apply test becomes a dependency-change scenario under KTD7; clear-decisions sends `overwrite: true` with a decision filter and `expected_count` from preview. Every other List view test stays unchanged.
- **Execution note:** Characterise the compare page's current decide, bulk, and undo behaviour with the existing integration test before extracting.
- **Test scenarios:**
  - The fixture backend's tree endpoint counts a multi-parent class once at the shared ancestor.
  - Bulk accept through the hook previews first, sends `expected_count` only with overwrite, and never overwrites a rejection by default.
  - Undo writes `pending`, and the next `next` call returns that change.
  - A single-change accept with an empty closure that answers 409 with new SHAs is retried once with them; a second 409 surfaces an error.
  - A bulk accept that answers 409 with new SHAs sends no second bulk write: the hook calls preview again with the new SHAs and waits for the reviewer to re-confirm, and the new preview counts a change that arrived on the moved head.
  - A bulk failure reports how many changes were decided and exposes retry (R23).
  - The compare page's integration tests pass with only the three changes named in Approach.
- **Verification:** `npx vitest run` over the listed tests passes; `npm run type-check` and `npm run lint` pass.

### U8. Review mode, review bar, and entry points

- **Goal:** A reviewer enters review from the intake result, the project page, or the List view, works under one review bar across Tree and Graph, and exits back to their prior branch.
- **Requirements:** R4, R5, R6, R20, R21, R22, R23, R25; KTD8, KTD10; Assumptions (permissions, entering and leaving, unsaved edits, empty and large drafts, after Create pull request).
- **Dependencies:** U7.
- **Files:**
  - `components/review/ReviewBar.tsx` (new; reuses `ReviewProgress`, filter chips, `CreatePullRequest` from `components/compare/CompareControls.tsx`)
  - `components/review/ReviewModeProvider.tsx` (new: URL state, session, permissions)
  - `lib/review/reviewUrl.ts` (new: read and write review params)
  - `app/projects/[id]/editor/page.tsx` (bar between the header strip and the main layout, which subtracts the bar's height; review shortcuts in the registry; entry and exit)
  - `components/editor/standard/StandardEditorLayout.tsx`, `components/editor/developer/DeveloperEditorLayout.tsx` (graph view controllable from the bar)
  - Entry links: the draft-intake result, the project page, the List view header
  - Tests: `__tests__/lib/review/reviewUrl.test.ts`, `__tests__/components/review/ReviewBar.test.tsx`, `__tests__/app/project-editor-review.integration.test.tsx` (all new)
- **Approach:**
  1. The bar's view switch writes `view`; Graph lifts `showGraph`/`viewMode` into a controlled prop in each layout.
  2. Entry saves the prior branch and switches to head; drafts on head block entry (Assumptions).
  3. Bulk buttons open a confirmation built from the preview response, naming counts, closure, and reversals; Create pull request confirms the undecided count, then opens the pull request.
  4. Shortcuts join a "Review" category gated by `shouldFire` on review mode; decisions and count changes go through `useAnnounce`.
  5. The bar's stale count is a control that sets `decision=needs_renewal`; Next then walks those changes, and bulk accept under that filter renews them through the same preview and confirmation.
  6. Below the tablet breakpoint the bar keeps progress, Previous and Next, and Create pull request inline and folds filters and bulk actions into one "Filters and actions" popover with 44px touch targets; review shows one pane at a time.
- **Patterns to follow:** the editor page's merge-and-replace URL writes; `SourceRevisionConflictBanner` as a full-width strip; `ConfirmDialog`; the compare page's `role=status` live region.
- **Test scenarios:**
  - Opening `?review=1&base=main&head=ai-draft/x&language=es` shows the bar with "decided of total" from the summary and the language chip set.
  - Switching to List and back keeps the filters and `change`.
  - Exit with an unsaved inline edit asks keep or discard; Exit restores the saved prior branch.
  - Create pull request with 12 undecided says 12 will be left out, then shows "Pull request #N opened".
  - A viewer and a signed-out visitor see counts but no accept, reject, or Create pull request controls.
  - A filter matching nothing shows the empty message naming the filters and a working clear-filters action.
  - A 413 shows the too-large message; base equal to head shows "No changes to review" with Create pull request disabled.
  - Next and Previous shortcuts call `next` and move focus; the shortcut dialog lists them under "Review".
  - Next returning `null` announces "No more undecided changes in this filter" without wrapping; with zero undecided overall, the bar highlights Create pull request.
  - Clicking the stale count sets the `needs_renewal` filter.
  - At phone width the filters and bulk actions sit in the popover and remain reachable.
  - Reloading without `change` resumes at the localStorage position; a URL `change` wins.
- **Verification:** listed tests pass; type-check and lint pass.

### U9. Pruned review tree with markers and counts

- **Goal:** In review the tree shows only changed branches with roll-up counts, distinct markers, ghosts, decided state, and subtree bulk actions, and the full-tree switch keeps the markers.
- **Requirements:** R7, R8, R9, R10, R11, R12; KTD11, KTD12, KTD13; AE1, AE2, AE3.
- **Dependencies:** U8.
- **Files:**
  - `lib/hooks/useReviewTree.ts` (new: level-at-a-time loading from the tree endpoint; path expansion via locate)
  - `components/editor/shared/ChangedEntitiesContext.tsx` (marker vocabulary and label supplied by the provider)
  - `components/editor/shared/EntityTreeNode.tsx` (review markers, count badge, ghost and moved rows, decided state, row bulk menu)
  - `components/editor/shared/RecentChangesToggle.tsx` (stands down in review)
  - `components/editor/ClassTree.tsx`, `components/editor/standard/PropertyTree.tsx`, `components/editor/standard/IndividualList.tsx`
  - `lib/ontology/types.ts` (optional review fields on the tree node type)
  - Tests: `__tests__/lib/hooks/useReviewTree.test.ts` (new), `__tests__/components/editor/shared/EntityTreeNode.test.tsx`, `__tests__/components/editor/ClassTree.review.test.tsx` (new)
- **Approach:**
  1. Feed `ClassTree.filteredTree` from `useReviewTree`, which adds children as rows expand.
  2. Selecting a change from Next expands its `path` from locate.
  3. Markers use shape plus text label for each status and decision; ghost rows render struck through and select with `base` (KTD13).
  4. The row bulk action opens the same preview-driven confirmation as the bar, adding the multi-parent count.
  5. Properties use `kind=property`; Individuals show a flat filtered list; the bar shows "N only in List" from `unplaced`.
  6. After a decision, the selected entity and its ancestor path stay visible in their decided state until the reviewer selects another entity, presses Next or Previous, or changes a filter; only then do decided rows recede (R12). Focus stays on the decided row.
  7. A failed level load shows an inline error with Retry on that row.
- **Test scenarios:**
  - Covers AE1. With three changes under "Area of Law", only that root renders, showing count 3; the full-tree switch shows every root.
  - Covers AE2. "Design Patent Law" shows "moved from Industrial Design" under "Patent Law" and a struck-through ghost under "Industrial Design".
  - Covers AE3. The row action on "Forums and Venues" confirms 640 while 40 rows are loaded, and every affected row's count drops to 0 after the bulk call.
  - A row whose changes are all decided shows the decided state and no count.
  - Every marker exposes an accessible label naming the change and decision, never colour alone.
  - The 7-day recent-changes markers do not appear in review mode, and return after Exit.
  - Selecting a ghost requests class detail with the base ref.
  - Under the undecided filter, accepting the last undecided change on the selected class leaves that class visible and selected; pressing Next then removes it from the pruned tree.
  - A tree level that fails to load shows Retry on its row, and Retry loads it.
- **Verification:** listed tests pass; type-check and lint pass.

### U10. Inline changes in the detail pane

- **Goal:** A changed entity's changes appear inside the detail pane's usual sections with accept, reject, edit where allowed, dependency warnings, and Ask AI to revise.
- **Requirements:** R13, R14, R15, R16, R24; KTD6, KTD7, KTD13; AE4, AE5, AE7; F3.
- **Dependencies:** U8.
- **Files:**
  - `components/review/ReviewChangeRow.tsx` (new; reuses the before/after rendering in `components/compare/CompareChangeRow.tsx`)
  - `components/review/useEntityChanges.ts` (new: GET /compare with `entity` for the selection)
  - `components/editor/ClassDetailPanel.tsx`, plus the property and individual detail panels (rows slot into each section; ordinary edit and save disabled in review)
  - Tests: `__tests__/components/review/ReviewChangeRow.test.tsx` (new), `__tests__/components/editor/ClassDetailPanel.review.test.tsx` (new)
- **Approach:**
  1. Map each change type to its section: label and `skos:altLabel` to labels, definition, annotation by property, parents to Parent(s), edges to Relationship(s), entity added or removed to the panel header.
  2. Edit appears only on literal `_added`/`_changed` rows and records an accept with `edited_value`.
  3. Reject on an added class and any accept with unaccepted dependencies open the closure confirmation from preview.
  4. Superseded and stale states render on the row with a renew action.
- **Patterns to follow:** suggestion card labels ("Accept suggestion", "Reject suggestion"); `Section` header actions.
- **Test scenarios:**
  - Covers AE5. Editing an AI Spanish label and confirming shows "accepted with edit"; no source-save call fires.
  - Covers AE4. Rejecting the added class warns "4 dependent changes" and marks all five rejected.
  - Covers AE7. After revise, the row shows the new value with "earlier acceptance superseded" and an accept control; other rows unchanged.
  - A `parent_added` row and a removal row offer accept and reject only.
  - Unchanged fields still render beside changed rows.
  - Ask AI to revise is absent on human-origin rows and for viewers.
  - A revise failure (502) shows an error and leaves the old proposal and its decision in place.
  - A failed change fetch shows an error with Retry inside the pane while unchanged fields stay visible.
- **Verification:** listed tests pass; type-check and lint pass.

### U11. Graph diff

- **Goal:** In review the graph marks added, removed, and changed nodes and edges around the focus class, selects on click, and offers a siblings switch.
- **Requirements:** R17, R18; KTD2, KTD13.
- **Dependencies:** U8, U1.
- **Base:** the PR3 branch after it merges U1's branch (`fix/graph-view-route-1204`, or its target once PR1 merges), so U1's graph hook exists in the worktree.
- **Files:**
  - `lib/graph/types.ts` (optional `change` on nodes and edges)
  - `lib/graph/reviewOverlay.ts` (new: merge compare items into graph data, adding ghost nodes and edges from `before`)
  - `components/graph/OntologyGraph.tsx`, `components/graph/OntologyNode.tsx`, `components/graph/OntologyEdge.tsx`, `components/graph/GraphLegend.tsx`
  - Tests: `__tests__/lib/graph/reviewOverlay.test.ts` (new), `__tests__/components/graph/OntologyGraph.review.test.tsx` (new)
- **Approach:**
  1. Fetch changes for the graph's entities with the `entity` filter in batches of 50.
  2. Overlay before layout; ghosts come from `parent_removed`/`edge_removed`.
  3. The siblings switch adds children of the focus's parents, including added classes from the tree endpoint.
  4. Clicking a node selects it through the editor's navigation and keeps review state.
- **Test scenarios:**
  - An `entity_added` child renders with the added style and legend entry; a `parent_removed` edge renders as a dashed ghost edge.
  - A class with only label changes renders with the changed marker.
  - Clicking a ghost node selects it with the base ref.
  - The siblings switch adds a new sibling class from the draft; off by default.
  - Outside review mode the graph renders exactly as U1 left it.
  - Markers carry text labels for screen readers.
- **Verification:** listed tests pass; type-check and lint pass.

### U12. Review-mode browser test

- **Goal:** One synthetic browser run proves the review flows end to end on the demo project: Tree, detail pane, List, and the bar at desktop and phone widths, and the Graph at desktop width only (a phone-optimised graph stays deferred).
- **Requirements:** F1, F2, F3; R22 (focus and announcements), R23.
- **Dependencies:** U9, U10, U11.
- **Owner:** the orchestrator or a Claude worker on the home box, not a sandboxed Codex worker: it needs a browser and a dev server.
- **Files:** `playwright.review-mode.config.ts`, `ui-tests/review-mode.spec.ts` (new).
- **Approach:** combine the tree-markers spec's `page.route` stubs for editor APIs with the fixture compare backend on the demo project id, on a port from the 8700–9999 range.
- **Test scenarios:**
  - F1: set language "es" and origin AI, spot-check two rows, accept all shown, Create pull request.
  - F2: reject a new class from the detail pane and see dependents rejected; accept a branch from the tree row.
  - F3: Ask AI to revise and see the superseded state.
  - Keyboard: Next moves focus to the next change and the live region announces it.
- **Verification:** the spec passes on both projects; screenshots inspected.

---

## Verification Contract

| Gate | Command | Repo | Applies to |
|---|---|---|---|
| API unit tests | `uv run pytest tests/unit/test_compare_*.py tests/unit/test_llm_prompt_safety.py -q` | ontokit-api | U2–U6 |
| API full unit suite | `uv run pytest tests/unit -q` | ontokit-api | PR2 before push |
| API Postgres tests | `uv run pytest tests/integration/test_compare_decisions_postgres.py -q` with `DATABASE_URL` set | ontokit-api | U5, orchestrator only |
| API types and lint | `uv run mypy ontokit` and `uv run ruff check ontokit tests` (and `ruff format --check` on touched files only) | ontokit-api | U2–U6 |
| Migration | the migration parity test in `tests/unit/test_compare_decisions.py`; `alembic upgrade head` then `downgrade -1` against a scratch database | ontokit-api | U5 |
| Web unit tests | `npx vitest run <unit's test paths>`; `npm test -- --run` for the PR | ontokit-web | U7–U11 |
| Web types and lint | `npm run type-check` and `npm run lint` | ontokit-web | U7–U11 |
| Web build | `npm run build` | ontokit-web | PR3 before push |
| Browser | `npx playwright test --config playwright.review-mode.config.ts` | ontokit-web | U12, PR3 |
| Production graph | Open FOLIO's Graph signed out for "Patent Law" in a real browser after deploy; lineage renders | ontokit-web | U1 |

Per the owner's standing rule, these run locally on the home box against each PR's head commit, and PR bodies record command, counts, and exit status. No GitHub Actions workflow is added.

---

## Definition of Done

- Each unit's test scenarios exist as tests and pass, with its type, lint, and test gates green on the unit's final commit.
- PR2 passes the full API unit suite and the Postgres test, and `docs/api/compare.md` documents every new route, key, and state.
- PR3 passes the full web suite, build, and U12's browser spec at the widths U12 names, with screenshots inspected.
- The List view's integration tests pass after U7, with only the three changes U7 names.
- AE1 through AE8 each map to at least one passing test.
- Production renders FOLIO's Graph signed out after PR1 deploys.
- No dead-end or experimental code from abandoned approaches remains in either diff.

---

## Deferred / Open Questions

These entries are review items left for the author; they do not block implementation.

### From 2026-12-04 review

- **Graph diff cannot show removed child classes** — U11, graph diff (P2, whole-doc cross-model reviewer, confidence 75)

  If unchanged, the review graph never draws a class the draft removed beneath the focus class, because the graph is built from the head branch only and its overlay asks for changes on the head-side entities alone; R17's removed-node ghosts would then appear only for parents, not children.
  Change: have the overlay also load the base-side neighbourhood through U1's graph hook, union both sides' entity IRIs when fetching changes, and keep removed nodes and edges as ghosts before layout.
