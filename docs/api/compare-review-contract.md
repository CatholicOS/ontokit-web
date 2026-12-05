# Compare and review API

The wire contract comes from the API's `ontokit/api/routes/compare.py`,
`ontokit/api/routes/drafts.py`, and `ontokit/schemas/compare.py`.
Paths below are relative to `/api/v1/projects/{project_id}`. The API
expects a project UUID. Reads use optional authentication subject to project
access. Writes require authentication and an owner, admin, or editor role.

| Method and path | Request | Success |
| --- | --- | --- |
| `GET /compare` | Required `base` and `head` branch names or commit hashes. Repeated `change_type`, `language`, `origin`, `entity_type`, and `decision` filters. Optional opaque `cursor` (512 characters maximum) and `limit` (1–500, default 100). | Ref names and resolved SHAs, whole-comparison `summary`, filtered `total`, current `items`, nullable `next_cursor`. |
| `GET /compare/decisions` | `base` and `head`, optional `limit` (1–500, default 100) and 32-digit lowercase hex `cursor`. | Ref names and resolved SHAs, stored marks in change-ID order with `stale` and `orphaned` flags, and nullable `next_cursor`. |
| `PUT /compare/decisions` | Ref names and SHAs, and `decisions` with 1–500 entries. An entry has a lowercase hexadecimal `change_id`, `decision`, optional text `edited_value`, and optional `comment`. | `{ updated }`. |
| `POST /compare/decisions/bulk` | Ref names and SHAs, `filters`, `decision`, optional `comment`. | `{ updated }`. Replaces each matching mark, including any edit or comment. |
| `POST /compare/apply` | Ref names and SHAs, optional `title` (500 characters maximum) and `description` (20,000 maximum). | 201 with `branch`, `commit_sha`, `applied`, `pull_request_number`, and `pull_request_id`. Creates the PR into the base branch. |
| `POST /drafts` | Multipart `file`, optional `name`, `base`, and `model`. The base defaults to the project's default branch. | 201 with `branch`, `base`, `base_sha`, `head_sha`, `batch_id`, `changes`, `statements_recorded`, and API-relative `compare_url`. |

Compare values contain `kind` (`literal`, `iri`, or `blank`), `value`,
nullable `language`, and nullable `datatype`. Each item has a nullable
`before` and `after`, a predicate IRI (`property`, empty for anonymous
axioms), an optional `depends_on` change ID serialized as null when absent,
and a nullable nested `decision` with the mark and reviewer metadata.
The change-type enum includes `axiom_added` and `axiom_removed`. Entity
type is a nullable string. Language matching is case-insensitive.

Stored decisions are `accepted`, `rejected`, or `pending` (reset).
`undecided` is a filter for absent marks. Summary counts omit keys with
zero matches. A literal edit must be submitted with acceptance. It retains
the original statement origin in the response and carries the edited RDF
literal under `decision.edited_value`.

A cursor belongs to the refs' resolved commits and its filters. If an origin
or decision filter is active, the cursor also binds to the matching set. A
stale cursor returns 409 with a string `detail`. A write against moved refs returns
409 with `detail.message`, `detail.base_sha`, and `detail.head_sha`.
An apply conflict can also return 409 with a domain error string, including
stale accepted marks or acceptance changes during apply.
Apply requires a Turtle project, a base branch, at least one accepted change,
and acceptance of required new entities. Missing dependencies return 422
with `detail.missing_entity_changes`. Other 422s cover invalid input and
incompatible edits. Project access and missing refs or history can produce
401, 403, or 404. Large comparisons or uploads can produce 413. The server caps RDF input at
50 MiB and a serialized compare page at 8 MiB. The page can retry at a smaller
limit when the response itself is too large. Draft intake rejects
unsupported file media types with 415 and
can produce 429 for the daily AI limit, and draft and apply branch creation
can produce 503 on failure.

The AI revision action is a fixture-only preview. The real API currently
supplies AI proposals through draft intake. In the page, undo maps a previously
unmarked item to `pending`. The API exposes neither mark deletion nor an
atomic bulk-undo operation.
