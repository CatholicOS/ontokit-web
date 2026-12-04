"use client";

import { useReviewMode } from "@/components/review/ReviewModeProvider";
import { ALT_LABEL, ReviewDetailFallback, ReviewEntityDetail, type EntityReviewDetail } from "@/components/review/ReviewEntityDetail";
import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import {
  Info,
  Tag,
  MessageSquare,
  ArrowUp,
  Copy,
  Trash2,
  AlertTriangle,
  ArrowRight,
  ArrowLeftRight,
  CheckSquare,
  Lightbulb,
  StickyNote,
  Link2,
  Equal,
  Ban,
} from "lucide-react";
import type { LocalizedString, AnnotationUpdate } from "@/lib/api/client";
import { cn, getLocalName } from "@/lib/utils";
import { LanguageFlag } from "@/components/editor/LanguageFlag";
import { LanguagePicker } from "@/components/editor/LanguagePicker";
import { AnnotationRow } from "@/components/editor/standard/AnnotationRow";
import { InlineAnnotationAdder } from "@/components/editor/standard/InlineAnnotationAdder";
import { RelationshipSection, type RelationshipGroup, type RelationshipTarget } from "@/components/editor/standard/RelationshipSection";
import { LABEL_IRI, COMMENT_IRI, DEFINITION_IRI, SEE_ALSO_IRI, getAnnotationPropertyInfo } from "@/lib/ontology/annotationProperties";
import { AutoSaveAffordanceBar } from "@/components/editor/AutoSaveAffordanceBar";
import { useEntityAutoSave } from "@/lib/hooks/useEntityAutoSave";
import { useToast } from "@/lib/context/ToastContext";
import { AUTO_SAVE_TEACHING_TOAST } from "@/lib/editor/autoSave";
import {
  extractPropertyDetail,
  PROPERTY_CHARACTERISTIC_TYPES,
  type ParsedPropertyDetail,
  type PropertyType,
} from "@/lib/ontology/entityDetailExtractors";
import { type PropertyDraftEntry } from "@/lib/stores/draftStore";
import { useIriLabels } from "@/lib/hooks/useIriLabels";
import { useSuggestions } from "@/lib/hooks/useSuggestions";
import { SuggestionCard, SuggestionSkeleton, SuggestImprovementsButton } from "@/components/editor/suggestions";
import type { GeneratedSuggestion } from "@/lib/api/generation";
import { provenanceFromSuggestion, type AcceptedSuggestionProvenance } from "@/lib/ontology/suggestionProvenance";
import { distinctDecisionsApi } from "@/lib/api/duplicateCheck";

/** Ensure an array of localized strings always ends with an empty placeholder row */
function ensureTrailingEmpty(arr: LocalizedString[]): LocalizedString[] {
  if (arr.length === 0 || arr[arr.length - 1].value.trim() !== "") {
    return [...arr, { value: "", lang: "en" }];
  }
  return arr;
}

const PROPERTY_TYPE_LABELS: Record<PropertyType, { label: string; letter: string; color: string }> = {
  object: { label: "Object Property", letter: "O", color: "bg-emerald-100 border-emerald-300 text-emerald-700 dark:bg-emerald-900/30 dark:border-emerald-700 dark:text-emerald-400" },
  data: { label: "Data Property", letter: "D", color: "bg-blue-100 border-blue-300 text-blue-700 dark:bg-blue-900/30 dark:border-blue-700 dark:text-blue-400" },
  annotation: { label: "Annotation Property", letter: "A", color: "bg-amber-100 border-amber-300 text-amber-700 dark:bg-amber-900/30 dark:border-amber-700 dark:text-amber-400" },
};

interface PropertyDetailPanelProps {
  projectId: string;
  propertyIri: string | null;
  sourceContent: string;
  canEdit: boolean;
  onUpdateProperty?: (iri: string, data: import("@/lib/ontology/turtlePropertyUpdater").TurtlePropertyUpdateData) => Promise<void>;
  branch?: string;
  refreshKey?: number;
  onNavigateToEntity?: (iri: string) => void;
  onCopyIri?: (iri: string) => void;
  accessToken?: string;
  labelHints?: Record<string, string>;
  // LLM suggestion support
  canUseLLM?: boolean;
  byoKey?: string;
  headerActions?: React.ReactNode;
  /**
   * Create a new PROPERTY entity from an accepted sub-property suggestion.
   * `propertyType` carries the parent property's OWL kind so the emitted
   * snippet gets the correct rdf:type (owl:ObjectProperty / DatatypeProperty /
   * AnnotationProperty) — NOT owl:Class (B-1).
   */
  onAddSuggestedProperty?: (
    iri: string,
    label: string,
    parentIri: string,
    propertyType: "object" | "data" | "annotation",
    provenance?: AcceptedSuggestionProvenance,
  ) => Promise<void>;
}

export function PropertyDetailPanel(props: PropertyDetailPanelProps) {
  const review = useReviewMode();
  if (!review || !props.propertyIri) return <PropertyDetailContent {...props} />;
  return (
    <ReviewEntityDetail iri={props.propertyIri} kind="property" branch={props.branch} review={review}
      source={{ content: props.sourceContent, accessToken: props.accessToken }}>
      {(detail) => (
        <PropertyDetailContent {...props} branch={detail.branch} sourceContent={detail.sourceContent ?? ""} reviewDetail={detail}
          canEdit={false} canUseLLM={false} headerActions={undefined}
          onNavigateToEntity={props.onNavigateToEntity && ((iri) => review.guard(() => props.onNavigateToEntity?.(iri)))} />
      )}
    </ReviewEntityDetail>
  );
}

function PropertyDetailContent({
  projectId,
  propertyIri,
  sourceContent,
  canEdit,
  onUpdateProperty,
  branch,
  refreshKey,
  onNavigateToEntity,
  onCopyIri,
  accessToken,
  labelHints,
  canUseLLM,
  byoKey,
  headerActions,
  onAddSuggestedProperty,
  reviewDetail,
}: PropertyDetailPanelProps & { reviewDetail?: EntityReviewDetail }) {
  // Parse property detail from source
  const detail = useMemo((): ParsedPropertyDetail | null => {
    if (!propertyIri || !sourceContent) return null;
    return extractPropertyDetail(sourceContent, propertyIri);
  }, [propertyIri, sourceContent, refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Collect all IRIs that need label resolution
  const allDisplayedIris = useMemo(() => {
    if (!detail) return [];
    const iris: string[] = [
      ...detail.domainIris,
      ...detail.rangeIris,
      ...detail.parentIris,
      ...detail.equivalentIris,
      ...detail.disjointIris,
      ...detail.seeAlsoIris,
      ...detail.isDefinedByIris,
    ];
    if (detail.inverseOf) iris.push(detail.inverseOf);
    // Annotation property IRIs
    for (const ann of detail.annotations) {
      iris.push(ann.property_iri);
    }
    return iris;
  }, [detail]);

  const resolvedLabels = useIriLabels(allDisplayedIris, { projectId, accessToken, branch, labelHints });

  // Edit mode state
  const [isEditing, setIsEditing] = useState(false);
  const [editLabels, setEditLabels] = useState<LocalizedString[]>([]);
  const [editComments, setEditComments] = useState<LocalizedString[]>([]);
  const [editDefinitions, setEditDefinitions] = useState<LocalizedString[]>([]);
  const [editDomainIris, setEditDomainIris] = useState<string[]>([]);
  const [editRangeIris, setEditRangeIris] = useState<string[]>([]);
  const [editParentIris, setEditParentIris] = useState<string[]>([]);
  const [editInverseOf, setEditInverseOf] = useState<string | null>(null);
  const [editCharacteristics, setEditCharacteristics] = useState<string[]>([]);
  const [editAnnotations, setEditAnnotations] = useState<AnnotationUpdate[]>([]);
  const [editRelationships, setEditRelationships] = useState<RelationshipGroup[]>([]);
  const [editPropertyType, setEditPropertyType] = useState<PropertyType>("object");

  const editInitializedRef = useRef(false);
  const toast = useToast();

  // Build draft entry for auto-save
  const buildDraftEntry = useCallback((): PropertyDraftEntry | null => {
    return {
      entityType: "property",
      propertyType: editPropertyType,
      labels: editLabels,
      comments: editComments,
      definitions: editDefinitions,
      domainIris: editDomainIris,
      rangeIris: editRangeIris,
      parentIris: editParentIris,
      inverseOf: editInverseOf,
      characteristics: editCharacteristics,
      annotations: editAnnotations,
      relationships: editRelationships,
      deprecated: detail?.deprecated ?? false,
      equivalentIris: detail?.equivalentIris ?? [],
      disjointIris: detail?.disjointIris ?? [],
      updatedAt: Date.now(),
    };
  }, [editPropertyType, editLabels, editComments, editDefinitions, editDomainIris, editRangeIris, editParentIris, editInverseOf, editCharacteristics, editAnnotations, editRelationships, detail]);

  const validate = useCallback((): string | null => {
    const validLabels = editLabels.filter((l) => l.value.trim());
    if (validLabels.length === 0) return "At least one label is required";
    return null;
  }, [editLabels]);

  const {
    saveStatus,
    saveError,
    validationError,
    triggerSave,
    flushToGit,
    discardDraft,
    restoredDraft,
    clearRestoredDraft,
  } = useEntityAutoSave({
    projectId,
    branch: branch || "main",
    entityIri: propertyIri,
    canEdit,
    onFlush: onUpdateProperty ? async (iri: string) => {
      // Build update data from current draft
      const draft = buildDraftEntry();
      if (!draft) return;

      const cleanAnnotations = draft.annotations
        .map((a) => ({ ...a, values: a.values.filter((v) => v.value.trim()) }))
        .filter((a) => a.values.length > 0);

      const relationshipAnnotations: AnnotationUpdate[] = draft.relationships
        // Built-in relationships are written only through their dedicated arrays.
        .filter((g) => g.property_iri !== SEE_ALSO_IRI
          && g.property_iri !== "http://www.w3.org/2000/01/rdf-schema#isDefinedBy")
        .map((g) => ({
          property_iri: g.property_iri,
          values: g.targets.map((t) => ({ value: t.iri, lang: "" })),
        }));

      await onUpdateProperty(iri, {
        propertyType: draft.propertyType,
        labels: draft.labels.filter((l) => l.value.trim()),
        comments: draft.comments.filter((c) => c.value.trim()),
        definitions: draft.definitions.filter((d) => d.value.trim()),
        domainIris: draft.domainIris,
        rangeIris: draft.rangeIris,
        parentIris: draft.parentIris,
        inverseOf: draft.inverseOf,
        characteristics: draft.characteristics,
        annotations: [...cleanAnnotations, ...relationshipAnnotations],
        deprecated: draft.deprecated,
        equivalentIris: draft.equivalentIris,
        disjointIris: draft.disjointIris,
        seeAlsoIris: draft.relationships
          .filter((g) => g.property_iri === SEE_ALSO_IRI)
          .flatMap((g) => g.targets.map((t) => t.iri)),
        isDefinedByIris: draft.relationships
          .filter((g) => g.property_iri === "http://www.w3.org/2000/01/rdf-schema#isDefinedBy")
          .flatMap((g) => g.targets.map((t) => t.iri)),
      });
    } : undefined,
    onError: (msg) => toast.error(msg),
    onFirstAutoSave: () => toast.info(
      AUTO_SAVE_TEACHING_TOAST.title,
      AUTO_SAVE_TEACHING_TOAST.description,
    ),
    buildDraftEntry,
    validate,
  });

  // Initialize edit state from parsed detail
  const initEditState = useCallback((d: ParsedPropertyDetail) => {
    setEditPropertyType(d.propertyType);
    setEditLabels(d.labels.length > 0 ? d.labels.map((l) => ({ ...l })) : [{ value: "", lang: "en" }]);
    setEditComments(ensureTrailingEmpty(d.comments.map((c) => ({ ...c }))));
    setEditDefinitions(ensureTrailingEmpty(d.definitions.map((def) => ({ ...def }))));
    setEditDomainIris([...d.domainIris]);
    setEditRangeIris([...d.rangeIris]);
    setEditParentIris([...d.parentIris]);
    setEditInverseOf(d.inverseOf);
    setEditCharacteristics([...d.characteristics]);

    const relationships: RelationshipGroup[] = [];
    if (d.seeAlsoIris.length > 0) {
      relationships.push({
        property_iri: SEE_ALSO_IRI,
        property_label: "See Also",
        targets: d.seeAlsoIris.map((iri) => ({ iri, label: getLocalName(iri) })),
      });
    }
    if (d.isDefinedByIris.length > 0) {
      relationships.push({
        property_iri: "http://www.w3.org/2000/01/rdf-schema#isDefinedBy",
        property_label: "Defined By",
        targets: d.isDefinedByIris.map((iri) => ({ iri, label: getLocalName(iri) })),
      });
    }
    if (relationships.length === 0) {
      relationships.push({ property_iri: SEE_ALSO_IRI, property_label: "See Also", targets: [] });
    }
    setEditRelationships(relationships);

    // Annotations: filter out definition (shown in its own section)
    const regularAnnotations = d.annotations
      .filter((a) => a.property_iri !== DEFINITION_IRI)
      .map((a) => ({ ...a, values: ensureTrailingEmpty(a.values.map((v) => ({ ...v }))) }));

    if (!regularAnnotations.find((a) => a.property_iri === DEFINITION_IRI)) {
      // Don't add definition here — it has its own section
    }

    setEditAnnotations(regularAnnotations);
  }, []);

  // Flush any pending draft to git when this panel unmounts. The flush
  // closure captures props that can change between mount and unmount, so
  // route the call through a ref that we keep up to date in an effect — the
  // cleanup then sees the latest closure rather than the one captured on
  // first render.
  const flushToGitRef = useRef(flushToGit);
  useEffect(() => {
    flushToGitRef.current = flushToGit;
  }, [flushToGit]);
  useEffect(() => {
    return () => {
      flushToGitRef.current();
    };
  }, []);

  const enterEditMode = useCallback(() => {
    if (!detail) return;
    initEditState(detail);
    editInitializedRef.current = true;
    setIsEditing(true);
  }, [detail, initEditState]);

  // Cancel: discard draft, re-init from server. Stay in edit mode.
  const cancelEditMode = useCallback(() => {
    discardDraft();
    if (detail) initEditState(detail);
  }, [detail, discardDraft, initEditState]);

  // Manual save: flush the current draft to git. Stays in edit mode.
  const flushDraftToGit = useCallback(async () => {
    triggerSave();
    await flushToGit("manual");
  }, [triggerSave, flushToGit]);

  // Auto-enter edit mode
  useEffect(() => {
    if (isEditing || editInitializedRef.current) return;
    if (!canEdit || !onUpdateProperty || !detail) return;

    if (restoredDraft && restoredDraft.entityType === "property" && propertyIri) {
      const d = restoredDraft as PropertyDraftEntry;
      setEditPropertyType(d.propertyType);
      setEditLabels(d.labels);
      setEditComments(ensureTrailingEmpty(d.comments));
      setEditDefinitions(ensureTrailingEmpty(d.definitions));
      setEditDomainIris(d.domainIris);
      setEditRangeIris(d.rangeIris);
      setEditParentIris(d.parentIris);
      setEditInverseOf(d.inverseOf);
      setEditCharacteristics(d.characteristics);
      setEditAnnotations(d.annotations);
      setEditRelationships(d.relationships);
      editInitializedRef.current = true;
      setIsEditing(true);
      clearRestoredDraft();
      return;
    }

    enterEditMode();
  }, [detail, canEdit, restoredDraft, propertyIri, clearRestoredDraft, onUpdateProperty, isEditing, enterEditMode]);

  // ── Edit helpers ──
  const updateLabel = useCallback((index: number, field: "value" | "lang", val: string) => {
    setEditLabels((prev) => prev.map((l, i) => (i === index ? { ...l, [field]: val } : l)));
  }, []);

  const removeLabel = useCallback((index: number) => {
    setEditLabels((prev) => prev.filter((_, i) => i !== index));
    requestAnimationFrame(() => triggerSave());
  }, [triggerSave]);

  const updateComment = useCallback((index: number, field: "value" | "lang", val: string) => {
    setEditComments((prev) => ensureTrailingEmpty(prev.map((c, i) => (i === index ? { ...c, [field]: val } : c))));
  }, []);

  const removeComment = useCallback((index: number) => {
    setEditComments((prev) => ensureTrailingEmpty(prev.filter((_, i) => i !== index)));
    requestAnimationFrame(() => triggerSave());
  }, [triggerSave]);

  const updateDefinition = useCallback((index: number, field: "value" | "lang", val: string) => {
    setEditDefinitions((prev) => ensureTrailingEmpty(prev.map((d, i) => (i === index ? { ...d, [field]: val } : d))));
  }, []);

  const removeDefinition = useCallback((index: number) => {
    setEditDefinitions((prev) => ensureTrailingEmpty(prev.filter((_, i) => i !== index)));
    requestAnimationFrame(() => triggerSave());
  }, [triggerSave]);

  const updateAnnotationValue = useCallback(
    (propertyIri: string, valueIdx: number, field: "value" | "lang", val: string) => {
      setEditAnnotations((prev) =>
        prev.map((a) => {
          if (a.property_iri !== propertyIri) return a;
          const updated = a.values.map((v, vi) => (vi === valueIdx ? { ...v, [field]: val } : v));
          return { ...a, values: ensureTrailingEmpty(updated) };
        })
      );
    },
    []
  );

  const removeAnnotationValue = useCallback(
    (propertyIri: string, valueIdx: number) => {
      setEditAnnotations((prev) =>
        prev.map((a) => {
          if (a.property_iri !== propertyIri) return a;
          const filtered = a.values.filter((_, vi) => vi !== valueIdx);
          return { ...a, values: ensureTrailingEmpty(filtered) };
        })
      );
      requestAnimationFrame(() => triggerSave());
    },
    [triggerSave]
  );

  const addRelationshipTarget = useCallback((groupIdx: number, target: RelationshipTarget) => {
    setEditRelationships((prev) =>
      prev.map((g, i) => (i === groupIdx ? { ...g, targets: [...g.targets, target] } : g))
    );
    requestAnimationFrame(() => triggerSave());
  }, [triggerSave]);

  const removeRelationshipTarget = useCallback((groupIdx: number, targetIdx: number) => {
    setEditRelationships((prev) =>
      prev.map((g, i) => (i === groupIdx ? { ...g, targets: g.targets.filter((_, ti) => ti !== targetIdx) } : g))
    );
    requestAnimationFrame(() => triggerSave());
  }, [triggerSave]);

  const changeRelationshipProperty = useCallback((groupIdx: number, newIri: string, newLabel: string) => {
    setEditRelationships((prev) =>
      prev.map((g, i) => (i === groupIdx ? { ...g, property_iri: newIri, property_label: newLabel } : g))
    );
    requestAnimationFrame(() => triggerSave());
  }, [triggerSave]);

  const addRelationshipGroup = useCallback(() => {
    setEditRelationships((prev) => [...prev, { property_iri: SEE_ALSO_IRI, property_label: "See Also", targets: [] }]);
  }, []);

  const toggleCharacteristic = useCallback((charIri: string) => {
    setEditCharacteristics((prev) =>
      prev.includes(charIri) ? prev.filter((c) => c !== charIri) : [...prev, charIri]
    );
    requestAnimationFrame(() => triggerSave());
  }, [triggerSave]);

  // ── Suggestion support ──

  const suggestionOpts = {
    projectId,
    entityIri: propertyIri,
    branch: branch ?? "main",
    canUseLLM: canUseLLM ?? false,
    accessToken,
    byoKey,
  };

  // Accept handlers
  const handleAcceptAnnotation = useCallback(
    (suggestion: GeneratedSuggestion, editedValue?: string) => {
      if (!suggestion.property_iri) return;
      // PR-6 provenance decision (q9): NOT persisted here — this accept edits an EXISTING entity; statement-level provenance is not expressible in plain Turtle (needs reification/RDF-star) and stamping the whole entity prov:wasGeneratedBy would be false. Kept in the suggestion session + audit log (D-08).
      const newValue = { value: editedValue ?? suggestion.value ?? suggestion.label, lang: suggestion.lang ?? "en" };
      if (suggestion.property_iri.endsWith("#label")) {
        setEditLabels((prev) => [...prev.filter((l) => l.value.trim()), newValue]);
      } else if (suggestion.property_iri.endsWith("#comment")) {
        setEditComments((prev) => ensureTrailingEmpty([...prev.filter((c) => c.value.trim()), newValue]));
      } else {
        setEditAnnotations((prev) => {
          const existing = prev.find((a) => a.property_iri === suggestion.property_iri);
          if (existing) {
            return prev.map((a) =>
              a.property_iri === suggestion.property_iri
                ? { ...a, values: ensureTrailingEmpty([...a.values.filter((v) => v.value.trim()), newValue]) }
                : a,
            );
          }
          return [...prev, { property_iri: suggestion.property_iri!, values: ensureTrailingEmpty([newValue]) }];
        });
      }
      requestAnimationFrame(() => triggerSave());
    },
    [triggerSave],
  );

  const handleAcceptDomainRange = useCallback(
    (suggestion: GeneratedSuggestion, _editedValue?: string) => {
      const targetIri = suggestion.target_iri ?? suggestion.iri;
      // PR-6 provenance decision (q9): NOT persisted here — this accept edits an EXISTING entity; statement-level provenance is not expressible in plain Turtle (needs reification/RDF-star) and stamping the whole entity prov:wasGeneratedBy would be false. Kept in the suggestion session + audit log (D-08).
      // Use relationship_type to distinguish domain vs range; default to domain
      if (suggestion.relationship_type?.includes("range")) {
        setEditRangeIris((prev) => prev.includes(targetIri) ? prev : [...prev, targetIri]);
      } else {
        setEditDomainIris((prev) => prev.includes(targetIri) ? prev : [...prev, targetIri]);
      }
      requestAnimationFrame(() => triggerSave());
    },
    [triggerSave],
  );

  const handleAcceptChildProperty = useCallback(
    async (suggestion: GeneratedSuggestion, editedValue?: string) => {
      // PROP-02 / B-1: Create a new PROPERTY entity (not a class). Pass the
      // parent property's OWL kind so the snippet emits the correct rdf:type
      // and the node is NOT injected into the class tree.
      // New properties retain the accepted suggestion's AI origin (PROV-O).
      if (!onAddSuggestedProperty) throw new Error("Generated entity persistence is unavailable.");
      await onAddSuggestedProperty(
        suggestion.iri,
        editedValue ?? suggestion.label,
        propertyIri!,
        detail?.propertyType ?? "object",
        provenanceFromSuggestion(suggestion),
      );
    },
    [onAddSuggestedProperty, propertyIri, detail?.propertyType],
  );

  const annotationsSuggestions = useSuggestions({
    ...suggestionOpts,
    suggestionType: "annotations",
    onAccepted: handleAcceptAnnotation,
  });

  const edgesSuggestions = useSuggestions({
    ...suggestionOpts,
    suggestionType: "edges",
    onAccepted: handleAcceptDomainRange,
  });

  const childrenSuggestions = useSuggestions({
    ...suggestionOpts,
    suggestionType: "children",
    onAccepted: handleAcceptChildProperty,
  });

  // Helper: Render suggestion slot for a section
  const renderSuggestionSlot = useCallback((
    suggestions: ReturnType<typeof useSuggestions>,
  ) => (
    <>
      {suggestions.isLoading && (
        <div role="list" className="space-y-2 mt-2">
          <SuggestionSkeleton />
          <SuggestionSkeleton />
          <SuggestionSkeleton />
        </div>
      )}
      {suggestions.error && (
        <div className="mt-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-400">
          {suggestions.error} <button onClick={suggestions.request} className="underline">Retry</button>
        </div>
      )}
      {suggestions.items.filter((s) => s.status !== "rejected").length > 0 && (
        <div role="list" className="space-y-2 mt-2">
          {suggestions.items.map((item, i) =>
            item.status !== "rejected" ? (
              <SuggestionCard
                key={item.suggestion.iri ?? i}
                item={item}
                onAccept={() => { void suggestions.accept(i); }}
                onReject={() => suggestions.reject(i)}
                onEdit={(val) => { suggestions.edit(i, val); void suggestions.accept(i); }}
                busy={suggestions.acceptingIndices.has(i)}
                onMarkDistinct={canEdit && accessToken ? async (candidate, reason) => {
                  await distinctDecisionsApi.mark(projectId, {
                    proposed_iri: item.suggestion.iri,
                    label: item.suggestion.label,
                    candidate_iri: candidate.iri,
                    candidate_branch: candidate.branch,
                    entity_type: "property",
                    parent_iri: item.suggestion.suggestion_type === "children"
                      ? propertyIri
                      : null,
                    reason,
                  }, accessToken);
                  suggestions.markDistinct(i, candidate);
                  toast.success(
                    "Distinct entities recorded",
                    `${item.suggestion.label} will no longer be blocked by ${candidate.label} while their relevant content remains unchanged.`,
                  );
                } : undefined}
                disabled={item.suggestion.duplicate_verdict === "block"}
              />
            ) : null,
          )}
        </div>
      )}
    </>
  ), [accessToken, canEdit, projectId, propertyIri, toast]);

  // ── Render ──
  if (!propertyIri) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-center">
        <div>
          <Info className="mx-auto h-12 w-12 text-slate-300 dark:text-slate-600" />
          <p className="mt-4 text-sm text-slate-500 dark:text-slate-400">
            Select a property to view its details
          </p>
        </div>
      </div>
    );
  }

  if (reviewDetail && !detail) {
    return (
      <ReviewDetailFallback detail={reviewDetail} iri={propertyIri}>
        {reviewDetail.sourceError && <p role="alert" className="text-sm">Could not load ontology source for this revision.</p>}
      </ReviewDetailFallback>
    );
  }

  if (!sourceContent) {
    return (
      <div className="flex h-full items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary-200 border-t-primary-600" />
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="p-6">
        <div className="flex items-center gap-3 border-b border-slate-200 pb-4 dark:border-slate-700">
          <div className="flex h-8 w-8 items-center justify-center rounded-full border bg-emerald-100 border-emerald-300 dark:bg-emerald-900/30 dark:border-emerald-700">
            <span className="text-sm font-bold text-emerald-700 dark:text-emerald-400">P</span>
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white">{getLocalName(propertyIri)}</h2>
            <p className="mt-1 truncate text-xs text-slate-500 dark:text-slate-400" title={propertyIri}>{propertyIri}</p>
          </div>
        </div>
        <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 dark:border-amber-900/50 dark:bg-amber-900/10">
          <p className="text-sm text-amber-800 dark:text-amber-300">
            Could not find this property in the ontology source.
          </p>
        </div>
      </div>
    );
  }

  const typeInfo = PROPERTY_TYPE_LABELS[detail.propertyType];
  const displayLabel = detail.labels.length > 0 ? detail.labels[0].value : getLocalName(propertyIri);

  return (
    <div className="flex h-full w-full flex-col">
      {/* Header — pinned, always visible */}
      <div className="shrink-0 border-b border-slate-200 p-4 dark:border-slate-700">
        <div className="flex items-start gap-3">
          <div className={cn("mt-0.5 flex h-8 w-8 items-center justify-center rounded-full border", typeInfo.color)}>
            <span className="text-sm font-bold">{typeInfo.letter}</span>
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-lg font-semibold text-slate-900 dark:text-white truncate">
                {displayLabel}
                {detail.deprecated && (
                  <span className="ml-2 inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800 dark:bg-amber-900/30 dark:text-amber-400">
                    <AlertTriangle className="mr-1 h-3 w-3" />
                    Deprecated
                  </span>
                )}
              </h2>
            </div>
            <div className="mt-1 flex items-center gap-2">
              <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-medium border", typeInfo.color)}>
                {typeInfo.label}
              </span>
              <p className="truncate text-xs text-slate-500 dark:text-slate-400" title={propertyIri}>{propertyIri}</p>
              {onCopyIri && (
                <button onClick={() => onCopyIri(propertyIri)} className="flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-xs text-slate-500 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-700" title="Copy IRI">
                  <Copy className="h-3 w-3" />
                </button>
              )}
            </div>
            {headerActions && (
              <div className="mt-2 flex items-center gap-2">
                {headerActions}
              </div>
            )}
          </div>
        </div>
        {reviewDetail?.rows("header")}
      </div>

      {/* Auto-save affordance bar — pinned edit toolbar */}
      {isEditing && (
        <AutoSaveAffordanceBar
          status={saveStatus}
          error={saveError}
          validationError={validationError}
          onRetry={() => flushToGit("manual")}
          onManualSave={flushDraftToGit}
          onCancel={cancelEditMode}
        />
      )}

      <div className="flex-1 overflow-y-auto">
        {/* Content */}
        <div className="p-4 space-y-3">
          {reviewDetail?.status}
          {/* Labels */}
          {isEditing ? (
            <Section title="Label(s)" icon={<Tag className="h-4 w-4" />} headerActions={canUseLLM ? <SuggestImprovementsButton onRequest={annotationsSuggestions.request} isLoading={annotationsSuggestions.isLoading} disabled={!propertyIri} /> : undefined}>
              <div className="space-y-2">
                {editLabels.map((label, index) => (
                  <div key={index} className="flex items-center gap-2">
                    <input type="text" value={label.value} onChange={(e) => updateLabel(index, "value", e.target.value)} onBlur={() => triggerSave()} placeholder="Label text" className="flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm focus:border-primary-500 focus:outline-hidden focus:ring-1 focus:ring-primary-500 dark:border-slate-600 dark:bg-slate-700 dark:text-white" />
                    <LanguagePicker value={label.lang} onChange={(code) => { updateLabel(index, "lang", code); triggerSave(); }} />
                    {editLabels.length > 1 ? (
                      <button onClick={() => removeLabel(index)} className="rounded-sm p-1 text-slate-400 hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-900/20 dark:hover:text-red-400" title="Remove"><Trash2 className="h-3.5 w-3.5" /></button>
                    ) : (
                      <div className="rounded-sm p-1"><div className="h-3.5 w-3.5" /></div>
                    )}
                  </div>
                ))}
              </div>
              {renderSuggestionSlot(annotationsSuggestions)}
            </Section>
          ) : (detail.labels.length > 0 || reviewDetail?.has(LABEL_IRI)) ? (
            <Section title="Label(s)" icon={<Tag className="h-4 w-4" />} headerActions={canUseLLM ? <SuggestImprovementsButton onRequest={annotationsSuggestions.request} isLoading={annotationsSuggestions.isLoading} disabled={!propertyIri} /> : undefined}>
              <div className="space-y-1">
                {(reviewDetail?.literals(LABEL_IRI, detail.labels) ?? detail.labels).map((label, index) => (
                  <div key={index} className="flex items-center gap-2">
                    <span className="text-sm text-slate-700 dark:text-slate-300">{label.value}</span>
                  </div>
                ))}
              </div>
              {renderSuggestionSlot(annotationsSuggestions)}
              {reviewDetail?.rows(LABEL_IRI)}
            </Section>
          ) : null}

          {/* Definitions */}
          {isEditing ? (
            <Section title="Definition" icon={<Lightbulb className="h-4 w-4" />}>
              <div className="space-y-2">
                {editDefinitions.map((def, index) => (
                  <AnnotationRow
                    key={index}
                    propertyIri={DEFINITION_IRI}
                    value={def.value}
                    lang={def.lang}
                    onValueChange={(v) => updateDefinition(index, "value", v)}
                    onLangChange={(l) => updateDefinition(index, "lang", l)}
                    onRemove={editDefinitions.filter((d) => d.value.trim()).length > 0 && index < editDefinitions.length - 1 ? () => removeDefinition(index) : undefined}
                    onBlur={() => triggerSave()}
                    showPropertyLabel={false}
                    placeholder="Add a definition..."
                  />
                ))}
              </div>
            </Section>
          ) : (detail.definitions.length > 0 || reviewDetail?.has(DEFINITION_IRI)) ? (
            <Section title="Definition" icon={<Lightbulb className="h-4 w-4" />}>
              <div className="space-y-1">
                {(reviewDetail?.literals(DEFINITION_IRI, detail.definitions) ?? detail.definitions).map((def, index) => (
                  <div key={index} className="flex items-center gap-2">
                    {def.lang && <LanguageFlag lang={def.lang} />}
                    <span className="text-sm text-slate-700 dark:text-slate-300">{def.value}</span>
                  </div>
                ))}
              </div>
              {reviewDetail?.rows(DEFINITION_IRI)}
            </Section>
          ) : null}

          {/* Comments */}
          {isEditing ? (
            <Section title="Comment(s)" icon={<MessageSquare className="h-4 w-4" />}>
              <div className="space-y-2">
                {editComments.map((comment, index) => (
                  <AnnotationRow
                    key={index}
                    propertyIri={COMMENT_IRI}
                    value={comment.value}
                    lang={comment.lang}
                    onValueChange={(v) => updateComment(index, "value", v)}
                    onLangChange={(l) => updateComment(index, "lang", l)}
                    onRemove={editComments.filter((c) => c.value.trim()).length > 0 && index < editComments.length - 1 ? () => removeComment(index) : undefined}
                    onBlur={() => triggerSave()}
                    showPropertyLabel={false}
                    placeholder="Add a comment..."
                  />
                ))}
              </div>
            </Section>
          ) : (detail.comments.length > 0 || reviewDetail?.has(COMMENT_IRI)) ? (
            <Section title="Comment(s)" icon={<MessageSquare className="h-4 w-4" />}>
              <div className="space-y-1">
                {(reviewDetail?.literals(COMMENT_IRI, detail.comments) ?? detail.comments).map((c, index) => (
                  <div key={index} className="flex items-center gap-2">
                    {c.lang && <LanguageFlag lang={c.lang} />}
                    <span className="text-sm text-slate-700 dark:text-slate-300">{c.value}</span>
                  </div>
                ))}
              </div>
              {reviewDetail?.rows(COMMENT_IRI)}
            </Section>
          ) : null}

          {/* Domain */}
          {(isEditing || detail.domainIris.length > 0 || reviewDetail?.has("domain")) && (
            <Section title="Domain" icon={<ArrowRight className="h-4 w-4" />} headerActions={canUseLLM ? <SuggestImprovementsButton onRequest={edgesSuggestions.request} isLoading={edgesSuggestions.isLoading} disabled={!propertyIri} /> : undefined}>
              {isEditing ? (
                <IriList
                  iris={editDomainIris}
                  onRemove={(iri) => { setEditDomainIris((p) => p.filter((i) => i !== iri)); requestAnimationFrame(() => triggerSave()); }}
                  onAdd={(iri) => { setEditDomainIris((p) => [...p, iri]); requestAnimationFrame(() => triggerSave()); }}
                  onNavigate={onNavigateToEntity}
                  projectId={projectId}
                  accessToken={accessToken}
                  branch={branch}
                  entityFilter="class"
                  placeholder="Search classes for domain..."
                  resolvedLabels={resolvedLabels}
                />
              ) : (
                <IriLinks iris={reviewDetail?.iris("domain", detail.domainIris) ?? detail.domainIris} onNavigate={onNavigateToEntity} resolvedLabels={resolvedLabels} />
              )}
              {renderSuggestionSlot(edgesSuggestions)}
              {reviewDetail?.rows("domain")}
            </Section>
          )}

          {/* Range */}
          {(isEditing || detail.rangeIris.length > 0 || reviewDetail?.has("range")) && (
            <Section title="Range" icon={<ArrowRight className="h-4 w-4 rotate-180" />} headerActions={canUseLLM ? <SuggestImprovementsButton onRequest={edgesSuggestions.request} isLoading={edgesSuggestions.isLoading} disabled={!propertyIri} /> : undefined}>
              {isEditing ? (
                <IriList
                  iris={editRangeIris}
                  onRemove={(iri) => { setEditRangeIris((p) => p.filter((i) => i !== iri)); requestAnimationFrame(() => triggerSave()); }}
                  onAdd={(iri) => { setEditRangeIris((p) => [...p, iri]); requestAnimationFrame(() => triggerSave()); }}
                  onNavigate={onNavigateToEntity}
                  projectId={projectId}
                  accessToken={accessToken}
                  branch={branch}
                  entityFilter="class"
                  placeholder="Search classes for range..."
                  resolvedLabels={resolvedLabels}
                />
              ) : (
                <IriLinks iris={reviewDetail?.iris("range", detail.rangeIris) ?? detail.rangeIris} onNavigate={onNavigateToEntity} resolvedLabels={resolvedLabels} />
              )}
              {renderSuggestionSlot(edgesSuggestions)}
              {reviewDetail?.rows("range")}
            </Section>
          )}

          {/* Parent Properties */}
          {(isEditing || detail.parentIris.length > 0 || reviewDetail?.has("parents")) && (
            <Section title="Parent Properties" icon={<ArrowUp className="h-4 w-4" />}>
              {isEditing ? (
                <IriList
                  iris={editParentIris}
                  onRemove={(iri) => { setEditParentIris((p) => p.filter((i) => i !== iri)); requestAnimationFrame(() => triggerSave()); }}
                  onAdd={(iri) => { setEditParentIris((p) => [...p, iri]); requestAnimationFrame(() => triggerSave()); }}
                  onNavigate={onNavigateToEntity}
                  projectId={projectId}
                  accessToken={accessToken}
                  branch={branch}
                  entityFilter="property"
                  placeholder="Search parent properties..."
                  resolvedLabels={resolvedLabels}
                />
              ) : (
                <IriLinks iris={reviewDetail?.iris("parents", detail.parentIris) ?? detail.parentIris} onNavigate={onNavigateToEntity} resolvedLabels={resolvedLabels} />
              )}
              {reviewDetail?.rows("parents")}
            </Section>
          )}

          {/* Inverse Of (object properties only) */}
          {((isEditing || detail.inverseOf) && detail.propertyType === "object" || reviewDetail?.has("inverse")) && (
            <Section title="Inverse Of" icon={<ArrowLeftRight className="h-4 w-4" />}>
              {isEditing ? (
                <IriList
                  iris={editInverseOf ? [editInverseOf] : []}
                  onRemove={() => { setEditInverseOf(null); requestAnimationFrame(() => triggerSave()); }}
                  onAdd={(iri) => { setEditInverseOf(iri); requestAnimationFrame(() => triggerSave()); }}
                  onNavigate={onNavigateToEntity}
                  projectId={projectId}
                  accessToken={accessToken}
                  branch={branch}
                  entityFilter="property"
                  placeholder="Search inverse property..."
                  maxItems={1}
                  resolvedLabels={resolvedLabels}
                />
              ) : detail.inverseOf ? (
                <IriLinks iris={reviewDetail?.iris("inverse", [detail.inverseOf]) ?? [detail.inverseOf]} onNavigate={onNavigateToEntity} resolvedLabels={resolvedLabels} />
              ) : null}
              {reviewDetail?.rows("inverse")}
            </Section>
          )}

          {/* Characteristics (object properties only) */}
          {(isEditing || detail.characteristics.length > 0) && detail.propertyType === "object" && (
            <Section title="Characteristics" icon={<CheckSquare className="h-4 w-4" />}>
              {isEditing ? (
                <div className="flex flex-wrap gap-2">
                  {PROPERTY_CHARACTERISTIC_TYPES.map((ch) => (
                    <label key={ch.iri} className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editCharacteristics.includes(ch.iri)}
                        onChange={() => toggleCharacteristic(ch.iri)}
                        className="h-3.5 w-3.5 rounded-sm border-slate-300 text-primary-600 focus:ring-primary-500 dark:border-slate-600"
                      />
                      <span className="text-xs text-slate-700 dark:text-slate-300">{ch.label}</span>
                    </label>
                  ))}
                </div>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {detail.characteristics.map((ch) => {
                    const info = PROPERTY_CHARACTERISTIC_TYPES.find((c) => c.iri === ch);
                    return (
                      <span key={ch} className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600 dark:bg-slate-700 dark:text-slate-300">
                        {info?.label || getLocalName(ch)}
                      </span>
                    );
                  })}
                </div>
              )}
            </Section>
          )}

          {/* Annotations */}
          {isEditing ? (
            <Section title="Annotations" icon={<StickyNote className="h-4 w-4" />} headerActions={canUseLLM ? <SuggestImprovementsButton onRequest={annotationsSuggestions.request} isLoading={annotationsSuggestions.isLoading} disabled={!propertyIri} /> : undefined}>
              <div className="space-y-3">
                {editAnnotations.map((ann) => (
                  <div key={ann.property_iri} className="space-y-2">
                    {ann.values.map((v, vi) => (
                      <AnnotationRow
                        key={`${ann.property_iri}-${vi}`}
                        propertyIri={ann.property_iri}
                        value={v.value}
                        lang={v.lang}
                        onValueChange={(val) => updateAnnotationValue(ann.property_iri, vi, "value", val)}
                        onLangChange={(lang) => updateAnnotationValue(ann.property_iri, vi, "lang", lang)}
                        onRemove={ann.values.filter((x) => x.value.trim()).length > 0 && vi < ann.values.length - 1 ? () => removeAnnotationValue(ann.property_iri, vi) : undefined}
                        onBlur={() => triggerSave()}
                      />
                    ))}
                  </div>
                ))}
                <InlineAnnotationAdder
                  excludeIris={[LABEL_IRI, COMMENT_IRI, DEFINITION_IRI, ...editAnnotations.map((a) => a.property_iri)]}
                  onAdd={(propIri, value, lang) => {
                    setEditAnnotations((prev) => {
                      const existing = prev.find((a) => a.property_iri === propIri);
                      if (existing) {
                        return prev.map((a) =>
                          a.property_iri === propIri
                            ? { ...a, values: [...a.values.filter((v) => v.value.trim()), { value, lang }, { value: "", lang: "en" }] }
                            : a
                        );
                      }
                      return [...prev, { property_iri: propIri, values: [{ value, lang }, { value: "", lang: "en" }] }];
                    });
                  }}
                  onSaveNeeded={() => triggerSave()}
                />
                {renderSuggestionSlot(annotationsSuggestions)}
              </div>
            </Section>
          ) : (detail.annotations.length > 0 || !!reviewDetail?.annotationIris.length || reviewDetail?.has("annotations")) ? (
            <div className="space-y-1">
              <div className="flex gap-4 max-md:flex-col max-md:gap-1">
                <div className="w-40 shrink-0 max-md:w-full flex items-start gap-1.5 pt-1">
                  <span className="text-slate-400 dark:text-slate-500"><StickyNote className="h-4 w-4" /></span>
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Annotations</span>
                </div>
              </div>
              {detail.annotations.map((ann) => (
                <div key={ann.property_iri} className="space-y-1">
                  {reviewDetail?.has(ann.property_iri) && (
                    <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      {ann.property_iri === ALT_LABEL ? "Synonyms" : (resolvedLabels[ann.property_iri] || getAnnotationPropertyInfo(ann.property_iri).displayLabel)}
                    </p>
                  )}
                  {(reviewDetail?.literals(ann.property_iri, ann.values) ?? ann.values).map((v, vi) => {
                    const { displayLabel: propLabel, curie } = getAnnotationPropertyInfo(ann.property_iri);
                    const effectiveLabel = reviewDetail && ann.property_iri === ALT_LABEL ? "Synonyms" : resolvedLabels[ann.property_iri] || propLabel;
                    return (
                      <div key={`${ann.property_iri}-${vi}`} className="flex gap-4 max-md:flex-col max-md:gap-1">
                        <div className="w-40 shrink-0 max-md:w-full flex items-center">
                          <span className="rounded-sm bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600 dark:bg-slate-700 dark:text-slate-300" title={curie}>{effectiveLabel}</span>
                        </div>
                        <div className="min-w-0 flex-1 flex items-center gap-2">
                          {v.lang && <LanguageFlag lang={v.lang} />}
                          <span className="text-sm text-slate-700 dark:text-slate-300">{v.value}</span>
                        </div>
                      </div>
                    );
                  })}
                  {reviewDetail?.rows(ann.property_iri)}
                </div>
              ))}
              {reviewDetail?.annotationIris.filter((iri) => !detail.annotations.some((ann) => ann.property_iri === iri)).map((iri) => (
                <div key={iri}>
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    {iri === ALT_LABEL ? "Synonyms" : getAnnotationPropertyInfo(iri).displayLabel}
                  </p>
                  {reviewDetail.rows(iri)}
                </div>
              ))}
              {reviewDetail?.rows("annotations")}
            </div>
          ) : null}

          {/* Relationships */}
          {(isEditing || detail.seeAlsoIris.length > 0 || detail.isDefinedByIris.length > 0 || reviewDetail?.has("relationships")) && (
            <Section title="Relationships" icon={<Link2 className="h-4 w-4" />}>
              <RelationshipSection
                groups={reviewDetail ? editRelationships.map((group) => ({
                  ...group,
                  targets: group.targets.filter(({ iri }) => reviewDetail.iris("relationships", [iri], group.property_iri).length > 0),
                })) : editRelationships}
                isEditing={isEditing}
                projectId={projectId}
                accessToken={accessToken}
                branch={branch}
                onAddTarget={addRelationshipTarget}
                onRemoveTarget={removeRelationshipTarget}
                onChangeProperty={changeRelationshipProperty}
                onAddGroup={addRelationshipGroup}
                onNavigateToClass={onNavigateToEntity}
                onSaveNeeded={() => triggerSave()}
              />
              {reviewDetail?.rows("relationships")}
            </Section>
          )}

          {/* Sub-Properties (PROP-02) — LLM suggestion for new property entities */}
          {canUseLLM && (
            <Section title="Sub-Properties" icon={<ArrowUp className="h-4 w-4 rotate-180" />} headerActions={<SuggestImprovementsButton onRequest={childrenSuggestions.request} isLoading={childrenSuggestions.isLoading} disabled={!propertyIri} />}>
              {renderSuggestionSlot(childrenSuggestions)}
              {!childrenSuggestions.isLoading && !childrenSuggestions.error && childrenSuggestions.items.filter((s) => s.status !== "rejected").length === 0 && (
                <p className="text-xs text-slate-400 dark:text-slate-500 italic">
                  Click &ldquo;Suggest improvements&rdquo; to get new sub-property suggestions
                </p>
              )}
            </Section>
          )}

          {/* Equivalents (read-only) */}
          {(detail.equivalentIris.length > 0 || reviewDetail?.has("equivalent")) && (
            <Section title="Equivalent Properties" icon={<Equal className="h-4 w-4" />}>
              <IriLinks iris={reviewDetail?.iris("equivalent", detail.equivalentIris) ?? detail.equivalentIris} onNavigate={onNavigateToEntity} resolvedLabels={resolvedLabels} />
              {reviewDetail?.rows("equivalent")}
            </Section>
          )}

          {/* Disjoint (read-only) */}
          {(detail.disjointIris.length > 0 || reviewDetail?.has("disjoint")) && (
            <Section title="Disjoint Properties" icon={<Ban className="h-4 w-4" />}>
              <IriLinks iris={reviewDetail?.iris("disjoint", detail.disjointIris) ?? detail.disjointIris} onNavigate={onNavigateToEntity} resolvedLabels={resolvedLabels} />
              {reviewDetail?.rows("disjoint")}
            </Section>
          )}
        </div>
      </div>

    </div>
  );
}

// ── Shared sub-components ──

function Section({ title, tooltip, icon, children, headerActions }: { title: string; tooltip?: string; icon?: React.ReactNode; children: React.ReactNode; headerActions?: React.ReactNode }) {
  return (
    <div className="flex gap-4 max-md:flex-col max-md:gap-1">
      <div
        className="w-40 shrink-0 flex items-start gap-1.5 pt-1 max-md:w-full"
        title={tooltip}
      >
        {icon && <span className="text-slate-400 dark:text-slate-500">{icon}</span>}
        <span className="text-xs font-medium text-slate-500 dark:text-slate-400">{title}</span>
        {headerActions && <span className="ml-auto">{headerActions}</span>}
      </div>
      <div className="min-w-0 flex-1">
        {children}
      </div>
    </div>
  );
}

function IriLinks({ iris, onNavigate, resolvedLabels }: { iris: string[]; onNavigate?: (iri: string) => void; resolvedLabels?: Record<string, string> }) {
  return (
    <div className="space-y-1">
      {iris.map((iri) => (
        <div key={iri}>
          <button
            onClick={() => onNavigate?.(iri)}
            className={cn(
              "text-sm truncate max-w-full",
              onNavigate
                ? "text-primary-600 hover:text-primary-700 hover:underline dark:text-primary-400"
                : "text-slate-700 dark:text-slate-300"
            )}
            title={iri}
            disabled={!onNavigate}
          >
            {resolvedLabels?.[iri] || getLocalName(iri)}
          </button>
        </div>
      ))}
    </div>
  );
}

function IriList({
  iris,
  onRemove,
  onAdd,
  onNavigate,
  projectId,
  accessToken,
  branch,
  entityFilter,
  placeholder,
  maxItems,
  resolvedLabels,
}: {
  iris: string[];
  onRemove: (iri: string) => void;
  onAdd: (iri: string) => void;
  onNavigate?: (iri: string) => void;
  projectId: string;
  accessToken?: string;
  branch?: string;
  entityFilter?: string;
  placeholder?: string;
  maxItems?: number;
  resolvedLabels?: Record<string, string>;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<{ iri: string; label?: string }[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!query.trim()) { setResults([]); setIsSearching(false); return; }
    setIsSearching(true);
    const timer = setTimeout(async () => {
      try {
        const { projectOntologyApi } = await import("@/lib/api/client");
        const response = await projectOntologyApi.searchEntities(projectId, query.trim(), accessToken, branch, entityFilter);
        setResults(response.results.filter((r: { iri: string }) => !iris.includes(r.iri)));
      } catch { setResults([]); } finally { setIsSearching(false); }
    }, 300);
    return () => clearTimeout(timer);
  }, [query, projectId, accessToken, branch, entityFilter, iris]);

  useEffect(() => {
    if (!isFocused) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) setIsFocused(false);
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [isFocused]);

  const canAddMore = !maxItems || iris.length < maxItems;

  return (
    <div className="space-y-2">
      {iris.map((iri) => (
        <div key={iri} className="flex items-center gap-2">
          <button onClick={() => onNavigate?.(iri)} className="flex-1 truncate text-sm text-primary-600 hover:underline dark:text-primary-400" title={iri}>
            {resolvedLabels?.[iri] || getLocalName(iri)}
          </button>
          <button onClick={() => onRemove(iri)} className="shrink-0 rounded-sm p-1 text-slate-400 hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-900/20 dark:hover:text-red-400" title="Remove">
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
      {canAddMore && (
        <div ref={containerRef} className="relative">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onFocus={() => setIsFocused(true)}
            placeholder={placeholder || "Search to add..."}
            className="w-full rounded-md border border-dashed border-slate-300 bg-white px-2.5 py-1.5 text-sm placeholder:text-slate-400 focus:border-primary-500 focus:border-solid focus:outline-hidden focus:ring-1 focus:ring-primary-500 dark:border-slate-600 dark:bg-slate-700 dark:text-white dark:placeholder:text-slate-500"
          />
          {isFocused && query.trim() && (
            <div className="absolute left-0 top-full z-50 mt-1 w-full rounded-lg border border-slate-200 bg-white shadow-lg dark:border-slate-600 dark:bg-slate-700">
              <div className="max-h-48 overflow-y-auto">
                {isSearching ? (
                  <div className="flex items-center justify-center py-4">
                    <div className="h-4 w-4 animate-spin rounded-full border-2 border-primary-200 border-t-primary-600" />
                  </div>
                ) : results.length > 0 ? (
                  <div className="py-1">
                    {results.map((r) => (
                      <button key={r.iri} onClick={() => { onAdd(r.iri); setQuery(""); setResults([]); }} className="flex w-full items-center px-3 py-2 text-left text-sm hover:bg-slate-50 dark:hover:bg-slate-600">
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium text-slate-900 dark:text-white">{r.label || getLocalName(r.iri)}</p>
                          <p className="truncate text-xs text-slate-500 dark:text-slate-400">{r.iri}</p>
                        </div>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="py-4 text-center text-sm text-slate-500 dark:text-slate-400">No results found</p>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
