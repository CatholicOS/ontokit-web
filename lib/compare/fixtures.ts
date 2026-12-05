import type { CompareChangeType, CompareEntityType, CompareItem, CompareOrigin, CompareTreeKind, CompareValue } from "@/lib/api/compare";
import { changeId } from "./changeId";

/**
 * A synthetic legal ontology compared with an AI-enriched draft of itself.
 * IRIs use the reserved `folio.example` host, as other UI fixtures do; no
 * values come from a real ontology.
 */

export const COMPARE_DEMO_PROJECT_ID = "compare-demo";
export const COMPARE_DEMO_LARGE_PROJECT_ID = "compare-demo-large";
/** The demo ontology plus a draft-added class with children, for the "children left without a parent" flow. */
export const COMPARE_DEMO_ORPHANS_PROJECT_ID = "compare-demo-orphans";
export const COMPARE_DEMO_BASE = "main";
export const COMPARE_DEMO_HEAD = "ai-draft/enrichment-2026-12-04";
export const COMPARE_DEMO_BATCH = "enrich-2026-12-04";

const NS = "https://folio.example/";
const RDFS = "http://www.w3.org/2000/01/rdf-schema#";
const SKOS = "http://www.w3.org/2004/02/skos/core#";
export const PROPERTY = {
  label: `${RDFS}label`,
  definition: `${SKOS}definition`,
  altLabel: `${SKOS}altLabel`,
  subClassOf: `${RDFS}subClassOf`,
  seeAlso: `${RDFS}seeAlso`,
  related: `${SKOS}related`,
} as const;

interface Entity { iri: string; type: CompareEntityType; label: string }
const entity = (local: string, label: string, type: CompareEntityType = "class"): Entity => ({ iri: `${NS}${local}`, type, label });

const E = {
  contract: entity("Contract", "Contract"),
  lease: entity("Lease", "Lease"),
  tenant: entity("Tenant", "Tenant"),
  landlord: entity("Landlord", "Landlord"),
  arbitration: entity("Arbitration", "Arbitration"),
  mediation: entity("Mediation", "Mediation"),
  courtDecision: entity("CourtDecision", "Court decision"),
  statute: entity("Statute", "Statute"),
  rentEscalation: entity("RentEscalationClause", "Rent escalation clause"),
  hasParty: entity("hasParty", "has party", "property"),
  securityDeposit: entity("SecurityDeposit", "Security deposit"),
  sampleLease: entity("SampleLease2026", "Sample lease 2026", "individual"),
  latePaymentFee: entity("LatePaymentFee", "Late payment fee"),
};

/**
 * One entity's place in the fixture hierarchy. `base` and `head` list its
 * parents on each side; `null` means the entity does not exist on that side.
 */
export interface FixtureNode {
  iri: string;
  label: string;
  kind: CompareTreeKind | "individual";
  base: string[] | null;
  head: string[] | null;
}

/**
 * The demo ontology's hierarchy on both sides of the comparison. It holds one
 * move (Security deposit, from Payment to Contract), one removal (Late payment
 * fee), one added class (Rent escalation clause), and one class with two
 * parents (Lease, under Contract and Property interest).
 */
export function buildDemoHierarchy(): FixtureNode[] {
  const iri = (local: string) => `${NS}${local}`;
  const both = (target: { iri: string; label: string }, parents: string[]): FixtureNode =>
    ({ iri: target.iri, label: target.label, kind: "class", base: parents, head: parents });
  const group = (local: string, label: string, parents: string[] = [iri("LegalConcept")]) =>
    both({ iri: iri(local), label }, parents);
  return [
    group("LegalConcept", "Legal concept", []),
    group("Agreement", "Agreement"),
    group("PropertyInterest", "Property interest"),
    group("Payment", "Payment"),
    group("Party", "Party"),
    group("DisputeResolution", "Dispute resolution"),
    group("LegalSource", "Legal source"),
    both(E.contract, [iri("Agreement")]),
    both(E.lease, [E.contract.iri, iri("PropertyInterest")]),
    both(E.tenant, [iri("Party")]),
    both(E.landlord, [iri("Party")]),
    both(E.arbitration, [iri("DisputeResolution")]),
    both(E.mediation, [iri("DisputeResolution")]),
    both(E.courtDecision, [iri("LegalSource")]),
    both(E.statute, [iri("LegalSource")]),
    { iri: E.rentEscalation.iri, label: E.rentEscalation.label, kind: "class", base: null, head: [E.lease.iri] },
    { iri: E.securityDeposit.iri, label: E.securityDeposit.label, kind: "class", base: [iri("Payment")], head: [E.contract.iri] },
    { iri: E.latePaymentFee.iri, label: E.latePaymentFee.label, kind: "class", base: [iri("Payment")], head: null },
    { iri: E.hasParty.iri, label: E.hasParty.label, kind: "property", base: [], head: [] },
    { iri: E.sampleLease.iri, label: E.sampleLease.label, kind: "individual", base: [], head: [] },
  ];
}

interface Spec {
  entity: Entity;
  change_type: CompareChangeType;
  property?: string;
  language?: string;
  before?: string;
  after?: string;
  origin?: CompareOrigin;
}

function item(spec: Spec, batch: string | null = COMPARE_DEMO_BATCH, id?: string): CompareItem {
  const origin = spec.origin ?? "ai";
  const property = spec.property ?? (/^entity_/.test(spec.change_type) ? "http://www.w3.org/1999/02/22-rdf-syntax-ns#type" : "");
  const language = spec.language ?? null;
  const before = spec.before ?? null;
  const after = spec.after ?? null;
  const kind = /^(label|definition|annotation)_/.test(spec.change_type) ? "literal" : "iri";
  const value = (text: string | null): CompareValue | null =>
    text === null ? null : { kind, value: text, language, datatype: null };
  return {
    change_id: id ?? changeId(spec.entity.iri, spec.change_type, property, language, after ?? before),
    entity: { ...spec.entity },
    change_type: spec.change_type,
    property,
    language,
    before: value(before),
    after: value(after),
    origin,
    batch_id: origin === "human" ? null : batch,
    decision: null,
    depends_on: null,
  };
}

const translations: Array<[Entity, Record<"es" | "fr" | "de", string>]> = [
  [E.contract, { es: "Contrato", fr: "Contrat", de: "Vertrag" }],
  [E.lease, { es: "Arrendamiento", fr: "Bail", de: "Mietvertrag" }],
  [E.tenant, { es: "Inquilino", fr: "Locataire", de: "Mieter" }],
  [E.landlord, { es: "Arrendador", fr: "Bailleur", de: "Vermieter" }],
  [E.arbitration, { es: "Arbitraje", fr: "Arbitrage", de: "Schiedsverfahren" }],
  [E.mediation, { es: "Mediación", fr: "Médiation", de: "Mediation" }],
  [E.courtDecision, { es: "Resolución judicial", fr: "Décision de justice", de: "Gerichtsentscheidung" }],
  [E.statute, { es: "Ley", fr: "Loi", de: "Gesetz" }],
  [E.securityDeposit, { es: "Fianza", fr: "Dépôt de garantie", de: "Mietkaution" }],
];

const LONG_DEFINITION =
  "A clause in a lease that increases the periodic rent by a stated amount, by a stated percentage, or by reference to a published price index, " +
  "on dates the lease sets out. The clause usually names the index, the base period, any floor or ceiling on each increase, and the notice the landlord must give " +
  "before an increase takes effect. Courts read these clauses against the drafter when the index or the base period is ambiguous.";

export function buildDemoItems(): CompareItem[] {
  const specs: Spec[] = [];
  for (const [target, labels] of translations) {
    for (const language of ["es", "fr", "de"] as const) {
      specs.push({ entity: target, change_type: "label_added", property: PROPERTY.label, language, after: labels[language] });
    }
  }
  specs.push(
    { entity: E.rentEscalation, change_type: "entity_added", after: "http://www.w3.org/2002/07/owl#Class" },
    { entity: E.rentEscalation, change_type: "label_added", property: PROPERTY.label, language: "en", after: "Rent escalation clause" },
    // German, not Spanish: accepting this label pulls in the added class, and the List view's Spanish walkthrough stays closure-free.
    { entity: E.rentEscalation, change_type: "label_added", property: PROPERTY.label, language: "de", after: "Mietanpassungsklausel" },
    { entity: E.rentEscalation, change_type: "parent_added", property: PROPERTY.subClassOf, after: E.lease.iri },
    { entity: E.rentEscalation, change_type: "definition_added", property: PROPERTY.definition, language: "en", after: LONG_DEFINITION },
    { entity: E.lease, change_type: "definition_added", property: PROPERTY.definition, language: "en", after: "A contract that grants a tenant the right to occupy property owned by a landlord for a term, in exchange for rent." },
    { entity: E.tenant, change_type: "annotation_added", property: PROPERTY.altLabel, language: "en", after: "Lessee" },
    { entity: E.landlord, change_type: "annotation_added", property: PROPERTY.altLabel, language: "en", after: "Lessor" },
    { entity: E.lease, change_type: "edge_added", property: PROPERTY.seeAlso, after: E.securityDeposit.iri },
    { entity: E.arbitration, change_type: "edge_added", property: PROPERTY.seeAlso, after: E.mediation.iri },
    { entity: E.mediation, change_type: "edge_added", property: PROPERTY.seeAlso, after: E.arbitration.iri },
    { entity: E.courtDecision, change_type: "edge_added", property: PROPERTY.related, after: E.statute.iri },
    { entity: E.securityDeposit, change_type: "parent_added", property: PROPERTY.subClassOf, after: E.contract.iri },
    { entity: E.securityDeposit, change_type: "parent_removed", property: PROPERTY.subClassOf, before: `${NS}Payment`, origin: "human" },
    { entity: E.hasParty, change_type: "label_changed", property: PROPERTY.label, language: "en", before: "party", after: "has party", origin: "human" },
    { entity: E.hasParty, change_type: "label_added", property: PROPERTY.label, language: "es", after: "tiene parte" },
    { entity: E.sampleLease, change_type: "edge_removed", property: PROPERTY.seeAlso, before: `${NS}DraftTemplate`, origin: "human" },
    { entity: E.sampleLease, change_type: "label_added", property: PROPERTY.label, language: "es", after: "Arriendo modelo 2026" },
    { entity: E.latePaymentFee, change_type: "entity_removed", before: "http://www.w3.org/2002/07/owl#Class" },
    { entity: E.statute, change_type: "definition_changed", property: PROPERTY.definition, language: "en", before: "A law.", after: "A written law enacted by a legislature." },
  );
  const rows = specs.map((spec) => item(spec));
  const added = rows.find((row) => row.change_type === "entity_added")!;
  return rows.map((row) => row !== added && row.entity.iri === added.entity.iri
    ? { ...row, depends_on: added.change_id }
    : row);
}

const ORPHAN_CASE = {
  sublease: entity("Sublease", "Sublease"),
  residential: entity("ResidentialSublease", "Residential sublease"),
  commercial: entity("CommercialSublease", "Commercial sublease"),
  deposit: entity("SubleaseDeposit", "Sublease deposit"),
};

/**
 * The demo hierarchy plus the orphan case, shaped like the API's review seed:
 * the draft adds Sublease under Lease, two children whose only parent is
 * Sublease, and Sublease deposit, which also sits under Payment.
 */
export function buildOrphanDemoHierarchy(): FixtureNode[] {
  const { sublease, residential, commercial, deposit } = ORPHAN_CASE;
  const added = (target: Entity, parents: string[]): FixtureNode =>
    ({ iri: target.iri, label: target.label, kind: "class", base: null, head: parents });
  return [
    ...buildDemoHierarchy(),
    added(sublease, [E.lease.iri]),
    added(residential, [sublease.iri]),
    added(commercial, [sublease.iri]),
    added(deposit, [sublease.iri, `${NS}Payment`]),
  ];
}

export function buildOrphanDemoItems(): CompareItem[] {
  const { sublease, residential, commercial, deposit } = ORPHAN_CASE;
  const rows: CompareItem[] = [];
  // A person added Sublease; the AI proposed the classes under it. An origin filter can then reject the parent alone.
  const declare = (target: Entity, parents: string[], origin: CompareOrigin = "ai") => {
    const declaration = item({ entity: target, change_type: "entity_added", after: "http://www.w3.org/2002/07/owl#Class", origin });
    rows.push(
      declaration,
      { ...item({ entity: target, change_type: "label_added", property: PROPERTY.label, language: "en", after: target.label, origin }), depends_on: declaration.change_id, depends_on_ids: [declaration.change_id] },
    );
    for (const parent of parents) {
      // A link to another added class needs both declarations, as the API reports it.
      const other = rows.find((row) => row.change_type === "entity_added" && row.entity.iri === parent);
      const needs = [declaration.change_id, ...(other ? [other.change_id] : [])];
      rows.push({ ...item({ entity: target, change_type: "parent_added", property: PROPERTY.subClassOf, after: parent, origin }), depends_on: needs[0], depends_on_ids: needs });
    }
  };
  declare(sublease, [E.lease.iri], "human");
  declare(residential, [sublease.iri]);
  declare(commercial, [sublease.iri]);
  declare(deposit, [sublease.iri, `${NS}Payment`]);
  return [...buildDemoItems(), ...rows];
}

/** Better wording the mocked AI returns for a revise request, keyed by entity local name + language. */
export const DEMO_REVISIONS: Record<string, string> = {
  "Lease|es": "Contrato de arrendamiento",
  "Lease|de": "Mietvertrag (Wohnraum)",
  "SecurityDeposit|es": "Depósito en garantía",
  "Statute|es": "Ley (norma con rango de ley)",
  "CourtDecision|fr": "Décision juridictionnelle",
};

export function demoRevisionFor(current: CompareItem, round: number) {
  const local = current.entity.iri.slice(current.entity.iri.lastIndexOf("/") + 1);
  const value = current.decision?.edited_value?.value ?? current.after?.value ?? "";
  return DEMO_REVISIONS[`${local}|${current.language ?? ""}`] ?? `${value} (revision ${round})`;
}

const LARGE_TYPES: CompareChangeType[] = ["label_added", "label_added", "label_added", "definition_added", "edge_added", "annotation_added", "parent_added"];
const LARGE_LANGUAGES = ["es", "fr", "de", "it", "pt"];

/** 50,000 synthetic changes over 10,000 entities: the scale the page must hold. */
export function buildLargeItems(count = 50_000): CompareItem[] {
  const items: CompareItem[] = [];
  for (let index = 0; index < count; index += 1) {
    const number = Math.floor(index / 5);
    const target = entity(`Concept${String(number).padStart(5, "0")}`, `Concept ${number}`);
    const change_type = LARGE_TYPES[index % LARGE_TYPES.length];
    const literal = change_type === "label_added" || change_type === "definition_added" || change_type === "annotation_added";
    const language = literal ? LARGE_LANGUAGES[index % LARGE_LANGUAGES.length] : undefined;
    items.push(item({
      entity: target,
      change_type,
      property: change_type === "label_added" ? PROPERTY.label
        : change_type === "definition_added" ? PROPERTY.definition
        : change_type === "annotation_added" ? PROPERTY.altLabel
        : change_type === "edge_added" ? PROPERTY.seeAlso : PROPERTY.subClassOf,
      language,
      after: literal ? `Concept ${number} value ${index}` : `${NS}Concept${String((number + 1) % 10_000).padStart(5, "0")}`,
      origin: index % 11 === 0 ? "human" : "ai",
    }, "synthetic-large", index.toString(16).padStart(32, "0")));
  }
  return items;
}
