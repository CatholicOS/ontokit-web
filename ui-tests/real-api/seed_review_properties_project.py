"""Seed one review project whose draft changes properties and individuals.

Companion to seed_review_project.py (classes). Run it the same way: with the
ontokit-api checkout as the working directory, DATABASE_URL and
GIT_REPOS_BASE_PATH set, and migrations applied. It prints the project ID.
The expectations in ui-tests/review-mode-real-api-properties.spec.ts follow
this draft, so change them together.

    uv run python <web checkout>/ui-tests/real-api/seed_review_properties_project.py
"""

import asyncio
import os
import sys
from uuid import uuid4

sys.dont_write_bytecode = True  # keep __pycache__ out of the web checkout
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

# Importing the class seed runs its loopback check before the API's modules load.
from seed_review_project import EX, RDFS, lit  # noqa: E402

from sqlalchemy import insert  # noqa: E402

from ontokit.core.config import settings  # noqa: E402
from ontokit.core.database import async_session_maker  # noqa: E402
from ontokit.git.bare_repository import BareGitRepositoryService  # noqa: E402
from ontokit.models.ai_proposed_statement import AIProposedStatement  # noqa: E402
from ontokit.models.project import Project, ProjectMember  # noqa: E402
from ontokit.services.compare_service import statement_hash  # noqa: E402

XSD = "http://www.w3.org/2001/XMLSchema#"
PREFIXES = (
    "@prefix owl: <http://www.w3.org/2002/07/owl#> .\n"
    "@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .\n"
    "@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .\n"
    "@prefix skos: <http://www.w3.org/2004/02/skos/core#> .\n"
    "@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .\n"
    f"@prefix ex: <{EX}> .\n"
)

# Statements both branches hold.
SHARED = """
ex:Agreement a owl:Class ; rdfs:label "Agreement" .
ex:Contract a owl:Class ; rdfs:subClassOf ex:Agreement ; rdfs:label "Contract" .
ex:Party a owl:Class ; rdfs:label "Party" .
ex:Person a owl:Class ; rdfs:subClassOf ex:Party ; rdfs:label "Person" .
ex:Lawyer a owl:Class ; rdfs:subClassOf ex:Person ; rdfs:label "Lawyer" .
ex:Organization a owl:Class ; rdfs:subClassOf ex:Party ; rdfs:label "Organization" .
ex:Court a owl:Class ; rdfs:subClassOf ex:Organization ; rdfs:label "Court" .
ex:Matter a owl:Class ; rdfs:label "Matter" .
ex:Document a owl:Class ; rdfs:label "Document" .

ex:governs a owl:ObjectProperty ; rdfs:label "governs" ; rdfs:range ex:Matter .
ex:hasParticipant a owl:ObjectProperty ; rdfs:label "has participant" .
ex:hasParty a owl:ObjectProperty ; rdfs:label "has party" ; rdfs:domain ex:Agreement ; rdfs:range ex:Party .
ex:hasSignatory a owl:ObjectProperty ; rdfs:label "has signatory" ; rdfs:range ex:Person .
ex:filedIn a owl:ObjectProperty ; rdfs:label "filed in" ; rdfs:domain ex:Document .
ex:represents a owl:ObjectProperty ; rdfs:label "represents" .
ex:representedBy a owl:ObjectProperty ; rdfs:label "represented by" .
ex:relatedTo a owl:ObjectProperty ; rdfs:label "related to" .

ex:hasDate a owl:DatatypeProperty ; rdfs:label "has date" .
ex:effectiveDate a owl:DatatypeProperty ; rdfs:label "effective date" ; rdfs:subPropertyOf ex:hasDate ; rdfs:domain ex:Contract .
ex:signedOn a owl:DatatypeProperty ; rdfs:label "signed on" .
ex:docketNumber a owl:DatatypeProperty ; rdfs:label "docket number" ; rdfs:range xsd:string .

ex:citation a owl:AnnotationProperty ; rdfs:label "citation" .

ex:AcmeCorp a owl:NamedIndividual , ex:Organization ; rdfs:label "Acme Corp" .
ex:JaneDoe a owl:NamedIndividual ; rdfs:label "Jane Doe" ; ex:represents ex:AcmeCorp .
ex:SmithVJones a owl:NamedIndividual , ex:Matter ; rdfs:label "Smith v. Jones" ; ex:docketNumber "24-cv-100" .
ex:AcmeLease a owl:NamedIndividual , ex:Contract ; rdfs:label "Acme lease" ; ex:hasParty ex:AcmeCorp .
"""

# Only on `main`: what the draft removes or replaces.
BASE_ONLY = """
ex:governs rdfs:domain ex:Contract .
ex:hasSignatory rdfs:subPropertyOf ex:hasParty .
ex:filedIn rdfs:range ex:Court .
ex:supersedes a owl:ObjectProperty ; rdfs:label "supersedes" ; rdfs:domain ex:Document .
ex:effectiveDate rdfs:range xsd:date .
ex:signedOn rdfs:subPropertyOf ex:hasDate .
ex:docketNumber rdfs:domain ex:Matter .
ex:pageCount a owl:DatatypeProperty ; rdfs:label "page count" ; rdfs:range xsd:integer .
ex:JaneDoe a ex:Person .
ex:AcmeLease ex:effectiveDate "2024-01-01"^^xsd:date .
ex:OldDocket a owl:NamedIndividual , ex:Document ; rdfs:label "Old docket" .
"""

# Only on `draft`, apart from the literals in ADDED.
DRAFT_ONLY = """
ex:governs rdfs:domain ex:Agreement .
ex:hasSignatory rdfs:subPropertyOf ex:hasParticipant .
ex:filedIn rdfs:range ex:Organization .
ex:represents owl:inverseOf ex:representedBy .
ex:relatedTo a owl:SymmetricProperty .
ex:assignedTo a owl:ObjectProperty ; rdfs:label "assigned to" ; rdfs:domain ex:Matter ; rdfs:range ex:Court .
ex:effectiveDate rdfs:range xsd:dateTime ; a owl:FunctionalProperty .
ex:signedOn rdfs:subPropertyOf ex:effectiveDate .
ex:docketNumber rdfs:domain ex:Document .
ex:terminationDate a owl:DatatypeProperty ; rdfs:label "termination date" ; rdfs:domain ex:Contract ; rdfs:range xsd:date .
ex:reviewNote a owl:AnnotationProperty ; rdfs:label "review note" .
ex:JaneDoe a ex:Lawyer .
ex:AcmeLease ex:governs ex:SmithVJones ; ex:hasParty ex:BetaLLC .
ex:BetaLLC a owl:NamedIndividual , ex:Organization ; rdfs:label "Beta LLC" .
"""

# (subject, predicate, value, language) literals the draft adds; the flag marks an AI proposal.
ADDED: list[tuple[str, str, str, str | None, bool]] = [
    ("governs", RDFS + "label", "rige", "es", True),
    ("governs", RDFS + "label", "régit", "fr", True),
    ("governs", RDFS + "label", "regelt", "de", False),
    ("effectiveDate", RDFS + "label", "fecha de vigencia", "es", True),
    ("effectiveDate", RDFS + "label", "date d'effet", "fr", False),
    ("effectiveDate", RDFS + "label", "Datum des Inkrafttretens", "de", True),
    ("citation", RDFS + "label", "cita", "es", True),
    ("AcmeCorp", RDFS + "label", "Corporación Acme", "es", True),
    ("AcmeCorp", RDFS + "label", "Société Acme", "fr", True),
    ("AcmeCorp", RDFS + "label", "Acme AG", "de", False),
    # Annotation properties in use, on a property and on an individual.
    ("governs", EX + "citation", "UCC § 2-201", None, False),
    ("AcmeLease", EX + "reviewNote", "Confirm the lease term.", "en", True),
]
# IRI-valued AI proposals: (subject, predicate, object).
ADDED_AI_LINKS = [
    ("governs", RDFS + "domain", "Agreement"),
    ("AcmeLease", EX + "governs", "SmithVJones"),
]


def turtle(branch_only: str, added: bool) -> str:
    literals = "\n".join(f"ex:{s} <{p}> {lit(v, lang)} ." for s, p, v, lang, _ in ADDED) if added else ""
    return "\n".join([PREFIXES, SHARED, branch_only, literals, ""])


def proposal(project_id, batch, subject, predicate, kind, value, language):
    return {
        "project_id": project_id,
        "batch_id": batch,
        "branch": "draft",
        "action": "add",
        "subject": EX + subject,
        "predicate": predicate,
        "object_kind": kind,
        "object_value": value,
        "language": language,
        "statement_hash": statement_hash(EX + subject, predicate, kind, value, language, None),
        "source": "draft_intake",
        "user_id": "smoke-editor",
    }


async def main() -> None:
    project_id = uuid4()
    git = BareGitRepositoryService(base_path=settings.git_repos_base_path)
    git.initialize_repository(
        project_id,
        turtle(BASE_ONLY, False).encode(),
        "ontology.ttl",
        "Smoke",
        "smoke@example.test",
        "Seed base",
    )
    git.create_branch(project_id, "draft", "main")
    git.commit_changes(
        project_id,
        turtle(DRAFT_ONLY, True).encode(),
        "ontology.ttl",
        "Draft: properties and individuals",
        branch_name="draft",
    )
    batch = uuid4()
    rows = [proposal(project_id, batch, s, p, "literal", v, lang) for s, p, v, lang, ai in ADDED if ai]
    rows += [proposal(project_id, batch, s, p, "iri", EX + o, None) for s, p, o in ADDED_AI_LINKS]
    async with async_session_maker() as db:
        db.add(
            Project(
                id=project_id,
                name="Legal properties review",
                owner_id="smoke-editor",
                is_public=True,
                source_file_path="ontology.ttl",
            )
        )
        await db.flush()
        db.add_all(
            [
                ProjectMember(project_id=project_id, user_id="smoke-editor", role="owner"),
                ProjectMember(project_id=project_id, user_id="smoke-viewer", role="viewer"),
            ]
        )
        await db.flush()
        await db.execute(insert(AIProposedStatement), rows)
        await db.commit()
    print(project_id)


if __name__ == "__main__":
    asyncio.run(main())
