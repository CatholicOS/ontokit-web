"use client";

import { useReviewMode } from "@/components/review/ReviewModeProvider";
import { ALT_LABEL, ReviewDetailFallback, ReviewEntityDetail, type EntityReviewDetail } from "@/components/review/ReviewEntityDetail";
import { useState, useEffect, useCallback, useMemo, useRef, useId, type ReactNode } from "react";
import {
  ExternalLink,
  AlertTriangle,
  Info,
  Tag,
  MessageSquare,
  BookOpen,
  ArrowUp,
  FileText,
  XCircle,
  Code,
  Clock,
  Copy,
  Plus,
  Trash2,
  Equal,
  Ban,
  BarChart3,
  Star,
  Tags,
  EyeOff,
  Lightbulb,
  StickyNote,
  Hash,
  Link2,
  LogIn,
  Pencil,
} from "lucide-react";
import { projectOntologyApi, type OWLClassDetail, type ClassUpdatePayload, type AnnotationUpdate } from "@/lib/api/client";
import type { LocalizedString } from "@/lib/api/client";
import { lintApi, type LintIssue } from "@/lib/api/lint";
import { cn, getLocalName, getPreferredLabel } from "@/lib/utils";
import { LanguageFlag } from "@/components/editor/LanguageFlag";
import { LanguagePicker } from "@/components/editor/LanguagePicker";
import { ParentClassPicker } from "@/components/editor/ParentClassPicker";
import { AnnotationRow } from "@/components/editor/standard/AnnotationRow";
import { InlineAnnotationAdder } from "@/components/editor/standard/InlineAnnotationAdder";
import { RelationshipSection, type RelationshipGroup, type RelationshipTarget } from "@/components/editor/standard/RelationshipSection";
import { LABEL_IRI, COMMENT_IRI, DEFINITION_IRI, RELATIONSHIP_PROPERTY_IRIS, SEE_ALSO_IRI, getAnnotationPropertyInfo } from "@/lib/ontology/annotationProperties";
import { AutoSaveAffordanceBar } from "@/components/editor/AutoSaveAffordanceBar";
import { CrossReferencesView } from "@/components/editor/CrossReferencesPanel";
import { SimilarConceptsView } from "@/components/editor/SimilarConceptsPanel";
import { EntityHistoryView } from "@/components/editor/EntityHistoryTab";
import { useCrossReferences } from "@/lib/hooks/useCrossReferences";
import { useEntityHistory } from "@/lib/hooks/useEntityHistory";
import { useSimilarEntities } from "@/lib/hooks/useSimilarEntities";
import { useAutoSave } from "@/lib/hooks/useAutoSave";
import { siblingSuggestionLockReason } from "@/components/editor/TreeNodeContextMenu";
import { useToast } from "@/lib/context/ToastContext";
import { AUTO_SAVE_TEACHING_TOAST } from "@/lib/editor/autoSave";
import { useSuggestions } from "@/lib/hooks/useSuggestions";
import { useTranslationConfig } from "@/lib/hooks/useTranslationConfig";
import { useTranslationState } from "@/lib/hooks/useTranslationState";
import { useAnnounce } from "@/components/ui/ScreenReaderAnnouncer";
import { getTranslationErrorMessage, type OnDemandTranslationPredicate, type TranslationEntityStateItem } from "@/lib/api/translations";
import { SuggestionSkeleton, SuggestImprovementsButton } from "@/components/editor/suggestions";
import { SuggestionBatchReview } from "@/components/editor/suggestions/SuggestionBatchReview";
import { SuggestionReviewCards, type MarkSuggestionDistinct } from "@/components/editor/suggestions/SuggestionReviewCards";
import type { DuplicateCandidate, GeneratedSuggestion } from "@/lib/api/generation";
import { provenanceFromSuggestion } from "@/lib/ontology/suggestionProvenance";
import type { AcceptedClassSuggestion } from "@/lib/editor/generatedEntityPersistence";
import { distinctDecisionsApi } from "@/lib/api/duplicateCheck";
import { treeItemId } from "@/components/editor/shared/EntityTreeNode";
import type { ProjectRole } from "@/lib/api/projects";

/** Ensure an array of localized strings always ends with an empty placeholder row */
export function ensureTrailingEmpty(arr: LocalizedString[]): LocalizedString[] {
  if (arr.length === 0 || arr[arr.length - 1].value.trim() !== "") {
    return [...arr, { value: "", lang: "en" }];
  }
  return arr;
}

function acceptedClassSuggestion(suggestion: GeneratedSuggestion): AcceptedClassSuggestion | undefined {
  const provenance = provenanceFromSuggestion(suggestion);
  return suggestion.definition == null ? provenance : { ...provenance, definition: suggestion.definition };
}

/** Minimal data from the tree node, used as fallback when the API has no data yet */
export interface TreeNodeFallback {
  label: string;
  iri: string;
  parentIri?: string;
  parentLabel?: string;
}

export type ClassSuggestionKind = Extract<GeneratedSuggestion["suggestion_type"], "children" | "siblings">;

export interface ClassSuggestionIntent {
  kind: ClassSuggestionKind;
  iri: string;
  projectId: string;
  branch?: string;
}

interface ClassDetailPanelProps {
  projectId: string;
  classIri: string | null;
  accessToken?: string;
  branch?: string;
  onNavigateToClass?: (iri: string) => void;
  onNavigateToSource?: (iri: string) => void;
  onCopyIri?: (iri: string) => void;
  selectedNodeFallback?: TreeNodeFallback | null;
  canEdit?: boolean;
  onUpdateClass?: (classIri: string, data: ClassUpdatePayload) => Promise<void>;
  refreshKey?: number;
  /** Extra actions rendered in the header row (e.g. Graph button) */
  headerActions?: ReactNode;
  /** Show "Sign in to edit" button for anonymous users when Zitadel is configured */
  showSignInToEdit?: boolean;
  /** Called when anonymous user clicks "Sign in to edit" */
  onSignInToEdit?: () => void;
  /** Show "Propose Edit" button for anonymous users (AUTH_MODE != required) */
  canPropose?: boolean;
  /** Called when anonymous user clicks "Propose Edit" */
  onProposeEdit?: () => void;
  /** True while an anonymous proposal session is being created. */
  isProposeEditStarting?: boolean;
  /** True when anonymous proposal mode is active (editing is allowed) */
  isAnonymousProposalMode?: boolean;

  // LLM suggestion support
  canUseLLM?: boolean;
  llmSuggestionLockedReason?: string;
  byoKey?: string;
  userRole?: ProjectRole;
  classAcceptanceLockedReason?: string;
  onAddSuggestedChild?: (iri: string, label: string, parentIri: string, suggestion?: AcceptedClassSuggestion) => Promise<void>;
  /** When true, auto-fire annotation suggestions when classIri changes (D-09) */
  autoSuggestAnnotationsOnMount?: boolean;
  autoSuggestOnMount?: ClassSuggestionIntent | null;
  onAutoSuggestConsumed?: (intent: ClassSuggestionIntent) => void;
  restoreHiddenTreeFocus?: () => boolean;
}

export function ClassDetailPanel(props: ClassDetailPanelProps) {
  const review = useReviewMode();
  if (!review || !props.classIri) return <ClassDetailContent {...props} />;
  return (
    <ReviewEntityDetail iri={props.classIri} kind="class" branch={props.branch} review={review}>
      {(detail) => (
        <ClassDetailContent {...props} branch={detail.branch} reviewDetail={detail}
          canEdit={false} canUseLLM={false} canPropose={false} showSignInToEdit={false}
          headerActions={undefined} onNavigateToSource={undefined}
          onNavigateToClass={props.onNavigateToClass && ((iri) => review.guard(() => props.onNavigateToClass?.(iri)))} />
      )}
    </ReviewEntityDetail>
  );
}

function ClassDetailContent({
  projectId,
  classIri,
  accessToken,
  branch,
  onNavigateToClass,
  onNavigateToSource,
  onCopyIri,
  selectedNodeFallback,
  canEdit,
  onUpdateClass,
  refreshKey,
  headerActions,
  showSignInToEdit,
  onSignInToEdit,
  canPropose,
  onProposeEdit,
  isProposeEditStarting,
  isAnonymousProposalMode: _isAnonymousProposalMode,
  canUseLLM,
  llmSuggestionLockedReason,
  byoKey,
  userRole: _userRole,
  onAddSuggestedChild,
  classAcceptanceLockedReason,
  autoSuggestAnnotationsOnMount,
  autoSuggestOnMount,
  onAutoSuggestConsumed,
  restoreHiddenTreeFocus,
  reviewDetail,
}: ClassDetailPanelProps & { reviewDetail?: EntityReviewDetail }) {
  const labelId = useId();
  const [batchSize, setBatchSize] = useState(5);
  const [requestVersions, setRequestVersions] = useState({ children: 0, siblings: 0 });
  const subclassTrigger = useRef<HTMLButtonElement>(null);
  const siblingTrigger = useRef<HTMLButtonElement>(null);
  const treeRequests = useRef({ children: false, siblings: false });
  const relationshipLabelScope = useMemo(
    () => ({ projectId, branch, accessToken }),
    [projectId, branch, accessToken],
  );
  const detailKey = useMemo(
    () => ({ scope: relationshipLabelScope, classIri }),
    [relationshipLabelScope, classIri],
  );
  const reviewRevision = reviewDetail?.revision;
  const [detailResult, setDetailResult] = useState<{ key: typeof detailKey; detail: OWLClassDetail } | null>(null);
  const classDetail = detailResult?.key === detailKey ? detailResult.detail : null;

  const [classIssues, setClassIssues] = useState<LintIssue[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [targetLabelCache, setTargetLabelCache] = useState<{
    scope: typeof relationshipLabelScope;
    labels: Record<string, string>;
  }>({ scope: relationshipLabelScope, labels: {} });
  const resolvedTargetLabels = targetLabelCache.labels;
  const [requestedTranslation, setRequestedTranslation] = useState<OnDemandTranslationPredicate | null>(null);
  const [failedTranslation, setFailedTranslation] = useState<OnDemandTranslationPredicate | null>(null);
  const { announce } = useAnnounce();
  const translationConfig = useTranslationConfig(projectId, accessToken);
  const translationState = useTranslationState(
    projectId,
    classIri,
    branch || "main",
    accessToken,
  );
  const translationItems = useMemo(
    () => translationState.state?.items ?? [],
    [translationState.state?.items],
  );
  const languagesConfigured = (translationConfig.config?.language_tags.length ?? 0) > 0;
  const announcedProvisionalRef = useRef("");

  const requestFieldTranslation = useCallback(async (
    predicate: OnDemandTranslationPredicate,
    fieldLabel: string,
  ) => {
    translationState.resetTranslation();
    setFailedTranslation(null);
    if (!window.confirm(`Translate this ${fieldLabel} into the configured languages?`)) return;
    setRequestedTranslation(predicate);
    announce(`${fieldLabel} translation requested and pending.`);
    try {
      await translationState.translateField(predicate);
    } catch {
      setRequestedTranslation(null);
      setFailedTranslation(predicate);
      announce(`${fieldLabel} translation failed. You can retry.`, "assertive");
    }
  }, [announce, translationState]);

  useEffect(() => {
    if (!requestedTranslation) return;
    const arrived = translationItems.some(
      (item) => item.predicate === requestedTranslation &&
        item.value !== null &&
        (item.state === "provisional" || item.state === "verified"),
    );
    if (arrived) {
      const label = requestedTranslation === "skos:definition" ? "Definition" : "Example";
      setRequestedTranslation(null);
      announce(`${label} translations arrived.`);
    }
  }, [announce, requestedTranslation, translationItems]);

  useEffect(() => {
    const provisionalSignature = translationItems
      .filter((item) => item.state === "provisional" && item.value !== null)
      .map((item) => `${item.predicate}:${item.language}:${item.value}`)
      .sort()
      .join("|");
    if (provisionalSignature && provisionalSignature !== announcedProvisionalRef.current) {
      announce("Provisional machine translations are available.");
    }
    announcedProvisionalRef.current = provisionalSignature;
  }, [announce, translationItems]);

  // Edit mode: explicit state (default read-only)
  const [isEditing, setIsEditing] = useState(false);

  // Edit state
  const [editLabels, setEditLabels] = useState<LocalizedString[]>([]);
  const [editComments, setEditComments] = useState<LocalizedString[]>([]);
  const [editParentIris, setEditParentIris] = useState<string[]>([]);
  const [editParentLabels, setEditParentLabels] = useState<Record<string, string>>({});
  const [editAnnotations, setEditAnnotations] = useState<AnnotationUpdate[]>([]);
  const [editRelationships, setEditRelationships] = useState<RelationshipGroup[]>([]);
  const [showParentPicker, setShowParentPicker] = useState(false);

  // Reset labels before rendering another context, including labels copied into a draft.
  if (targetLabelCache.scope !== relationshipLabelScope) {
    setTargetLabelCache({ scope: relationshipLabelScope, labels: {} });
    setEditRelationships((groups) => groups.map((group) => ({
      ...group,
      targets: group.targets.map((target) => ({ ...target, label: getLocalName(target.iri) })),
    })));
  }

  const editInitializedRef = useRef(false);

  // Toast for error feedback
  const toast = useToast();

  // Auto-save hook
  const {
    saveStatus,
    saveError,
    validationError,
    triggerSave,
    flushToGit,
    discardDraft,
    editStateRef,
    restoredDraft,
    clearRestoredDraft,
  } = useAutoSave({
    projectId,
    branch: branch || "main",
    classIri,
    classDetail,
    canEdit: !!canEdit && !!onUpdateClass,
    onUpdateClass,
    onError: (msg) => toast.error(msg),
    onFirstAutoSave: () => toast.info(
      AUTO_SAVE_TEACHING_TOAST.title,
      AUTO_SAVE_TEACHING_TOAST.description,
    ),
  });

  // Keep editStateRef in sync with current edit state (only when editing)
  useEffect(() => {
    if (!isEditing) return;
    editStateRef.current = {
      labels: editLabels,
      comments: editComments,
      parentIris: editParentIris,
      parentLabels: editParentLabels,
      annotations: editAnnotations,
      relationships: editRelationships,
    };
  }, [isEditing, editLabels, editComments, editParentIris, editParentLabels, editAnnotations, editRelationships, editStateRef]);

  // Clear editStateRef when not editing
  useEffect(() => {
    if (!isEditing) {
      editStateRef.current = null;
    }
  }, [isEditing, editStateRef]);

  // Flush any pending draft to git when this panel unmounts (the parent
  // remounts the panel on classIri change via a key prop, so "navigate
  // away" maps to "instance unmount" — flushing in the cleanup function is
  // what carries the user's last edit through to the backend).
  // The flush function captures closure over canEdit/onUpdateClass/etc. and
  // can be re-created mid-render; route the unmount call through a ref that
  // we keep up to date in an effect, so cleanup always sees the latest
  // closure rather than the one captured on first render.
  const flushToGitRef = useRef(flushToGit);
  useEffect(() => {
    flushToGitRef.current = flushToGit;
  }, [flushToGit]);
  useEffect(() => {
    return () => {
      flushToGitRef.current();
    };
  }, []);

  // Initialize edit state from OWLClassDetail.
  // Declared before enterEditMode / cancelEditMode so those callbacks can list
  // it in their dependency arrays without tripping a use-before-declared error.
  const initEditState = useCallback((detail: OWLClassDetail) => {
    setEditLabels(detail.labels.length > 0 ? detail.labels.map((l) => ({ ...l })) : [{ value: "", lang: "en" }]);
    setEditComments(ensureTrailingEmpty(detail.comments.map((c) => ({ ...c }))));
    setEditParentIris([...detail.parent_iris]);
    setEditParentLabels({ ...detail.parent_labels });

    const allAnnotations = detail.annotations || [];
    const regularAnnotations: AnnotationUpdate[] = [];
    const relationships: RelationshipGroup[] = [];

    for (const a of allAnnotations) {
      if (RELATIONSHIP_PROPERTY_IRIS.has(a.property_iri)) {
        const propInfo = getAnnotationPropertyInfo(a.property_iri);
        relationships.push({
          property_iri: a.property_iri,
          property_label: propInfo.displayLabel,
          targets: a.values
            .filter((v) => v.value.trim())
            .map((v) => ({ iri: v.value, label: resolvedTargetLabels[v.value] || getLocalName(v.value) })),
        });
      } else {
        regularAnnotations.push({
          property_iri: a.property_iri,
          values: ensureTrailingEmpty(a.values.map((v) => ({ ...v }))),
        });
      }
    }

    if (!regularAnnotations.find((a) => a.property_iri === DEFINITION_IRI)) {
      regularAnnotations.unshift({ property_iri: DEFINITION_IRI, values: [{ value: "", lang: "en" }] });
    }

    if (relationships.length === 0) {
      relationships.push({ property_iri: SEE_ALSO_IRI, property_label: "See Also", targets: [] });
    }

    setEditAnnotations(regularAnnotations);
    setEditRelationships(relationships);
  }, [resolvedTargetLabels]);

  // Enter edit mode: initialize edit state from classDetail
  const enterEditMode = useCallback(() => {
    if (!classDetail) return;
    initEditState(classDetail);
    editInitializedRef.current = true;
    setIsEditing(true);
  }, [classDetail, initEditState]);

  // Cancel: discard the in-progress draft and re-init from server state.
  // The panel stays in edit mode — the editor is always editable.
  const cancelEditMode = useCallback(() => {
    discardDraft();
    // Explicitly clear the autosave ref so an unmount in the same React
    // batch as this cancel can't resurrect the discarded edit via flushToGit.
    // The editStateRef-sync effect would refill this ref after the next
    // commit anyway, but that's too late if unmount happens first.
    editStateRef.current = null;
    if (classDetail) {
      initEditState(classDetail);
    }
    setShowParentPicker(false);
  }, [classDetail, discardDraft, initEditState, editStateRef]);

  // Manual save: flush the current draft to git. Stays in edit mode.
  const flushDraftToGit = useCallback(async () => {
    triggerSave();
    await flushToGit("manual");
  }, [triggerSave, flushToGit]);

  // Auto-enter edit mode based on continuous editing or restored draft
  useEffect(() => {
    if (isEditing || editInitializedRef.current) return;
    if (!canEdit || !onUpdateClass || !classDetail) return;

    // Restored draft → always auto-enter
    if (restoredDraft && classIri) {
      setEditLabels(restoredDraft.labels.length > 0 ? restoredDraft.labels : [{ value: "", lang: "en" }]);
      setEditComments(ensureTrailingEmpty(restoredDraft.comments));
      setEditParentIris(restoredDraft.parentIris);
      setEditParentLabels(restoredDraft.parentLabels);
      setEditAnnotations(restoredDraft.annotations);
      setEditRelationships(restoredDraft.relationships);
      editInitializedRef.current = true;
      setIsEditing(true);
      clearRestoredDraft();
      return;
    }

    // In editor context (canEdit + onUpdateClass), always auto-enter edit mode.
    enterEditMode();
  }, [classDetail, canEdit, restoredDraft, classIri, clearRestoredDraft, onUpdateClass, isEditing, enterEditMode]);

  // Fetch class data
  useEffect(() => {
    if (!classIri) {
      setDetailResult(null);
      setClassIssues([]);
      return;
    }

    let cancelled = false;
    const fetchClassData = async () => {
      setIsLoading(true);
      setError(null);

      try {
        const [detail, issuesResponse] = await Promise.all([
          projectOntologyApi.getClassDetail(projectId, classIri, accessToken, branch),
          lintApi.getIssues(projectId, accessToken, { subject_iri: classIri, limit: 50 }).catch(() => ({ items: [] })),
        ]);
        if (cancelled) return;
        setDetailResult({ key: detailKey, detail });
        setClassIssues(issuesResponse.items);
      } catch (err) {
        if (cancelled) return;
        const is404 = err instanceof Error &&
          (err.message.includes("Class not found") || err.message.includes("404"));

        if (is404 && selectedNodeFallback?.iri === classIri) {
          setError(null);
        } else if (is404) {
          const localName = getLocalName(classIri);
          setError(`Could not load "${localName}" as an OWL Class, or a Property, or an Individual. Enable Developer mode to see the entity in the source view.`);
        } else {
          setError(err instanceof Error ? err.message : "Failed to load class details");
        }
        setDetailResult(null);
        setClassIssues([]);
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };

    fetchClassData();
    return () => {
      cancelled = true;
    };
  }, [projectId, classIri, accessToken, branch, detailKey, selectedNodeFallback, refreshKey, reviewRevision]);

  // Resolve labels for relationship target IRIs
  useEffect(() => {
    if (!classDetail?.annotations) return;
    const { projectId, branch, accessToken } = relationshipLabelScope;

    const targetIris: string[] = [];
    for (const a of classDetail.annotations) {
      if (RELATIONSHIP_PROPERTY_IRIS.has(a.property_iri)) {
        for (const v of a.values) {
          if (v.value.trim() && !resolvedTargetLabels[v.value]) {
            targetIris.push(v.value);
          }
        }
      }
    }

    if (targetIris.length === 0) return;

    let cancelled = false;
    const resolveLabels = async () => {
      const newLabels: Record<string, string> = {};
      await Promise.all(
        targetIris.map(async (iri) => {
          // Try class endpoint first (most common case)
          try {
            const detail = await projectOntologyApi.getClassDetail(projectId, iri, accessToken, branch);
            const label = getPreferredLabel(detail.labels);
            if (label) { newLabels[iri] = label; return; }
          } catch {
            // Not a class — fall through to entity search
          }
          if (cancelled) return;
          // Fallback: search by local name to resolve individuals/properties
          try {
            const localName = getLocalName(iri);
            const searchResult = await projectOntologyApi.searchEntities(projectId, localName, accessToken, branch);
            const match = searchResult.results.find((r) => r.iri === iri);
            if (match?.label) newLabels[iri] = match.label;
          } catch {
            // Search failed — leave as IRI suffix
          }
        }),
      );
      if (!cancelled && Object.keys(newLabels).length > 0) {
        setTargetLabelCache((prev) => prev.scope === relationshipLabelScope
          ? { ...prev, labels: { ...prev.labels, ...newLabels } }
          : prev);
      }
    };

    resolveLabels();
    return () => { cancelled = true; };
  }, [classDetail, relationshipLabelScope]); // eslint-disable-line react-hooks/exhaustive-deps -- Cache writes should not restart lookups.

  // Patch relationship target labels when async resolution finishes
  useEffect(() => {
    if (!isEditing || Object.keys(resolvedTargetLabels).length === 0) return;
    setEditRelationships((prev) =>
      prev.map((g) => ({
        ...g,
        targets: g.targets.map((t) => {
          const resolved = resolvedTargetLabels[t.iri];
          return resolved && resolved !== t.label ? { ...t, label: resolved } : t;
        }),
      })),
    );
  }, [resolvedTargetLabels, isEditing]);

  // -- Label editing helpers --
  const updateLabel = useCallback((index: number, field: "value" | "lang", newVal: string) => {
    setEditLabels((prev) => prev.map((l, i) => (i === index ? { ...l, [field]: newVal } : l)));
  }, []);

  const removeLabel = useCallback((index: number) => {
    setEditLabels((prev) => prev.filter((_, i) => i !== index));
    requestAnimationFrame(() => triggerSave());
  }, [triggerSave]);

  // -- Comment editing helpers --
  const updateComment = useCallback((index: number, field: "value" | "lang", newVal: string) => {
    setEditComments((prev) => {
      const updated = prev.map((c, i) => (i === index ? { ...c, [field]: newVal } : c));
      return ensureTrailingEmpty(updated);
    });
  }, []);

  const removeComment = useCallback((index: number) => {
    setEditComments((prev) => {
      const updated = prev.filter((_, i) => i !== index);
      return ensureTrailingEmpty(updated);
    });
    requestAnimationFrame(() => triggerSave());
  }, [triggerSave]);

  // -- Parent editing helpers --
  const addParent = useCallback((iri: string, label: string) => {
    setEditParentIris((prev) => [...prev, iri]);
    setEditParentLabels((prev) => ({ ...prev, [iri]: label }));
    requestAnimationFrame(() => triggerSave());
  }, [triggerSave]);

  const removeParent = useCallback((iri: string) => {
    setEditParentIris((prev) => prev.filter((p) => p !== iri));
    requestAnimationFrame(() => triggerSave());
  }, [triggerSave]);

  // -- Annotation editing helpers --
  const updateAnnotationValue = useCallback(
    (propertyIri: string, valueIdx: number, field: "value" | "lang", newVal: string) => {
      setEditAnnotations((prev) =>
        prev.map((a) => {
          if (a.property_iri !== propertyIri) return a;
          const updated = a.values.map((v, vi) => (vi === valueIdx ? { ...v, [field]: newVal } : v));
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

  // -- Relationship editing helpers --
  const addRelationshipTarget = useCallback((groupIdx: number, target: RelationshipTarget) => {
    setEditRelationships((prev) =>
      prev.map((g, i) =>
        i === groupIdx ? { ...g, targets: [...g.targets, target] } : g
      )
    );
    requestAnimationFrame(() => triggerSave());
  }, [triggerSave]);

  const removeRelationshipTarget = useCallback((groupIdx: number, targetIdx: number) => {
    setEditRelationships((prev) =>
      prev.map((g, i) =>
        i === groupIdx ? { ...g, targets: g.targets.filter((_, ti) => ti !== targetIdx) } : g
      )
    );
    requestAnimationFrame(() => triggerSave());
  }, [triggerSave]);

  const changeRelationshipProperty = useCallback((groupIdx: number, newIri: string, newLabel: string) => {
    setEditRelationships((prev) =>
      prev.map((g, i) =>
        i === groupIdx ? { ...g, property_iri: newIri, property_label: newLabel } : g
      )
    );
    requestAnimationFrame(() => triggerSave());
  }, [triggerSave]);

  const addRelationshipGroup = useCallback(() => {
    setEditRelationships((prev) => [
      ...prev,
      { property_iri: SEE_ALSO_IRI, property_label: "See Also", targets: [] },
    ]);
  }, []);

  // ── Suggestion hooks — one per section type ──
  const suggestionOpts = {
    projectId,
    entityIri: classIri,
    branch: branch ?? "main",
    canUseLLM: canUseLLM ?? false,
    accessToken,
    byoKey,
  };

  // Accept handlers
  const handleAcceptChildSuggestion = useCallback(
    async (suggestion: GeneratedSuggestion, editedValue?: string) => {
      // D-07: Create entity directly in tree WITHOUT opening AddEntityDialog
      // New entities retain the accepted suggestion's AI origin (PROV-O).
      if (!onAddSuggestedChild) throw new Error("Generated entity persistence is unavailable.");
      await onAddSuggestedChild(suggestion.iri, editedValue ?? suggestion.label, classIri!, acceptedClassSuggestion(suggestion));
    },
    [onAddSuggestedChild, classIri],
  );

  const subclassAcceptanceReason = classAcceptanceLockedReason ||
    (onAddSuggestedChild ? undefined : "Generated entity persistence is unavailable.");
  const siblingParentReason = siblingSuggestionLockReason(classDetail?.parent_iris ?? []);
  const siblingAcceptanceReason = subclassAcceptanceReason || siblingParentReason;
  const classRequestLockedReason = llmSuggestionLockedReason || classAcceptanceLockedReason;
  const canRequestClasses = !!canUseLLM && !classRequestLockedReason;

  const handleAcceptSiblingSuggestion = useCallback(
    async (suggestion: GeneratedSuggestion, editedValue?: string) => {
      const parentIri = classDetail?.parent_iris[0];
      if (!parentIri) throw new Error("Choose a parent before accepting this sibling suggestion.");
      if (!onAddSuggestedChild) throw new Error("Generated entity persistence is unavailable.");
      await onAddSuggestedChild(suggestion.iri, editedValue ?? suggestion.label, parentIri, acceptedClassSuggestion(suggestion));
    },
    [classDetail?.parent_iris, onAddSuggestedChild],
  );

  const handleAcceptAnnotationSuggestion = useCallback(
    (suggestion: GeneratedSuggestion, editedValue?: string) => {
      if (!suggestion.property_iri) return;
      // PR-6 provenance decision (q9): NOT persisted here — this accept edits an EXISTING entity; statement-level provenance is not expressible in plain Turtle (needs reification/RDF-star) and stamping the whole entity prov:wasGeneratedBy would be false. Kept in the suggestion session + audit log (D-08).
      // Merge into edit annotations state
      setEditAnnotations((prev) => {
        const existing = prev.find((a) => a.property_iri === suggestion.property_iri);
        const newValue = { value: editedValue ?? suggestion.value ?? suggestion.label, lang: suggestion.lang ?? "en" };
        if (existing) {
          return prev.map((a) =>
            a.property_iri === suggestion.property_iri
              ? { ...a, values: ensureTrailingEmpty([...a.values.filter((v) => v.value.trim()), newValue]) }
              : a,
          );
        }
        return [...prev, { property_iri: suggestion.property_iri!, values: ensureTrailingEmpty([newValue]) }];
      });
      requestAnimationFrame(() => triggerSave());
    },
    [triggerSave],
  );

  const handleAcceptParentSuggestion = useCallback(
    (suggestion: GeneratedSuggestion, editedValue?: string) => {
      // PR-6 provenance decision (q9): NOT persisted here — this accept edits an EXISTING entity; statement-level provenance is not expressible in plain Turtle (needs reification/RDF-star) and stamping the whole entity prov:wasGeneratedBy would be false. Kept in the suggestion session + audit log (D-08).
      addParent(suggestion.iri, editedValue ?? suggestion.label);
    },
    [addParent],
  );

  const handleAcceptEdgeSuggestion = useCallback(
    (suggestion: GeneratedSuggestion, editedValue?: string) => {
      if (!suggestion.relationship_type || !suggestion.target_iri) return;
      // PR-6 provenance decision (q9): NOT persisted here — this accept edits an EXISTING entity; statement-level provenance is not expressible in plain Turtle (needs reification/RDF-star) and stamping the whole entity prov:wasGeneratedBy would be false. Kept in the suggestion session + audit log (D-08).
      setEditRelationships((prev) => {
        const existing = prev.find((g) => g.property_iri === suggestion.relationship_type);
        const newTarget: RelationshipTarget = {
          iri: suggestion.target_iri!,
          label: editedValue ?? suggestion.label,
        };
        if (existing) {
          return prev.map((g) =>
            g.property_iri === suggestion.relationship_type
              ? { ...g, targets: [...g.targets, newTarget] }
              : g,
          );
        }
        const propInfo = getAnnotationPropertyInfo(suggestion.relationship_type!);
        return [...prev, {
          property_iri: suggestion.relationship_type!,
          property_label: propInfo.displayLabel,
          targets: [newTarget],
        }];
      });
      requestAnimationFrame(() => triggerSave());
    },
    [triggerSave],
  );

  const childrenSuggestions = useSuggestions({
    ...suggestionOpts,
    canUseLLM: canRequestClasses,
    suggestionType: "children",
    onAccepted: handleAcceptChildSuggestion,
    getAcceptanceError: () => subclassAcceptanceReason ?? null,
  });

  const siblingsSuggestions = useSuggestions({
    ...suggestionOpts,
    canUseLLM: canRequestClasses,
    suggestionType: "siblings",
    onAccepted: handleAcceptSiblingSuggestion,
    getAcceptanceError: () => siblingAcceptanceReason ?? null,
  });

  const subclassRequestReason = classRequestLockedReason || childrenSuggestions.busyReason;
  const siblingRequestReason = classRequestLockedReason || siblingParentReason || siblingsSuggestions.busyReason;

  const annotationsSuggestions = useSuggestions({
    ...suggestionOpts,
    suggestionType: "annotations",
    onAccepted: handleAcceptAnnotationSuggestion,
  });

  const parentsSuggestions = useSuggestions({
    ...suggestionOpts,
    suggestionType: "parents",
    onAccepted: handleAcceptParentSuggestion,
  });

  const edgesSuggestions = useSuggestions({
    ...suggestionOpts,
    suggestionType: "edges",
    onAccepted: handleAcceptEdgeSuggestion,
  });

  // D-09 / M-1: Auto-fire annotation suggestions when navigating via
  // BranchNavigator. The panel is REMOUNTED per selection (key={selectedIri}
  // in both layouts), so an intra-instance "IRI changed" guard could never
  // fire. Instead we fire once on mount when the layout has flagged this
  // navigation as auto-suggest. A per-instance ref guarantees exactly one
  // request even if the flag prop toggles during the instance's lifetime.
  const didAutoSuggestRef = useRef(false);
  useEffect(() => {
    if (didAutoSuggestRef.current) return;
    if (autoSuggestAnnotationsOnMount && classIri && canUseLLM) {
      didAutoSuggestRef.current = true;
      annotationsSuggestions.request();
    }
  }, [classIri, autoSuggestAnnotationsOnMount, canUseLLM]); // eslint-disable-line react-hooks/exhaustive-deps

  const requestClassSuggestions = useCallback((kind: ClassSuggestionKind, fromTree = false) => {
    if (kind === "siblings" && siblingParentReason) return;
    const request = kind === "children" ? childrenSuggestions.request : siblingsSuggestions.request;
    void request(batchSize, () => {
      treeRequests.current[kind] = fromTree;
      setRequestVersions((previous) => ({ ...previous, [kind]: previous[kind] + 1 }));
    });
  }, [batchSize, childrenSuggestions.request, siblingParentReason, siblingsSuggestions.request]);

  const consumedIntent = useRef<ClassSuggestionIntent>(null);
  const shownIntent = useRef<ClassSuggestionIntent>(null);
  useEffect(() => {
    if (!autoSuggestOnMount || consumedIntent.current === autoSuggestOnMount) return;
    if (autoSuggestOnMount.iri !== classIri || autoSuggestOnMount.projectId !== projectId ||
      autoSuggestOnMount.branch !== branch) {
      // The reader left before the class loaded. Drop the request so a later
      // visit to that class never spends a generation call nobody asked for.
      if (shownIntent.current === autoSuggestOnMount) {
        consumedIntent.current = autoSuggestOnMount;
        onAutoSuggestConsumed?.(autoSuggestOnMount);
      }
      return;
    }
    shownIntent.current = autoSuggestOnMount;
    if (!classDetail || !canUseLLM || !accessToken) return;

    consumedIntent.current = autoSuggestOnMount;
    onAutoSuggestConsumed?.(autoSuggestOnMount);
    if (autoSuggestOnMount.kind === "siblings" && siblingParentReason) {
      siblingTrigger.current?.focus();
      return;
    }
    void requestClassSuggestions(autoSuggestOnMount.kind, true);
  }, [accessToken, autoSuggestOnMount, branch, canUseLLM, classDetail, classIri, onAutoSuggestConsumed, projectId, requestClassSuggestions, siblingParentReason]);

  const returnSuggestionFocus = (kind: ClassSuggestionKind) => {
    if (treeRequests.current[kind] && classIri) {
      const row = document.getElementById(treeItemId(classIri));
      const tree = row?.closest<HTMLElement>('[role="tree"]');
      if (tree?.getClientRects().length) {
        tree.focus();
        return;
      }
      if (restoreHiddenTreeFocus?.()) return;
    }
    (kind === "children" ? subclassTrigger : siblingTrigger).current?.focus();
  };

  const markDistinct = useCallback<MarkSuggestionDistinct>(async (
    suggestion: GeneratedSuggestion, candidate: DuplicateCandidate, reason: string,
  ) => {
    if (!accessToken) return;
    const parentIri = suggestion.suggestion_type === "children"
      ? classIri
      : suggestion.suggestion_type === "siblings"
        ? (classDetail?.parent_iris[0] ?? classIri)
        : null;
    await distinctDecisionsApi.mark(projectId, {
      proposed_iri: suggestion.iri,
      label: suggestion.label,
      candidate_iri: candidate.iri,
      candidate_branch: candidate.branch,
      entity_type: "class",
      parent_iri: parentIri,
      reason,
    }, accessToken);
    toast.success(
      "Distinct entities recorded",
      `${suggestion.label} will no longer be blocked by ${candidate.label} while their relevant content remains unchanged.`,
    );
  }, [accessToken, classDetail?.parent_iris, classIri, projectId, toast]);
  const onMarkDistinct = canEdit && accessToken ? markDistinct : undefined;

  const renderSuggestionSlot = (suggestions: ReturnType<typeof useSuggestions>) => (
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
          {suggestions.error} <button onClick={() => { void suggestions.request(); }} className="underline">Retry</button>
        </div>
      )}
      <SuggestionReviewCards review={suggestions} onMarkDistinct={onMarkDistinct} />
    </>
  );

  const getExistingSiblingCount = async () => {
    const children = await Promise.all((classDetail?.parent_iris ?? []).map((parent) =>
      projectOntologyApi.getClassChildren(projectId, parent, accessToken, branch),
    ));
    const siblings = new Set(children.flatMap((response) => response.nodes.map((node) => node.iri)));
    if (classIri) siblings.delete(classIri);
    return siblings.size;
  };

  const translationValues = (predicate: string) =>
    translationItems.filter((item) => item.predicate === predicate);

  const translationItemFor = (predicate: string, value: LocalizedString) =>
    translationValues(predicate).find(
      (item) => item.language === value.lang && item.value === value.value,
    );

  const provisionalOnly = (predicate: string, committed: LocalizedString[]) =>
    translationValues(predicate).filter(
      (item) => item.state === "provisional" && item.value !== null &&
        !committed.some((value) => value.lang === item.language && value.value === item.value),
    );

  const fieldTranslationAction = (
    predicate: OnDemandTranslationPredicate,
    label: string,
    hasSourceValue: boolean,
  ) => {
    if (!hasSourceValue || !languagesConfigured || !canUseLLM) return undefined;
    const isPending = !translationState.pendingNotice && (
      requestedTranslation === predicate ||
      translationState.isTranslationPending ||
      translationValues(predicate).some((item) => item.state === "pending")
    );
    return (
      <button
        type="button"
        onClick={() => void requestFieldTranslation(predicate, label.toLowerCase())}
        disabled={isPending || translationState.isTranslating}
        className="rounded px-1.5 py-0.5 text-[11px] text-primary-700 hover:bg-primary-50 disabled:text-slate-400 dark:text-primary-300 dark:hover:bg-primary-900/20"
        aria-label={isPending ? `${label} translation pending` : `Translate ${label}`}
      >
        {isPending ? "Pending…" : "Translate"}
      </button>
    );
  };

  // Keep a saved suggestion's review mounted across refreshes.
  const reviewingBatch = classDetail && (childrenSuggestions.hasBatch || siblingsSuggestions.hasBatch);
  const showLoading = isLoading && !reviewingBatch && !reviewDetail;

  // Start reads on selection. When a refresh hides already-loaded detail,
  // resume its subscriptions on remount so stale panels refetch as before.
  const subscribeToSecondaryReads = !classDetail || !showLoading;
  const crossReferences = useCrossReferences(projectId, classIri, accessToken, branch, subscribeToSecondaryReads);
  const history = useEntityHistory(projectId, classIri, accessToken, branch, undefined, subscribeToSecondaryReads);
  const similarConcepts = useSimilarEntities(projectId, classIri, accessToken, branch, undefined, subscribeToSecondaryReads);

  // ── Render: empty state ──
  if (!classIri) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-center">
        <div>
          <Info className="mx-auto h-12 w-12 text-slate-300 dark:text-slate-600" />
          <p className="mt-4 text-sm text-slate-500 dark:text-slate-400">
            Select a class from the tree to view its details
          </p>
        </div>
      </div>
    );
  }

  if (showLoading) {
    return (
      <div className="flex h-full items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary-200 border-t-primary-600" />
      </div>
    );
  }

  if (reviewDetail && !classDetail) {
    return <ReviewDetailFallback detail={reviewDetail} iri={classIri}>{error && <p role="alert" className="text-sm">{error}</p>}</ReviewDetailFallback>;
  }

  if (error) {
    return (
      <div className="p-6">
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-center dark:border-red-900/50 dark:bg-red-900/20">
          <AlertTriangle className="mx-auto h-8 w-8 text-red-500" />
          <p className="mt-2 text-sm text-red-700 dark:text-red-400">{error}</p>
        </div>
      </div>
    );
  }

  // No API data — show tree-node fallback if available (unsaved entity)
  if (!classDetail && selectedNodeFallback?.iri === classIri) {
    return (
      <div className="h-full overflow-y-auto">
        <div className="border-b border-slate-200 p-4 dark:border-slate-700">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-8 w-8 items-center justify-center rounded-full bg-owl-class/20 border border-owl-class">
              <span className="text-sm font-bold text-owl-class">C</span>
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                {selectedNodeFallback.label}
                <span className="ml-2 inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800 dark:bg-amber-900/30 dark:text-amber-400">
                  <Clock className="mr-1 h-3 w-3" />
                  Unsaved
                </span>
              </h2>
              <p className="mt-1 truncate text-xs text-slate-500 dark:text-slate-400" title={classIri}>
                {classIri}
              </p>
            </div>
          </div>
        </div>
        <div className="p-4 space-y-3">
          <Section title="Primary Label" tooltip="rdfs:label" icon={<Tag className="h-4 w-4" />}>
            <div className="flex items-center gap-2">
              <span className="text-sm text-slate-700 dark:text-slate-300">{selectedNodeFallback.label}</span>
            </div>
          </Section>
          {selectedNodeFallback.parentIri && (
            <Section title="Parent(s)" tooltip="rdfs:subClassOf" icon={<ArrowUp className="h-4 w-4" />}>
              <IriLink
                iri={selectedNodeFallback.parentIri}
                label={selectedNodeFallback.parentLabel}
                onClick={onNavigateToClass}
              />
            </Section>
          )}
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 dark:border-amber-900/50 dark:bg-amber-900/10">
            <p className="text-sm text-amber-800 dark:text-amber-300">
              This entity has not been saved yet. Save your changes to persist it.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (!classDetail) {
    return null;
  }

  const displayLabel = getPreferredLabel(classDetail.labels) || getLocalName(classDetail.iri);

  return (
    <div className="flex h-full w-full flex-col">
      {/* Header — pinned, always visible */}
      <div className="shrink-0 border-b border-slate-200 p-4 dark:border-slate-700">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-8 w-8 items-center justify-center rounded-full bg-owl-class/20 border border-owl-class">
            <span className="text-sm font-bold text-owl-class">C</span>
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2 max-md:flex-wrap">
              <h2 className="text-lg font-semibold text-slate-900 dark:text-white truncate max-md:w-full max-md:whitespace-normal max-md:break-words">
                {displayLabel}
                {classDetail.deprecated && (
                  <span className="ml-2 inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800 dark:bg-amber-900/30 dark:text-amber-400">
                    <AlertTriangle className="mr-1 h-3 w-3" />
                    Deprecated
                  </span>
                )}
              </h2>
              <div className="flex shrink-0 items-center gap-1 max-md:flex-wrap">
                {headerActions}
                {!canEdit && canPropose && !isEditing && onProposeEdit && (
                  <>
                    <button
                      onClick={onProposeEdit}
                      disabled={isProposeEditStarting}
                      aria-busy={isProposeEditStarting}
                      className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-50 max-md:min-h-11 dark:text-emerald-400 dark:hover:bg-emerald-900/20"
                      title="Propose an edit to this class"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      {isProposeEditStarting ? "Starting…" : "Propose Edit"}
                    </button>
                    {showSignInToEdit && onSignInToEdit && (
                      <button
                        onClick={onSignInToEdit}
                        className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:bg-slate-50 dark:text-slate-400 dark:hover:bg-slate-800"
                        title="Sign in for full editing"
                      >
                        <LogIn className="h-3 w-3" />
                        Sign in for full editing
                      </button>
                    )}
                  </>
                )}
                {!canEdit && !canPropose && !isEditing && showSignInToEdit && onSignInToEdit && (
                  <button
                    onClick={onSignInToEdit}
                    className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-primary-700 hover:bg-primary-50 dark:text-primary-400 dark:hover:bg-primary-900/20"
                    title="Sign in to edit this class"
                  >
                    <LogIn className="h-3.5 w-3.5" />
                    Sign in to edit
                  </button>
                )}
              </div>
            </div>
            <div className="mt-1 flex items-center gap-2">
              <p className="truncate text-xs text-slate-500 dark:text-slate-400" title={classDetail.iri}>
                {classDetail.iri}
              </p>
              {onCopyIri && (
                <button
                  onClick={() => onCopyIri(classDetail.iri)}
                  className="flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-xs text-slate-500 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-700 dark:hover:text-slate-300"
                  title="Copy IRI"
                >
                  <Copy className="h-3 w-3" />
                </button>
              )}
              {onNavigateToSource && (
                <button
                  onClick={() => onNavigateToSource(classDetail.iri)}
                  className="flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-xs text-primary-700 hover:bg-primary-50 hover:text-primary-700 dark:text-primary-400 dark:hover:bg-primary-900/20 dark:hover:text-primary-300"
                  title="View in Source"
                >
                  <Code className="h-3 w-3" />
                  <span>Source</span>
                </button>
              )}
            </div>
          </div>
        </div>
        {reviewDetail?.rows("header")}
      </div>

      {/* ═══ AUTO-SAVE AFFORDANCE BAR — pinned edit toolbar ═══ */}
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
          {translationItems.some((item) => item.state === "pending") && (
            <div role="status" className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <Clock className="h-3.5 w-3.5" />
              Translations pending for this entity
            </div>
          )}
          {!reviewDetail && translationState.translateError && failedTranslation && (
            <p role="alert" className="text-xs text-red-600">
              {getTranslationErrorMessage(translationState.translateError, "Translation failed.")} <button className="underline" onClick={() => void requestFieldTranslation(failedTranslation, failedTranslation === "skos:definition" ? "definition" : "example")}>Retry</button>
            </p>
          )}
          {!reviewDetail && translationState.pendingNotice && (
            <p role="alert" className="text-xs text-amber-700">
              {translationState.pendingNotice}{requestedTranslation && <> <button className="underline" onClick={() => void requestFieldTranslation(requestedTranslation, requestedTranslation === "skos:definition" ? "definition" : "example")}>Retry</button></>}
            </p>
          )}
          {/* Lint Issues (always read-only) */}
          {classIssues.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 dark:border-amber-900/50 dark:bg-amber-900/10">
              <h3 className="mb-2 flex items-center gap-2 text-sm font-medium text-amber-800 dark:text-amber-300">
                <AlertTriangle className="h-4 w-4" />
                Health Issues ({classIssues.length})
              </h3>
              <div className="space-y-2">
                {classIssues.map((issue) => (
                  <IssueItem key={issue.id} issue={issue} />
                ))}
              </div>
            </div>
          )}

          {/* ═══ PRIMARY LABEL ═══ */}
          {isEditing ? (
            <Section title="Primary Label" tooltip="rdfs:label" icon={<Tag className="h-4 w-4" />}>
              <div className="space-y-2">
                {editLabels.map((label, index) => {
                  const language = label.lang || "no language";
                  const repeated = editLabels.some((other, otherIndex) => otherIndex !== index && (other.lang || "no language") === language);
                  const rowName = `(${language})${repeated ? `, row ${index + 1}` : ""}`;
                  return (
                    <div key={index} className="flex items-center gap-2">
                      <label htmlFor={`${labelId}-${index}`} className="sr-only">Primary label {rowName}</label>
                      <input
                        id={`${labelId}-${index}`}
                        type="text"
                        value={label.value}
                        onChange={(e) => updateLabel(index, "value", e.target.value)}
                        onBlur={() => triggerSave()}
                        placeholder="Label text"
                        className="flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm focus:border-primary-500 focus:outline-hidden focus:ring-1 focus:ring-primary-500 dark:border-slate-600 dark:bg-slate-700 dark:text-white"
                      />
                      <LanguagePicker
                        ariaLabel={`Primary label language ${rowName}`}
                        value={label.lang}
                        onChange={(code) => {
                          updateLabel(index, "lang", code);
                          triggerSave();
                        }}
                      />
                      {editLabels.length > 1 ? (
                        <button
                          onClick={() => removeLabel(index)}
                          className="rounded-sm p-1 text-slate-400 hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-900/20 dark:hover:text-red-400"
                          title="Remove label"
                          aria-label={`Remove primary label ${rowName}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      ) : (
                        <div className="rounded-sm p-1">
                          <div className="h-3.5 w-3.5" />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </Section>
          ) : (classDetail.labels.length > 0 || reviewDetail?.has(LABEL_IRI)) ? (
            <Section title="Primary Label" tooltip="rdfs:label" icon={<Tag className="h-4 w-4" />}>
              <div className="space-y-1">
                {(reviewDetail?.literals(LABEL_IRI, classDetail.labels) ?? classDetail.labels).map((label, index) => (
                  <div key={index} className="flex items-center gap-2">
                    {label.lang && <LanguageFlag lang={label.lang} />}
                    <span className="text-sm text-slate-700 dark:text-slate-300">{label.value}</span>
                    <TranslationStateBadge item={translationItemFor("rdfs:label", label)} />
                  </div>
                ))}
                {reviewDetail?.rows(LABEL_IRI)}
                {provisionalOnly("rdfs:label", classDetail.labels).map((item) => (
                  <ProvisionalTranslationValue key={`${item.language}:${item.value}`} item={item} />
                ))}
              </div>
            </Section>
          ) : null}

          {/* ═══ DEFINITION (skos:definition) ═══ */}
          {(() => {
            const defAnnotation = isEditing
              ? editAnnotations.find((a) => a.property_iri === DEFINITION_IRI)
              : classDetail.annotations?.find((a) => a.property_iri === DEFINITION_IRI);

            if (isEditing) {
              const defValues = defAnnotation?.values || [];
              return (
                <Section
                  title="Definition"
                  tooltip="skos:definition"
                  icon={<BookOpen className="h-4 w-4" />}
                  headerActions={canUseLLM ? (
                    <span className="flex flex-wrap items-center gap-1 max-md:justify-end">
                      {fieldTranslationAction("skos:definition", "Definition", defAnnotation?.values.some((value) => value.value.trim()) ?? false)}
                      <SuggestImprovementsButton onRequest={annotationsSuggestions.request} isLoading={annotationsSuggestions.isLoading} disabled={!classIri} />
                    </span>
                  ) : undefined}
                >
                  <div className="space-y-2">
                    {defValues.map((val, vIdx) => {
                      const isGhost = vIdx === defValues.length - 1 && val.value.trim() === "";
                      return (
                        <AnnotationRow
                          key={vIdx}
                          propertyIri={DEFINITION_IRI}
                          value={val.value}
                          lang={val.lang}
                          onValueChange={(v) => updateAnnotationValue(DEFINITION_IRI, vIdx, "value", v)}
                          onLangChange={(l) => updateAnnotationValue(DEFINITION_IRI, vIdx, "lang", l)}
                          onRemove={isGhost ? undefined : () => removeAnnotationValue(DEFINITION_IRI, vIdx)}
                          onBlur={() => triggerSave()}
                          showPropertyLabel={false}
                          placeholder={isGhost ? "Add another Definition \u2014 or translation." : undefined}
                        />
                      );
                    })}
                  </div>
                  {renderSuggestionSlot(annotationsSuggestions)}
                </Section>
              );
            }

            const definitions = defAnnotation?.values ?? [];
            if (definitions.length || reviewDetail?.has(DEFINITION_IRI)) {
              return (
                <Section
                  title="Definition"
                  tooltip="skos:definition"
                  icon={<BookOpen className="h-4 w-4" />}
                  headerActions={canUseLLM ? (
                    <span className="flex flex-wrap items-center gap-1 max-md:justify-end">
                      {fieldTranslationAction("skos:definition", "Definition", definitions.some((value) => value.value.trim()))}
                      <SuggestImprovementsButton onRequest={annotationsSuggestions.request} isLoading={annotationsSuggestions.isLoading} disabled={!classIri} />
                    </span>
                  ) : undefined}
                >
                  <div className="space-y-1">
                    {(reviewDetail?.literals(DEFINITION_IRI, definitions) ?? definitions).map((val, vIndex) => (
                      <div key={vIndex} className="flex items-start gap-2">
                        {val.lang && <LanguageFlag lang={val.lang} />}
                        <span className="text-sm text-slate-700 dark:text-slate-300">{val.value}</span>
                        <TranslationStateBadge item={translationItemFor("skos:definition", val)} />
                      </div>
                    ))}
                    {reviewDetail?.rows(DEFINITION_IRI)}
                    {provisionalOnly("skos:definition", definitions).map((item) => (
                      <ProvisionalTranslationValue key={`${item.language}:${item.value}`} item={item} />
                    ))}
                  </div>
                  {renderSuggestionSlot(annotationsSuggestions)}
                </Section>
              );
            }

            return null;
          })()}

          {/* ═══ COMMENT (rdfs:comment) ═══ */}
          {isEditing ? (
            <Section title="Comment(s)" tooltip="rdfs:comment" icon={<MessageSquare className="h-4 w-4" />}>
              <div className="space-y-2">
                {editComments.map((comment, index) => {
                  const isGhost = index === editComments.length - 1 && comment.value.trim() === "";
                  return (
                    <div key={index} className="flex items-start gap-2">
                      <textarea
                        aria-label={`Comment (${comment.lang || "no language"}), row ${index + 1}`}
                        value={comment.value}
                        onChange={(e) => updateComment(index, "value", e.target.value)}
                        onBlur={() => triggerSave()}
                        placeholder={isGhost ? "Add another Comment \u2014 or translation." : ""}
                        rows={isGhost ? 1 : 2}
                        className="flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm focus:border-primary-500 focus:outline-hidden focus:ring-1 focus:ring-primary-500 dark:border-slate-600 dark:bg-slate-700 dark:text-white"
                      />
                      <div className="mt-1 shrink-0">
                        <LanguagePicker
                          value={comment.lang}
                          onChange={(code) => {
                            updateComment(index, "lang", code);
                            triggerSave();
                          }}
                        />
                      </div>
                      {!isGhost ? (
                        <button
                          onClick={() => removeComment(index)}
                          className="mt-1 shrink-0 rounded-sm p-1 text-slate-400 hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-900/20 dark:hover:text-red-400"
                          title="Remove comment"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      ) : (
                        <div className="mt-1 shrink-0 rounded-sm p-1">
                          <div className="h-3.5 w-3.5" />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </Section>
          ) : (classDetail.comments.length > 0 || reviewDetail?.has(COMMENT_IRI)) ? (
            <Section title="Comment(s)" tooltip="rdfs:comment" icon={<MessageSquare className="h-4 w-4" />}>
              <div className="space-y-1">
                {(reviewDetail?.literals(COMMENT_IRI, classDetail.comments) ?? classDetail.comments).map((comment, index) => (
                  <div key={index} className="flex items-start gap-2">
                    {comment.lang && <LanguageFlag lang={comment.lang} />}
                    <span className="text-sm text-slate-700 dark:text-slate-300">{comment.value}</span>
                  </div>
                ))}
                {reviewDetail?.rows(COMMENT_IRI)}
              </div>
            </Section>
          ) : null}

          {/* ═══ ANNOTATIONS — each property as its own first-class section ═══ */}
          {(() => {
            const annotationGroups = (isEditing ? editAnnotations : classDetail.annotations || [])
              .filter((a) => a.property_iri !== DEFINITION_IRI && !RELATIONSHIP_PROPERTY_IRIS.has(a.property_iri) && a.values.length > 0);

            const existingProperties = new Set(annotationGroups.map(({ property_iri }) => property_iri));
            const removedProperties = reviewDetail?.annotationIris.filter((iri) => !existingProperties.has(iri)) ?? [];
            return (
              <>
                {[...annotationGroups, ...removedProperties.map((property_iri) => ({ property_iri, values: [] }))].map((annotation) => {
                  const propInfo = getAnnotationPropertyInfo(annotation.property_iri);
                  const icon = getAnnotationIcon(annotation.property_iri);

                  if (isEditing) {
                    return (
                      <Section key={annotation.property_iri} title={propInfo.displayLabel} tooltip={propInfo.curie} icon={icon}>
                        <div className="space-y-2">
                          {annotation.values.map((val, vIdx) => {
                            const isGhost = vIdx === annotation.values.length - 1 && val.value.trim() === "";
                            return (
                              <AnnotationRow
                                key={vIdx}
                                propertyIri={annotation.property_iri}
                                value={val.value}
                                lang={val.lang}
                                onValueChange={(v) => updateAnnotationValue(annotation.property_iri, vIdx, "value", v)}
                                onLangChange={(l) => updateAnnotationValue(annotation.property_iri, vIdx, "lang", l)}
                                onRemove={isGhost ? undefined : () => removeAnnotationValue(annotation.property_iri, vIdx)}
                                onBlur={() => triggerSave()}
                                showPropertyLabel={false}
                                placeholder={isGhost ? `Add another ${propInfo.displayLabel} \u2014 or translation.` : undefined}
                              />
                            );
                          })}
                        </div>
                      </Section>
                    );
                  }

                  return (
                    <Section
                      key={annotation.property_iri}
                      title={reviewDetail && annotation.property_iri === ALT_LABEL ? "Synonyms" : propInfo.displayLabel}
                      tooltip={propInfo.curie}
                      icon={icon}
                      headerActions={annotation.property_iri === "http://www.w3.org/2004/02/skos/core#example"
                        ? fieldTranslationAction("skos:example", "Example", annotation.values.some((value) => value.value.trim()))
                        : undefined}
                    >
                      <div className="space-y-1">
                        {(reviewDetail?.literals(annotation.property_iri, annotation.values) ?? annotation.values).map((val, vIdx) => (
                          <div key={vIdx} className="flex items-center gap-2">
                            {val.lang && <LanguageFlag lang={val.lang} />}
                            <span className="text-sm text-slate-700 dark:text-slate-300">{val.value}</span>
                            <TranslationStateBadge item={translationItemFor(propInfo.curie, val)} />
                          </div>
                        ))}
                        {reviewDetail?.rows(annotation.property_iri)}
                        {provisionalOnly(propInfo.curie, annotation.values).map((item) => (
                          <ProvisionalTranslationValue key={`${item.language}:${item.value}`} item={item} />
                        ))}
                      </div>
                    </Section>
                  );
                })}

                {isEditing && (
                  <InlineAnnotationAdder
                    excludeIris={[
                      LABEL_IRI, COMMENT_IRI, DEFINITION_IRI,
                      ...Array.from(RELATIONSHIP_PROPERTY_IRIS),
                      ...editAnnotations.map((a) => a.property_iri),
                    ]}
                    onAdd={(propertyIri, value, lang) => {
                      setEditAnnotations((prev) => {
                        const existing = prev.find((a) => a.property_iri === propertyIri);
                        if (existing) {
                          return prev.map((a) =>
                            a.property_iri === propertyIri
                              ? { ...a, values: ensureTrailingEmpty([...a.values, { value, lang }]) }
                              : a
                          );
                        }
                        return [
                          ...prev,
                          { property_iri: propertyIri, values: ensureTrailingEmpty([{ value, lang }]) },
                        ];
                      });
                      requestAnimationFrame(() => triggerSave());
                    }}
                  />
                )}

                {/* Annotation Suggestion Slot (M-2: the scope toggle was a
                    no-op — GenerateSuggestionsRequest has no scope field, so
                    it has been removed to avoid misleading users.
                    TODO: restore a scope toggle here once the backend accepts a
                    scope parameter on generate-suggestions.) */}
                {canUseLLM && (
                  <div className="mt-2 flex items-center gap-2">
                    <SuggestImprovementsButton
                      onRequest={annotationsSuggestions.request}
                      isLoading={annotationsSuggestions.isLoading}
                      disabled={!classIri}
                    />
                  </div>
                )}
                {renderSuggestionSlot(annotationsSuggestions)}
              </>
            );
          })()}

          {/* ═══ PARENT CLASSES ═══ */}
          {isEditing ? (
            <Section
              title="Parent(s)"
              tooltip="rdfs:subClassOf"
              icon={<ArrowUp className="h-4 w-4" />}
              headerActions={canUseLLM ? (
                <SuggestImprovementsButton onRequest={parentsSuggestions.request} isLoading={parentsSuggestions.isLoading} disabled={!classIri} />
              ) : undefined}
            >
              <div className="space-y-2">
                {editParentIris.map((parentIri) => (
                  <div key={parentIri} className="flex items-center gap-2">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-owl-class/10 border border-owl-class/50">
                      <span className="text-[9px] font-bold text-owl-class">C</span>
                    </span>
                    <span className="flex-1 truncate text-sm text-slate-700 dark:text-slate-300" title={parentIri}>
                      {editParentLabels[parentIri] || getLocalName(parentIri)}
                    </span>
                    <button
                      onClick={() => removeParent(parentIri)}
                      className="rounded-sm p-1 text-slate-400 hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-900/20 dark:hover:text-red-400"
                      title="Remove parent"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
                {showParentPicker ? (
                  <div className="mt-1">
                    <ParentClassPicker
                      projectId={projectId}
                      accessToken={accessToken}
                      branch={branch}
                      excludeIris={[classDetail.iri, ...editParentIris]}
                      contextIri={classDetail.iri}
                      onSelect={addParent}
                      onClose={() => setShowParentPicker(false)}
                    />
                  </div>
                ) : (
                  <button
                    onClick={() => setShowParentPicker(true)}
                    className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-primary-700 hover:bg-primary-50 dark:text-primary-400 dark:hover:bg-primary-900/20"
                  >
                    <Plus className="h-3 w-3" />
                    Add parent
                  </button>
                )}
              </div>
              {renderSuggestionSlot(parentsSuggestions)}
            </Section>
          ) : (classDetail.parent_iris.length > 0 || reviewDetail?.has("parents")) ? (
            <Section
              title="Parent(s)"
              tooltip="rdfs:subClassOf"
              icon={<ArrowUp className="h-4 w-4" />}
              headerActions={canUseLLM ? (
                <SuggestImprovementsButton onRequest={parentsSuggestions.request} isLoading={parentsSuggestions.isLoading} disabled={!classIri} />
              ) : undefined}
            >
              <div className="space-y-1">
                {(reviewDetail?.iris("parents", classDetail.parent_iris) ?? classDetail.parent_iris).map((parentIri) => (
                  <IriLink
                    key={parentIri}
                    iri={parentIri}
                    label={classDetail.parent_labels?.[parentIri]}
                    onClick={onNavigateToClass}
                  />
                ))}
                {reviewDetail?.rows("parents")}
              </div>
              {renderSuggestionSlot(parentsSuggestions)}
            </Section>
          ) : null}

          {/* ═══ RELATIONSHIP(S) ═══ */}
          {(() => {
            const readRelationships: RelationshipGroup[] = isEditing
              ? editRelationships
              : (classDetail.annotations || [])
                  .filter((a) => RELATIONSHIP_PROPERTY_IRIS.has(a.property_iri))
                  .map((a) => {
                    const propInfo = getAnnotationPropertyInfo(a.property_iri);
                    return {
                      property_iri: a.property_iri,
                      property_label: propInfo.displayLabel,
                      targets: a.values
                        .map((v) => v.value)
                        .filter((value) => value.trim())
                        .filter((value) => !reviewDetail || reviewDetail.iris("relationships", [value], a.property_iri).length > 0)
                        .map((iri) => ({ iri, label: resolvedTargetLabels[iri] || getLocalName(iri) })),
                    };
                  });

            const hasRelationships = readRelationships.some((g) => g.targets.length > 0);
            if (!isEditing && !hasRelationships && !reviewDetail?.has("relationships")) return null;

            return (
              <Section
                title="Relationship(s)"
                icon={<Link2 className="h-4 w-4" />}
                headerActions={canUseLLM ? (
                  <SuggestImprovementsButton onRequest={edgesSuggestions.request} isLoading={edgesSuggestions.isLoading} disabled={!classIri} />
                ) : undefined}
              >
                <RelationshipSection
                  groups={readRelationships}
                  isEditing={isEditing}
                  projectId={projectId}
                  accessToken={accessToken}
                  branch={branch}
                  onAddTarget={addRelationshipTarget}
                  onRemoveTarget={removeRelationshipTarget}
                  onChangeProperty={changeRelationshipProperty}
                  onAddGroup={addRelationshipGroup}
                  onNavigateToClass={onNavigateToClass}
                  onSaveNeeded={() => triggerSave()}
                />
                {reviewDetail?.rows("relationships")}
                {renderSuggestionSlot(edgesSuggestions)}
              </Section>
            );
          })()}

          {(canUseLLM || childrenSuggestions.error || siblingsSuggestions.error ||
            childrenSuggestions.hasBatch || siblingsSuggestions.hasBatch) && (
            <Section title="Subclasses" icon={<Plus className="h-4 w-4" />}>
              <div className="flex flex-wrap items-center gap-2">
                <SuggestImprovementsButton
                  ref={subclassTrigger}
                  label="Suggest subclasses"
                  onRequest={() => { void requestClassSuggestions("children"); }}
                  isLoading={childrenSuggestions.isLoading}
                  disabled={!canUseLLM || !!subclassRequestReason}
                  disabledReason={subclassRequestReason}
                />
                <SuggestImprovementsButton
                  ref={siblingTrigger}
                  label="Suggest siblings"
                  onRequest={() => { void requestClassSuggestions("siblings"); }}
                  isLoading={siblingsSuggestions.isLoading}
                  disabled={!canUseLLM || !!siblingRequestReason}
                  disabledReason={siblingRequestReason}
                />
                <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                  Batch size
                  <select
                    className="rounded-md border border-slate-300 bg-white px-2 py-1 text-slate-900 focus-visible:outline-2 focus-visible:outline-primary-600 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:focus-visible:outline-primary-400"
                    value={batchSize}
                    onChange={(event) => setBatchSize(Number(event.target.value))}
                  >
                    <option value={3}>3</option>
                    <option value={5}>5</option>
                    <option value={10}>10</option>
                  </select>
                </label>
              </div>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {classDetail.child_count} existing subclass{classDetail.child_count !== 1 ? "es" : ""}
              </p>
              <SuggestionBatchReview
                title={`Suggested subclasses for ${displayLabel}`}
                parentLabel={displayLabel}
                review={childrenSuggestions}
                acceptanceLockedReason={subclassAcceptanceReason}
                requestLockedReason={classRequestLockedReason}
                onRequest={() => { void requestClassSuggestions("children"); }}
                canRequest={canUseLLM ?? false}
                requestVersion={requestVersions.children}
                returnFocus={() => returnSuggestionFocus("children")}
                siblingCount={classDetail.child_count}
                existingKind="subclass"
                onMarkDistinct={onMarkDistinct}
              />
              <SuggestionBatchReview
                title={`Suggested siblings of ${displayLabel}`}
                parentLabel={classDetail.parent_iris.map((iri) => classDetail.parent_labels?.[iri] || getLocalName(iri)).join(", ")}
                review={siblingsSuggestions}
                acceptanceLockedReason={siblingAcceptanceReason}
                requestLockedReason={classRequestLockedReason}
                onRequest={() => { void requestClassSuggestions("siblings"); }}
                canRequest={!!canUseLLM && !siblingParentReason}
                requestVersion={requestVersions.siblings}
                returnFocus={() => returnSuggestionFocus("siblings")}
                siblingCount={getExistingSiblingCount}
                onMarkDistinct={onMarkDistinct}
              />
            </Section>
          )}

          {/* Statistics (always read-only) */}
          <Section title="Statistics" icon={<BarChart3 className="h-4 w-4" />}>
            <div className="flex items-center gap-4">
              <StatItem label="subclasses" value={classDetail.child_count} />
              <span className="text-slate-300 dark:text-slate-600">&middot;</span>
              <StatItem label="instances" value={classDetail.instance_count ?? "—"} />
            </div>
          </Section>

          <CrossReferencesView query={crossReferences} onNavigateToClass={onNavigateToClass} />
          <EntityHistoryView query={history} />
          {accessToken && (
            <SimilarConceptsView query={similarConcepts} onNavigateToClass={onNavigateToClass} />
          )}

          {/* Equivalent Classes (read-only) */}
          {(!!classDetail.equivalent_iris?.length || reviewDetail?.has("equivalent")) && (
            <Section title="Equivalent Classes" tooltip="owl:equivalentClass" icon={<Equal className="h-4 w-4" />}>
              <div className="space-y-1">
                {(reviewDetail?.iris("equivalent", classDetail.equivalent_iris ?? []) ?? classDetail.equivalent_iris ?? []).map((iri) => (
                  <IriLink key={iri} iri={iri} onClick={onNavigateToClass} />
                ))}
                {reviewDetail?.rows("equivalent")}
              </div>
            </Section>
          )}

          {/* Disjoint Classes (read-only) */}
          {(!!classDetail.disjoint_iris?.length || reviewDetail?.has("disjoint")) && (
            <Section title="Disjoint With" tooltip="owl:disjointWith" icon={<Ban className="h-4 w-4" />}>
              <div className="space-y-1">
                {(reviewDetail?.iris("disjoint", classDetail.disjoint_iris ?? []) ?? classDetail.disjoint_iris ?? []).map((iri) => (
                  <IriLink key={iri} iri={iri} onClick={onNavigateToClass} />
                ))}
                {reviewDetail?.rows("disjoint")}
              </div>
            </Section>
          )}
        </div>
      </div>

    </div>
  );
}

// ── Helpers ──────────────────────────────────────────────────────────

const ANNOTATION_ICON_MAP: Record<string, React.ReactNode> = {
  "http://www.w3.org/2004/02/skos/core#prefLabel": <Star className="h-4 w-4" />,
  "http://www.w3.org/2004/02/skos/core#altLabel": <Tags className="h-4 w-4" />,
  "http://www.w3.org/2004/02/skos/core#hiddenLabel": <EyeOff className="h-4 w-4" />,
  "http://www.w3.org/2004/02/skos/core#example": <Lightbulb className="h-4 w-4" />,
  "http://www.w3.org/2004/02/skos/core#scopeNote": <StickyNote className="h-4 w-4" />,
  "http://www.w3.org/2004/02/skos/core#editorialNote": <StickyNote className="h-4 w-4" />,
  "http://www.w3.org/2004/02/skos/core#historyNote": <StickyNote className="h-4 w-4" />,
  "http://www.w3.org/2004/02/skos/core#changeNote": <StickyNote className="h-4 w-4" />,
  "http://www.w3.org/2004/02/skos/core#notation": <Hash className="h-4 w-4" />,
  "http://www.w3.org/2000/01/rdf-schema#seeAlso": <ExternalLink className="h-4 w-4" />,
  "http://www.w3.org/2000/01/rdf-schema#isDefinedBy": <Link2 className="h-4 w-4" />,
};

function getAnnotationIcon(propertyIri: string): React.ReactNode {
  return ANNOTATION_ICON_MAP[propertyIri] || <FileText className="h-4 w-4" />;
}

function TranslationStateBadge({ item }: { item?: TranslationEntityStateItem }) {
  if (!item || item.state === "missing") return null;
  const styles = {
    verified: "bg-emerald-50 text-emerald-700 dark:bg-emerald-900/20 dark:text-emerald-300",
    provisional: "bg-sky-50 text-sky-700 dark:bg-sky-900/20 dark:text-sky-300",
    pending: "bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300",
  }[item.state];
  return (
    <span
      className={cn("inline-flex rounded-full px-1.5 py-0.5 text-[10px] font-medium", styles)}
      aria-label={`${item.language || "untagged"} translation ${item.state}`}
    >
      {item.state}
    </span>
  );
}

function ProvisionalTranslationValue({ item }: { item: TranslationEntityStateItem }) {
  return (
    <div className="flex items-center gap-2 rounded-md bg-sky-50/60 px-1.5 py-1 dark:bg-sky-900/10">
      {item.language && <LanguageFlag lang={item.language} />}
      <span className="text-sm text-slate-700 dark:text-slate-300">{item.value}</span>
      <TranslationStateBadge item={item} />
      <span className="sr-only">Provisional machine translation</span>
    </div>
  );
}

// ── Sub-components ──────────────────────────────────────────────────

interface SectionProps {
  title: string;
  tooltip?: string;
  icon?: React.ReactNode;
  children: React.ReactNode;
  /** Optional actions rendered after the section title (e.g. SuggestImprovementsButton) */
  headerActions?: React.ReactNode;
}

function Section({ title, tooltip, icon, children, headerActions }: SectionProps) {
  return (
    <div className="flex gap-4 max-md:flex-col max-md:gap-1">
      {/* The label column is 10rem wide: actions take their own line under the
          title there, and sit beside the title once the section stacks. */}
      <div
        data-section-label=""
        className="flex w-40 shrink-0 flex-wrap content-start items-center gap-x-1.5 gap-y-0.5 pt-1 max-md:w-full"
        title={tooltip}
      >
        {icon && <span className="text-slate-400 dark:text-slate-500">{icon}</span>}
        <span className="text-xs font-medium text-slate-500 dark:text-slate-400">{title}</span>
        {headerActions && (
          <span className="flex min-w-0 max-md:ml-auto md:-ml-2.5 md:basis-full">{headerActions}</span>
        )}
      </div>
      <div className="min-w-0 flex-1">
        {children}
      </div>
    </div>
  );
}

interface IriLinkProps {
  iri: string;
  label?: string;
  onClick?: (iri: string) => void;
}

function IriLink({ iri, label, onClick }: IriLinkProps) {
  const displayLabel = label || getLocalName(iri);

  return (
    <button
      onClick={() => onClick?.(iri)}
      className={cn(
        "flex items-center gap-2 text-sm text-primary-700 hover:text-primary-700 hover:underline dark:text-primary-400 dark:hover:text-primary-300",
        !onClick && "cursor-default hover:no-underline"
      )}
      title={iri}
      disabled={!onClick}
    >
      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-owl-class/10 border border-owl-class/50">
        <span className="text-[9px] font-bold text-owl-class">C</span>
      </span>
      {displayLabel}
      <ExternalLink className="h-3 w-3 opacity-50" />
    </button>
  );
}

interface StatItemProps {
  label: string;
  value: number | string | null;
}

function StatItem({ label, value }: StatItemProps) {
  return (
    <span className="text-sm text-slate-700 dark:text-slate-300">
      <span className="font-medium">{value}</span>{" "}
      <span className="text-slate-500 dark:text-slate-400">{label}</span>
    </span>
  );
}

interface IssueItemProps {
  issue: LintIssue;
}

const issueIcons = {
  error: <XCircle className="h-3.5 w-3.5 text-red-500" />,
  warning: <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />,
  info: <Info className="h-3.5 w-3.5 text-blue-500" />,
};

const issueColors = {
  error: "bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300",
  warning: "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300",
  info: "bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300",
};

function IssueItem({ issue }: IssueItemProps) {
  return (
    <div className={cn("rounded-md px-2.5 py-1.5 text-xs", issueColors[issue.issue_type])}>
      <div className="flex items-start gap-1.5">
        <span className="mt-0.5 shrink-0">{issueIcons[issue.issue_type]}</span>
        <div>
          <span className="font-medium">{issue.rule_id}:</span>{" "}
          <span>{issue.message}</span>
        </div>
      </div>
    </div>
  );
}
