"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { revisionsApi } from "@/lib/api/revisions";
import { compareKey } from "@/lib/hooks/useCompare";
import type { CompareItem } from "@/lib/api/compare";
import { changeTarget } from "@/lib/compare/format";
import { COMMENT_IRI, DEFINITION_IRI, LABEL_IRI, RELATIONSHIP_PROPERTY_IRIS, getAnnotationPropertyInfo } from "@/lib/ontology/annotationProperties";
import { getLocalName } from "@/lib/utils";
import { ReviewChangeRow } from "./ReviewChangeRow";
import type { ReviewModeValue } from "./ReviewModeProvider";
import { useEntityChanges } from "./useEntityChanges";

export const ALT_LABEL = "http://www.w3.org/2004/02/skos/core#altLabel";
const RDFS = "http://www.w3.org/2000/01/rdf-schema#";
const OWL = "http://www.w3.org/2002/07/owl#";
const TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";

type Kind = "class" | "property" | "individual";
const STRUCTURAL_SECTIONS = {
  class: new Map([
    [`${OWL}equivalentClass`, "equivalent"], [`${OWL}disjointWith`, "disjoint"],
  ]),
  property: new Map([
    [`${RDFS}domain`, "domain"], [`${RDFS}range`, "range"], [`${OWL}inverseOf`, "inverse"],
    [`${OWL}equivalentProperty`, "equivalent"], [`${OWL}propertyDisjointWith`, "disjoint"],
  ]),
  individual: new Map([
    [TYPE, "types"], [`${OWL}sameAs`, "sameAs"], [`${OWL}differentFrom`, "differentFrom"],
  ]),
};

function sectionFor(item: CompareItem, kind: Kind) {
  const target = changeTarget(item);
  if (target === "entity") return "header";
  if (target === "definition") return DEFINITION_IRI;
  if (target === "label") return item.property || LABEL_IRI;
  if (target === "annotation") {
    return RELATIONSHIP_PROPERTY_IRIS.has(item.property) && (item.after ?? item.before)?.kind === "iri"
      ? "relationships" : item.property || "annotations";
  }
  if (target === "parent") return "parents";
  const existing = STRUCTURAL_SECTIONS[kind].get(item.property);
  if (existing) return existing;
  if (kind === "individual" && target === "edge" && !RELATIONSHIP_PROPERTY_IRIS.has(item.property)) {
    return (item.after ?? item.before)?.kind === "literal" ? "dataProperties" : "objectProperties";
  }
  return "relationships";
}

export interface EntityReviewDetail {
  branch: string;
  revision?: string;
  sourceContent?: string;
  sourceError: boolean;
  annotationIris: string[];
  status: ReactNode;
  label?: string;
  has: (section: string) => boolean;
  rows: (section: string) => ReactNode;
  literals: <T extends { value: string; lang?: string | null }>(section: string, values: T[]) => T[];
  iris: (section: string, iris: string[], property?: string) => string[];
}

const EMPTY: CompareItem[] = [];

export function ReviewEntityDetail({ iri, kind, branch, review, source, children }: {
  iri: string;
  kind: Kind;
  branch?: string;
  review: ReviewModeValue;
  source?: { content: string; accessToken?: string };
  children: (detail: EntityReviewDetail) => ReactNode;
}) {
  const query = useEntityChanges(review, iri);
  const items = query.data ?? EMPTY;
  const { ghostRef, session, syncCurrent } = review;
  const selectedId = review.current?.change_id ?? review.state.change;
  const selectedItem = items.find((item) => item.change_id === selectedId);
  useEffect(() => {
    if (selectedItem) syncCurrent(selectedItem);
  }, [selectedItem, syncCurrent]);

  const fromBase = branch === ghostRef || items.some((item) => item.change_type === "entity_removed");
  const detailBranch = fromBase ? ghostRef : review.state.head;
  const revision = fromBase ? session.pair?.base_sha : session.pair?.head_sha;
  const ontologySource = useQuery({
    queryKey: [...compareKey(review.projectId, review.viewer), "source", revision, review.ontologyPath],
    enabled: !!source && !!revision && review.viewer !== null,
    staleTime: Infinity,
    retry: false,
    queryFn: () => revisionsApi.getFileAtVersion(review.projectId, revision!, source?.accessToken, review.ontologyPath),
  });

  const groups = useMemo(() => {
    const bySection = new Map<string, CompareItem[]>();
    for (const item of items) {
      const section = sectionFor(item, kind);
      const group = bySection.get(section) ?? [];
      group.push(item);
      bySection.set(section, group);
    }
    return bySection;
  }, [items, kind]);

  const parentChanges = groups.get("parents");
  const move = parentChanges?.some(({ change_type }) => change_type === "parent_added")
    && parentChanges.some(({ change_type }) => change_type === "parent_removed") ? parentChanges : undefined;
  const changedValue = (item: CompareItem) => fromBase ? item.before : item.after;
  // One row carries the "Needs parent" marker: the class's own declaration when the draft adds it.
  const flaggedId = (items.find((item) => item.needs_parent && item.change_type === "entity_added") ?? items.find((item) => item.needs_parent))?.change_id;
  const annotationIris = [...groups.keys()].filter((key) => key.includes(":") && ![LABEL_IRI, COMMENT_IRI, DEFINITION_IRI].includes(key));

  return children({
    branch: detailBranch,
    revision,
    sourceContent: ontologySource.data?.content ?? (branch === detailBranch ? source?.content : undefined),
    sourceError: ontologySource.isError,
    annotationIris,
    label: items[0]?.entity.label,
    status: query.isError ? (
      <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-red-700 dark:text-red-400">
        Could not load changes for this entity.
        <Button type="button" variant="outline" size="sm" aria-label="Retry loading changes" onClick={() => void query.refetch()}>Retry</Button>
      </div>
    ) : query.isLoading ? <p role="status" className="text-sm text-slate-500 dark:text-slate-400">Loading changes…</p> : null,
    has: (section) => groups.has(section),
    rows: (section) => {
      if (section === "parents" && move) {
        const actionItem = move.find((item) => item.change_id === selectedId) ?? move[0];
        return <ReviewChangeRow key={move[0].change_id} item={actionItem} move={move} needsParent={move.some((item) => item.change_id === flaggedId)} />;
      }
      return groups.get(section)?.map((item) => <ReviewChangeRow key={item.change_id} item={item} needsParent={item.change_id === flaggedId} />);
    },
    literals: (section, values) => {
      const changed = groups.get(section);
      return changed ? values.filter(({ value, lang }) => !changed.some((item) => {
        const term = changedValue(item);
        return term?.kind === "literal" && term.value === value && (term.language ?? "").toLowerCase() === (lang ?? "").toLowerCase();
      })) : values;
    },
    iris: (section, iris, property) => {
      const changed = groups.get(section);
      return changed ? iris.filter((iri) => !changed.some((item) =>
        (!property || item.property === property) && changedValue(item)?.value === iri,
      )) : iris;
    },
  });
}

/** Keep changes actionable when an ontology detail or source cannot be loaded. */
export function ReviewDetailFallback({ detail, iri, children }: { detail: EntityReviewDetail; iri: string; children?: ReactNode }) {
  const sections = [
    [LABEL_IRI, "Labels"], [DEFINITION_IRI, "Definition"], [COMMENT_IRI, "Comments"], ["parents", "Parents"],
    ["types", "Types"], ["domain", "Domain"], ["range", "Range"], ["inverse", "Inverse of"],
    ["equivalent", "Equivalent entities"], ["disjoint", "Disjoint with"], ["sameAs", "Same as"],
    ["differentFrom", "Different from"], ["relationships", "Relationships"],
    ["objectProperties", "Object properties"], ["dataProperties", "Data properties"], ["annotations", "Annotations"],
    ...detail.annotationIris.map((property) => [property, property === ALT_LABEL ? "Synonyms" : getAnnotationPropertyInfo(property).displayLabel]),
  ];
  return (
    <div className="h-full overflow-y-auto p-4">
      <h2 className="mb-2 text-lg font-semibold">{detail.label || getLocalName(iri)}</h2>
      {detail.rows("header")}
      {detail.status}
      {children}
      {sections.filter(([key]) => detail.has(key)).map(([key, title]) => (
        <section className="mt-3" key={key}>
          <h3 className="text-xs font-medium text-slate-500 dark:text-slate-400">{title}</h3>
          {detail.rows(key)}
        </section>
      ))}
    </div>
  );
}
