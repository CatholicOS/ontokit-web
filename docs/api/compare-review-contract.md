# Compare and review: web contract (2026-12-04)

The ontokit-api session owns this contract. The web client (`lib/api/compare.ts`) codes against the shape below. Items marked **proposed** extend the handoff sketch because the web units need them; the API session should adopt them or answer with a better shape.

## Read: entity-level compare

`GET /api/v1/projects/{id}/compare?base=&head=&cursor=&limit=&change_type=&language=&origin=&entity_type=&decision=`

- Repeat a key for several values (`language=es&language=fr`). Values within one key are OR; keys are AND.
- `limit` defaults to 100; the web caps it at 500.
- `decision` (**proposed**) takes `accepted`, `rejected`, or `undecided`.

```json
{
  "base": "main",
  "head": "ai-draft/enrichment-2026-12-04",
  "base_sha": "…40 hex…",
  "head_sha": "…40 hex…",
  "summary": {
    "by_change_type": { "label_added": 30 },
    "by_language": { "es": 11 },
    "by_origin": { "human": 3, "ai": 42 },
    "by_decision": { "accepted": 0, "rejected": 0, "undecided": 45 },
    "entities_changed": 12,
    "total_changes": 45
  },
  "matching_count": 45,
  "items": [{
    "change_id": "chg_…",
    "entity": { "iri": "https://…/Lease", "type": "class", "label": "Lease" },
    "change_type": "label_added",
    "property": "http://www.w3.org/2000/01/rdf-schema#label",
    "language": "es",
    "before": null,
    "after": "Arrendamiento",
    "origin": "ai",
    "batch_id": "enrich-2026-12-04",
    "decision": null,
    "edited_value": null
  }],
  "next_cursor": "opaque"
}
```

- `summary` covers the whole base…head diff and ignores the filters. `matching_count` (**proposed**) counts the filtered set across every page, which the bulk buttons and pager need.
- `summary.by_decision`, `items[].decision`, and `items[].edited_value` (**proposed**) join the reviewer marks, so a page of 100 rows renders without a second call.
- `origin` reads `ai_edited` when a reviewer has edited an `ai` change.
- Items sort by entity label, then IRI, then change type, then language, so one entity's changes stay together.
- `change_type` values: `entity_added | entity_removed | label_added | label_changed | label_removed | definition_added | definition_changed | definition_removed | annotation_added | annotation_changed | annotation_removed | parent_added | parent_removed | edge_added | edge_removed`. The sketch's `definition_*` and `annotation_*` expand to `_added`, `_changed`, and `_removed`.
- `change_id` stays stable for the same base and head. The web treats it as opaque.
- Errors: 404 means an unknown ref; 422 means bad filters or a bad cursor.

## Write: decisions (all **proposed**; API unit 4)

Every write carries the pair `{ base, head, base_sha, head_sha }`. **If `head_sha` no longer matches the head, the API answers 409** (`detail.code = "COMPARE_HEAD_MOVED"`). The page then offers a reload and keeps the saved marks.

| Call | Body | Response |
| --- | --- | --- |
| `PUT …/compare/decisions` | pair + `marks: [{ change_id, decision: "accepted" \| "rejected" \| null, edited_value: string \| null }]` | `{ by_decision, previous: Mark[] }` |
| `POST …/compare/decisions/by-filter` | pair + `decision` + `filters: { change_type[], language[], origin[], entity_type[], decision[] }` | `{ by_decision, previous: Mark[], affected }` |
| `POST …/compare/pull-request` | pair + `title` | `{ pr_number, accepted_count, branch }` (API unit 5) |
| `POST …/compare/revisions` | pair + `change_ids` (≤ 200) + `instruction` (≤ 2,000 chars) | `{ batch_id, head_sha, items: CompareItem[], replaced_change_ids }` |

- `previous` returns each altered mark as it stood before the call. Undo replays it through `PUT …/decisions`, so the API needs no undo endpoint.
- A mark of `{ decision: null, edited_value: null }` clears the stored mark.
- `edited_value` holds at most 10,000 characters. Reviewers edit only literal values (labels, definitions, annotations).
- Revisions land on the head as new AI proposals in a new batch. They replace the changes they revise and start undecided. Nothing applies until a reviewer accepts it.

## Refs

The ref pickers read `GET …/branches` (`items[].name`, `default_branch`). The base defaults to the default branch; the head stays empty until the reviewer picks one.
