# Review mode against the real API: properties and individuals

`ui-tests/review-mode-real-api-properties.spec.ts` walks review mode for object, data, and annotation properties and for individuals against a running ontokit-api. It runs beside the class spec under `playwright.review-mode.config.ts`; the stack and sign-in recipe live in `2026-12-04-review-mode-real-api-u12.md`.

## Run it

Start the stack as the U12 handoff describes, then:

```sh
REVIEW_API_DIR=<ontokit-api checkout> REVIEW_API_URL=http://127.0.0.1:8731 \
  npx playwright test --config playwright.review-mode.config.ts --trace off
```

The global setup seeds two projects per run: the class project (`seed_review_project.py`) and the properties project (`seed_review_properties_project.py`). Pass `REVIEW_PROJECT_ID` or `REVIEW_PROPERTIES_PROJECT_ID` to reuse one you seeded. With `GIT_REPOS_BASE_PATH` set, the last test also reads the pull request's branch from the bare repository.

## Seed

The properties draft holds 54 changes and 52 decisions (two sub-property moves count once each): 39 changes on properties, 15 on individuals, none on classes; 10 are AI proposals, two of them IRI-valued.

- **Object properties:** one added, one removed, es/fr/de labels, a domain change, a range change, a sub-property move, `owl:inverseOf` added, `owl:SymmetricProperty` added.
- **Data properties:** one added, one removed, es/fr/de labels, a domain change, a range change (`xsd:date` to `xsd:dateTime`), `owl:FunctionalProperty` added, a sub-property move.
- **Annotation properties:** one added, one relabelled, both used in the draft (on a property and on an individual).
- **Individuals:** one added, one removed, a type assertion changed, object and data property assertions added and removed, es/fr/de labels.

## What the run found, and what changed

- **Previous and Next skipped individuals.** The API walks the class and property hierarchies only, so J on the Individuals tab jumped to a property. The tab now walks its own list (`lib/compare/individualWalk.ts`).
- **Individual rows lacked the decision split.** A decided row read "all 4 changes decided"; it now adds "3 accepted, 1 rejected", as class and property rows do.
- **The graph said "Pick a class" beside a selected property or individual,** and could keep drawing the last class. It now says the graph draws classes and names the selected entity; the docked pane is labelled with that entity.
- **A branch a property moved out of said "a class moved out".** It says "a property" in the property tree.
- **A typed literal printed its full datatype IRI.** It prints `xsd:date`; `xsd:` joined the short-name prefixes, so ranges read `xsd:dateTime`.

## Graph with filters on

`ui-tests/review-mode-real-api-graph-filters.spec.ts` reads the class project with Spanish and AI filters in Graph view. The real API takes `entity` beside `language` and `origin` with no error; classes whose changes all fall outside the filters stay drawn, dimmed, and say "outside filters"; the canvas counts match the Tree's. It writes no decision and runs before the class spec. The web needed no change.

## Open

Each has a `test.fixme` in the properties spec.

- **A single move confirms as two changes.** The tree and the bar count a move as one decision; accepting it from the detail pane asks "Accept 2 changes?" because the API pairs the two parent statements. Classes behave the same. The fix belongs in `confirmationCopy` and the single-decision path of `useReviewSession`.
- **Accepting a removed entity leaves its other statements undecided.** Rejecting an added entity takes its label, domain, and range with it; accepting a removed one covers the declaration alone. A pull request made at that point keeps the label and range of a property (or the label and type of an individual) whose declaration is gone. Classes behave the same. The closure lives in the API.

- **The class spec stops at "rejecting an added class".** The API now answers that write with 409 `orphans_need_decision`, and the web has no handler until the orphan dialog (pull request 98) lands. The five class tests after it do not run. Nothing in this change touches that path.

## Not covered

- **Individuals in the API tree and walk:** `kind=individual` is not an API tree kind; the web lists individuals from the change list, 500 changes at most.
- **A data property assertion is named "Annotation added/removed".** The API classifies a literal-valued assertion on an individual as an annotation change.
- **Statement wording:** a domain change reads as two rows under Domain ("Agreement" added, "Contract" removed) with short names, not as one "Contract → Agreement" sentence. The graph message and IRI-valued rows show local names (`AcmeLease`), not labels.
- **Quick J then K:** a key pressed before the last step's URL commits steps from the older change. The spec waits for the row to take focus.
- **Phone layout, Developer layout, Ask AI to revise, and bulk actions from the Individuals list** (its rows carry no branch menu).
