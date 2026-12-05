"""Seed one review project (about 40 classes) for the real-API review-mode spec.

Run with the ontokit-api checkout as the working directory, with DATABASE_URL
and GIT_REPOS_BASE_PATH set and migrations applied. It imports the API's own
modules, writes a `main` branch and a `draft` branch, and prints the project
ID. `smoke-editor` owns the project; `smoke-viewer` is a viewer. The spec's
expectations follow this draft, so change them together.

    uv run python <web checkout>/ui-tests/real-api/seed_review_project.py
"""

import asyncio
import ipaddress
import os
import sys
from urllib.parse import urlsplit
from uuid import uuid4


def refuse_non_loopback_database(url: str | None) -> None:
    """Exit unless `url` names a loopback host; the seed writes projects and branches.

    Runs before the API's modules load, so a wrong DATABASE_URL never opens a connection.
    A socket-path URL (no host) counts as local; a missing or unreadable URL does not.
    """
    if not url:
        sys.exit("Refusing to seed: DATABASE_URL is not set.")
    try:
        parts = urlsplit(url)
        host = (parts.hostname or "").lower()
        # `?host=/var/run/postgresql` names a local socket directory.
        socket_dir = any(entry.startswith("host=/") for entry in parts.query.split("&"))
    except ValueError:
        sys.exit("Refusing to seed: DATABASE_URL could not be read.")
    if not host and socket_dir:
        return
    try:
        loopback = host == "localhost" or ipaddress.ip_address(host).is_loopback
    except ValueError:
        loopback = False
    if not loopback:
        sys.exit(f"Refusing to seed: DATABASE_URL host {host or '(none)'!r} is not a loopback host.")


refuse_non_loopback_database(os.environ.get("DATABASE_URL"))

from sqlalchemy import insert

from ontokit.core.config import settings
from ontokit.core.database import async_session_maker
from ontokit.git.bare_repository import BareGitRepositoryService
from ontokit.models.ai_proposed_statement import AIProposedStatement
from ontokit.models.project import Project, ProjectMember
from ontokit.services.compare_service import statement_hash

EX = "http://example.test/law/"
RDFS = "http://www.w3.org/2000/01/rdf-schema#"
SKOS = "http://www.w3.org/2004/02/skos/core#"
PREFIXES = (
    "@prefix owl: <http://www.w3.org/2002/07/owl#> .\n"
    "@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .\n"
    "@prefix skos: <http://www.w3.org/2004/02/skos/core#> .\n"
    f"@prefix ex: <{EX}> .\n"
)

# name -> (parents, label)
CLASSES: dict[str, tuple[list[str], str]] = {
    "LegalConcept": ([], "Legal Concept"),
    "Actor": (["LegalConcept"], "Actor"),
    "Person": (["Actor"], "Person"),
    "Lawyer": (["Person"], "Lawyer"),
    "Judge": (["Person"], "Judge"),
    "Organization": (["Actor"], "Organization"),
    "Corporation": (["Organization"], "Corporation"),
    "Partnership": (["Organization"], "Partnership"),
    "Nonprofit": (["Organization"], "Nonprofit"),
    "Court": (["Organization"], "Court"),
    "TrialCourt": (["Court"], "Trial Court"),
    "AppellateCourt": (["Court"], "Appellate Court"),
    "Document": (["LegalConcept"], "Document"),
    "Contract": (["Document"], "Contract"),
    "Lease": (["Contract"], "Lease"),
    "EmploymentAgreement": (["Contract"], "Employment Agreement"),
    "NondisclosureAgreement": (["Contract"], "Nondisclosure Agreement"),
    "Pleading": (["Document"], "Pleading"),
    "Complaint": (["Pleading"], "Complaint"),
    "Answer": (["Pleading"], "Answer"),
    "Motion": (["Pleading", "Filing"], "Motion"),
    "Brief": (["Document"], "Brief"),
    "Statute": (["Document"], "Statute"),
    "Event": (["LegalConcept"], "Event"),
    "Hearing": (["Event"], "Hearing"),
    "Trial": (["Event"], "Trial"),
    "Filing": (["Event"], "Filing"),
    "Deposition": (["Event"], "Deposition"),
    "Matter": (["LegalConcept"], "Matter"),
    "Litigation": (["Matter"], "Litigation"),
    "CivilLitigation": (["Litigation"], "Civil Litigation"),
    "CriminalProsecution": (["Litigation"], "Criminal Prosecution"),
    "Transaction": (["Matter"], "Transaction"),
    "Merger": (["Transaction"], "Merger"),
    "Remedy": (["LegalConcept"], "Remedy"),
    "Damages": (["Remedy"], "Damages"),
    "Injunction": (["Remedy"], "Injunction"),
    "AreaOfLaw": (["LegalConcept"], "Area of Law"),
    "ContractLaw": (["AreaOfLaw"], "Contract Law"),
    "TortLaw": (["AreaOfLaw"], "Tort Law"),
    "PropertyLaw": (["AreaOfLaw"], "Property Law"),
    "WritOfAssistance": (["Document"], "Writ of Assistance"),
    # Appeal moves out of Proceeding, which then holds nothing else the draft changes.
    "Proceeding": (["LegalConcept"], "Proceeding"),
    "Appeal": (["Proceeding"], "Appeal"),
}

BASE_EXTRA = """
ex:Contract skos:definition "An agreement between parties." .
ex:Corporation skos:altLabel "Corp" .
ex:Damages rdfs:seeAlso ex:TortLaw .
ex:Trial skos:definition "A formal examination of evidence before a court." .
"""

# (subject, predicate, value, language) literals the draft adds; AI marks the origin.
ADDED: list[tuple[str, str, str, str | None, bool]] = [
    # Spanish, French, and German labels (translations)
    ("Contract", RDFS + "label", "Contrato", "es", True),
    ("Contract", RDFS + "label", "Contrat", "fr", True),
    ("Contract", RDFS + "label", "Vertrag", "de", True),
    ("Court", RDFS + "label", "Tribunal", "es", True),
    ("Court", RDFS + "label", "Tribunal", "fr", True),
    ("Court", RDFS + "label", "Gericht", "de", True),
    ("Lease", RDFS + "label", "Arrendamiento", "es", True),
    ("Lease", RDFS + "label", "Bail", "fr", False),
    ("Damages", RDFS + "label", "Daños y perjuicios", "es", True),
    ("Damages", RDFS + "label", "Schadensersatz", "de", False),
    ("Trial", RDFS + "label", "Juicio", "es", True),
    ("Trial", RDFS + "label", "Procès", "fr", True),
    ("Judge", RDFS + "label", "Juez", "es", False),
    ("Judge", RDFS + "label", "Richter", "de", True),
    ("Complaint", RDFS + "label", "Demanda", "es", True),
    ("Merger", RDFS + "label", "Fusion", "fr", True),
    # Synonyms
    ("Lawyer", SKOS + "altLabel", "Attorney", "en", False),
    ("Lawyer", SKOS + "altLabel", "Counsel", "en", True),
    ("NondisclosureAgreement", SKOS + "altLabel", "NDA", None, False),
    # Definitions
    ("Injunction", SKOS + "definition", "A court order that requires or forbids an act.", "en", True),
    ("Lease", SKOS + "definition", "A contract that grants the use of property for a term.", "en", True),
    ("Mediation", SKOS + "definition", "A neutral helps the parties reach their own agreement.", "en", True),
]


def lit(value: str, lang: str | None) -> str:
    quoted = '"' + value.replace('"', '\\"') + '"'
    return f"{quoted}@{lang}" if lang else quoted


def turtle(classes: dict[str, tuple[list[str], str]], extra: str) -> str:
    lines = [PREFIXES]
    for name, (parents, label) in classes.items():
        parts = [f"ex:{name} a owl:Class"]
        parts += [f"rdfs:subClassOf ex:{p}" for p in parents]
        parts.append(f"rdfs:label {lit(label, None)}")
        lines.append(" ; ".join(parts) + " .")
    lines.append(extra)
    return "\n".join(lines)


def draft_classes() -> dict[str, tuple[list[str], str]]:
    d = {k: (list(p), label) for k, (p, label) in CLASSES.items()}
    del d["WritOfAssistance"]  # removed class
    d["Brief"] = (["Pleading"], "Brief")  # pure move: Document -> Pleading
    d["Appeal"] = (["Litigation"], "Appeal")  # pure move out of an otherwise unchanged branch
    d["Statute"] = (["Document"], "Statute or Code")  # label change
    d["Lease"] = (["Contract", "PropertyLaw"], "Lease")  # gains a second parent
    # An added class with children
    d["DisputeResolution"] = (["Matter"], "Alternative Dispute Resolution")
    d["Arbitration"] = (["DisputeResolution"], "Arbitration")
    d["Mediation"] = (["DisputeResolution"], "Mediation")
    d["Subpoena"] = (["Document"], "Subpoena")  # an added leaf
    return d


DRAFT_EXTRA = (
    """
ex:Contract skos:definition "A legally enforceable agreement between two or more parties." .
ex:Trial skos:definition "A formal examination of evidence before a court." .
ex:Lease rdfs:seeAlso ex:PropertyLaw .
ex:Arbitration rdfs:seeAlso ex:Hearing .
"""
    + "\n".join(f"ex:{s} <{p}> {lit(v, lang)} ." for s, p, v, lang, _ in ADDED)
    + "\n"
)
# Removed in the draft: Corporation's "Corp" synonym, Damages seeAlso TortLaw,
# and the WritOfAssistance class.


async def main() -> None:
    project_id = uuid4()
    git = BareGitRepositoryService(base_path=settings.git_repos_base_path)
    git.initialize_repository(
        project_id,
        turtle(CLASSES, BASE_EXTRA).encode(),
        "ontology.ttl",
        "Smoke",
        "smoke@example.test",
        "Seed base",
    )
    git.create_branch(project_id, "draft", "main")
    git.commit_changes(
        project_id,
        turtle(draft_classes(), DRAFT_EXTRA).encode(),
        "ontology.ttl",
        "AI-enriched draft",
        branch_name="draft",
    )
    batch = uuid4()
    rows = []
    for s, p, v, lang, ai in ADDED:
        if not ai:
            continue
        rows.append(
            {
                "project_id": project_id,
                "batch_id": batch,
                "branch": "draft",
                "action": "add",
                "subject": EX + s,
                "predicate": p,
                "object_kind": "literal",
                "object_value": v,
                "language": lang,
                "statement_hash": statement_hash(EX + s, p, "literal", v, lang, None),
                "source": "draft_intake",
                "user_id": "smoke-editor",
            }
        )
    # The changed Contract definition is an AI proposal too.
    new_def = "A legally enforceable agreement between two or more parties."
    rows.append(
        {
            "project_id": project_id,
            "batch_id": batch,
            "branch": "draft",
            "action": "add",
            "subject": EX + "Contract",
            "predicate": SKOS + "definition",
            "object_kind": "literal",
            "object_value": new_def,
            "language": None,
            "statement_hash": statement_hash(
                EX + "Contract", SKOS + "definition", "literal", new_def, None, None
            ),
            "source": "draft_intake",
            "user_id": "smoke-editor",
        }
    )
    async with async_session_maker() as db:
        db.add(
            Project(
                id=project_id,
                name="Legal concepts review",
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
