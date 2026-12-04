"use client";

import { useReviewNavigationGuard } from "@/components/review/ReviewModeProvider";
import type { AcceptedSuggestionProvenance } from "@/lib/ontology/suggestionProvenance";

import { useState, useCallback, useRef, useEffect, useMemo } from "react";
import dynamic from "next/dynamic";
import * as Tabs from "@radix-ui/react-tabs";
import { EntitySourcePreview } from "@/components/editor/EntitySourcePreview";
import { FileCode, TreePine, Code, Share2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { ReviewGraphDetail, usePhoneGraphHeight } from "@/components/review/ReviewGraphDetail";
import { Button } from "@/components/ui/button";
import { LLMBudgetBanner } from "@/components/editor/LLMBudgetBanner";
import { LLMRoleBadge } from "@/components/editor/LLMRoleBadge";
import { useLLMGate } from "@/lib/hooks/useLLMGate";
import type { ProjectRole } from "@/lib/api/projects";
import { BulkExpansionMenuContext, suggestionLockReason, type OnClassSuggest } from "@/components/editor/TreeNodeContextMenu";
import { BulkExpansionDialog, useBulkExpansionControls } from "@/components/editor/suggestions/BulkExpansionDialog";
import { BulkExpansionReview } from "@/components/editor/suggestions/BulkExpansionReview";
import { ClassTree } from "@/components/editor/ClassTree";
import { ClassDetailPanel, type TreeNodeFallback, type ClassSuggestionIntent } from "@/components/editor/ClassDetailPanel";
import { ResizablePanelDivider } from "@/components/editor/ResizablePanelDivider";
import { EntityTabBar, type EntityTab } from "@/components/editor/standard/EntityTabBar";
import { PropertyTree } from "@/components/editor/standard/PropertyTree";
import { IndividualList } from "@/components/editor/standard/IndividualList";
import { PropertyDetailPanel } from "@/components/editor/PropertyDetailPanel";
import { IndividualDetailPanel } from "@/components/editor/IndividualDetailPanel";
import { EntityTreeToolbar } from "@/components/editor/shared/EntityTreeToolbar";
import { ChangedEntitiesProvider } from "@/components/editor/shared/ChangedEntitiesContext";
import { RecentChangesTree } from "@/components/editor/shared/RecentChangesToggle";
import { useReviewMode } from "@/components/review/ReviewModeProvider";
import { useReviewDetailRef } from "@/lib/hooks/useReviewTree";
import { TrustExplainer, mintingLockReason, type TrustGate } from "@/components/editor/TrustExplainer";
import { DraggableTreeWrapper } from "@/components/editor/shared/DraggableTreeWrapper";
import { useInvalidateChangedEntitiesAfterSave } from "@/lib/hooks/useChangedEntities";
import { useTreeSearch } from "@/lib/hooks/useTreeSearch";
import { useFilteredTree } from "@/lib/hooks/useFilteredTree";
import { useTreeDragDrop, type DragMode } from "@/lib/hooks/useTreeDragDrop";
import { useToast } from "@/lib/context/ToastContext";
import { PendingSuggestionBadge } from "@/components/editor/PendingSuggestionBadge";
import { useAutoSuggestNavigation } from "@/lib/hooks/useAutoSuggestNavigation";
import { BranchNavigator } from "@/components/editor/BranchNavigator";
import { useSuggestionStore } from "@/lib/stores/suggestionStore";
import { useByoKeyStore } from "@/lib/stores/byoKeyStore";
import type { ClassUpdatePayload } from "@/lib/api/client";
import type { TurtlePropertyUpdateData } from "@/lib/ontology/turtlePropertyUpdater";
import type { TurtleIndividualUpdateData } from "@/lib/ontology/turtleIndividualUpdater";
import type { ClassTreeNode } from "@/lib/ontology/types";
import type { OntologySourceEditorRef, SourceDraft } from "@/components/editor/OntologySourceEditor";
import type { IriPosition } from "@/lib/editor/indexWorker";
import { useDraftStore } from "@/lib/stores/draftStore";
import { useSelectionStore } from "@/lib/stores/selectionStore";
import { getLocalName } from "@/lib/utils";
import { extractTreeLabelMap } from "@/lib/graph/buildGraphData";
import { useAnnounce } from "@/components/ui/ScreenReaderAnnouncer";

const OntologySourceEditor = dynamic(
  () => import("@/components/editor/OntologySourceEditor").then((mod) => mod.OntologySourceEditor),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full items-center justify-center bg-white dark:bg-slate-800">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary-200 border-t-primary-600" />
      </div>
    ),
  }
);

const OntologyGraph = dynamic(
  () => import("@/components/graph/OntologyGraph").then((mod) => mod.OntologyGraph),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full items-center justify-center bg-white dark:bg-slate-800">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary-200 border-t-primary-600" />
      </div>
    ),
  }
);

type DeveloperView = "tree" | "source" | "graph";

export interface DeveloperEditorLayoutProps {
  /** Review mode owns Tree versus Graph; when set, the review bar and URL control the view. */
  reviewView?: "tree" | "graph";
  onReviewViewChange?: (view: "tree" | "graph") => void;
  projectId: string;
  accessToken?: string;
  activeBranch?: string;
  canEdit: boolean;
  canSuggest?: boolean;
  /** Trust-ladder state for entity minting (R8). Absent = ladder not applicable. */
  trustGate?: TrustGate;
  isSuggestionMode?: boolean;
  userRole?: ProjectRole | null;

  // Tree state (from useOntologyTree)
  nodes: ClassTreeNode[];
  isTreeLoading: boolean;
  treeError: string | null;
  selectedIri: string | null;
  selectNode: (iri: string) => void;
  expandNode: (iri: string) => void;
  collapseNode: (iri: string) => void;
  expandOneLevel: () => Promise<void>;
  expandAllFully: () => Promise<void>;
  collapseAll: () => void;
  collapseOneLevel: () => void;
  hasExpandableNodes: boolean;
  hasExpandedNodes: boolean;
  isExpandingAll: boolean;
  navigateToNode: (iri: string) => Promise<void>;

  // Source state (managed by orchestrator)
  sourceContent: string;
  isSourceReady?: boolean;
  sourceScope?: { projectId: string; branch?: string; filePath?: string };
  sourceFilePath?: string;
  setSourceContent: (content: string | ((prev: string) => string)) => void;
  isLoadingSource: boolean;
  sourceError: string | null;
  isPreloading: boolean;
  loadSourceContent: (isPreload?: boolean) => Promise<void>;
  sourceIriIndex: Map<string, IriPosition>;
  pendingScrollIri: string | null;
  setPendingScrollIri: (iri: string | null) => void;
  sourceEditorRef: React.RefObject<OntologySourceEditorRef | null>;

  // Actions
  sourceRevision?: string | null;
  sourceDraft?: SourceDraft;
  onSourceDraftChange?: (draft: SourceDraft | undefined) => void;
  onSaveSource: (content: string, baseRevision?: string | null) => Promise<void>;
  onAddEntity: (parentIri?: string) => void;
  onDeleteClass?: (iri: string, label: string) => void;
  onCopyIri?: (iri: string) => void;

  // Detail panel
  selectedNodeFallback: TreeNodeFallback | null;

  // Class editing
  onUpdateClass?: (classIri: string, data: ClassUpdatePayload) => Promise<void>;
  detailRefreshKey?: number;

  // Property & Individual editing
  onUpdateProperty?: (propertyIri: string, data: TurtlePropertyUpdateData) => Promise<void>;
  onUpdateIndividual?: (individualIri: string, data: TurtleIndividualUpdateData) => Promise<void>;

  // Drag-and-drop reparenting
  onReparentClass?: (classIri: string, oldParentIris: string[], newParentIris: string[], mode: DragMode) => Promise<void>;
  reparentOptimistic?: (iri: string, oldParentIri: string | null, newParentIri: string | null) => { previousNodes: ClassTreeNode[] };
  rollbackReparent?: (snapshot: { previousNodes: ClassTreeNode[] }) => void;

  /** Ref populated with a function to navigate to any entity type */
  entityNavigationRef?: React.RefObject<((iri: string, type?: string) => void) | null>;

  // Sign-in-to-edit affordance for anonymous users
  showSignInToEdit?: boolean;
  onSignInToEdit?: () => void;

  // Anonymous proposal mode
  canPropose?: boolean;
  onProposeEdit?: () => void;
  isProposeEditStarting?: boolean;
  isAnonymousProposalMode?: boolean;

  // LLM suggestion support
  classAcceptanceLockedReason?: string;
  onAddSuggestedChild?: (iri: string, label: string, parentIri: string, provenance?: AcceptedSuggestionProvenance) => Promise<void>;
  /** Create a new PROPERTY entity from an accepted sub-property suggestion (B-1). */
  onAddSuggestedProperty?: (iri: string, label: string, parentIri: string, propertyType: "object" | "data" | "annotation", provenance?: AcceptedSuggestionProvenance) => Promise<void>;
  acceptedSuggestionIris?: Set<string>;
}

export function DeveloperEditorLayout(props: DeveloperEditorLayoutProps) {
  const {
    projectId,
    accessToken,
    activeBranch,
    canEdit,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    canSuggest = false,
    trustGate,
    isSuggestionMode = false,
    userRole,
    nodes,
    isTreeLoading,
    treeError,
    selectedIri,
    selectNode,
    expandNode,
    collapseNode,
    expandOneLevel,
    expandAllFully,
    collapseAll,
    collapseOneLevel,
    hasExpandableNodes,
    hasExpandedNodes,
    isExpandingAll,
    navigateToNode,
    sourceContent,
    sourceFilePath,
    sourceScope,
    setSourceContent,
    isLoadingSource,
    sourceError,
    isPreloading,
    loadSourceContent,
    sourceIriIndex,
    pendingScrollIri,
    setPendingScrollIri,
    sourceEditorRef,
    sourceRevision,
    sourceDraft,
    onSourceDraftChange,
    onSaveSource,
    onAddEntity,
    onDeleteClass,
    onCopyIri,
    selectedNodeFallback,
    onUpdateClass,
    detailRefreshKey,
    onUpdateProperty,
    onUpdateIndividual,
    onReparentClass,
    reparentOptimistic,
    rollbackReparent,
    showSignInToEdit,
    onSignInToEdit,
    canPropose,
    onProposeEdit,
    isProposeEditStarting,
    isAnonymousProposalMode,
    onAddSuggestedChild,
    onAddSuggestedProperty,
    acceptedSuggestionIris,
  } = props;

  // Trust ladder (R8, AE2): one derivation, shared by every minting
  // affordance in this layout, so the toolbar, the tree and the context menu
  // can never tell a contributor three different stories.
  const mintingLocked = trustGate?.locked === true;
  const mintingLockedReason = mintingLockReason(trustGate);
  const classAcceptanceLockedReason = props.classAcceptanceLockedReason || mintingLockedReason || undefined;
  // Trusted suggesters mint through the suggestion branch rather than the
  // direct-edit path. Keep that affordance visible in suggestion mode; the
  // capability gate decides whether it is enabled.
  const canAddEntity = canEdit || isSuggestionMode;

  // The editor supplies the update action even when a resumed session is read-only.
  const isEditor = !!onUpdateClass;
  useInvalidateChangedEntitiesAfterSave(projectId, accessToken, isEditor);
  const toast = useToast();
  const { announce } = useAnnounce();
  const llmGate = useLLMGate(projectId, userRole);
  const llmSuggestionLockedReason = suggestionLockReason(llmGate);
  const [suggestionIntent, setSuggestionIntent] = useState<ClassSuggestionIntent | null>(null);
  const consumeSuggestionIntent = useCallback((intent: ClassSuggestionIntent) => {
    setSuggestionIntent((current) => current === intent ? null : current);
  }, []);

  // Suggestion store for pending count badge
  const pendingCount = useSuggestionStore((s) =>
    s.getPendingCount({ projectId, branch: activeBranch ?? "main" })
  );
  const byoEntry = useByoKeyStore((s) => s.getEntry(projectId));

  const scrollToFirstPending = useCallback(() => {
    const firstCard = document.querySelector('[role="listitem"]');
    firstCard?.scrollIntoView({ behavior: "smooth", block: "center" });
    (firstCard as HTMLElement)?.focus();
  }, []);

  const { schedule: handleAutoSuggest, shouldSuggest: isAutoSuggesting } = useAutoSuggestNavigation(
    selectedIri, llmGate.canUseLLM, `${projectId}\0${activeBranch ?? ""}`,
  );

  // Draft badges
  const getDraftIris = useDraftStore((s) => s.getDraftIris);
  const drafts = useDraftStore((s) => s.drafts);
  const draftIris = useMemo(
    () => new Set(getDraftIris(projectId, activeBranch || "main")),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [getDraftIris, projectId, activeBranch, drafts],
  );

  // Tree label hints for graph nodes and detail panels
  const treeLabelHints = useMemo(() => extractTreeLabelMap(nodes), [nodes]);
  const treeLabelHintsRecord = useMemo(() => Object.fromEntries(treeLabelHints), [treeLabelHints]);

  // Drag-and-drop reparenting
  const handleDndReparent = useCallback(async (
    classIri: string,
    oldParentIris: string[],
    newParentIris: string[],
    mode: DragMode,
  ) => {
    if (!onReparentClass || !reparentOptimistic || !rollbackReparent) return;

    const oldTreeParent = oldParentIris[0] || null;
    const newTreeParent = newParentIris[0] || null;
    const snapshot = reparentOptimistic(classIri, oldTreeParent, newTreeParent);

    try {
      await onReparentClass(classIri, oldParentIris, newParentIris, mode);
    } catch (err) {
      rollbackReparent(snapshot);
      toast.error(
        "Failed to reparent class",
        err instanceof Error ? err.message : "Unknown error",
      );
      throw err;
    }
  }, [onReparentClass, reparentOptimistic, rollbackReparent, toast]);

  const {
    dragState,
    undoAction,
    handleDragStart,
    handleDragOver,
    handleDragEnd,
    handleDragCancel,
    handleUndo,
    clearUndo,
    handleDragEnterNode,
    handleDragLeaveNode,
  } = useTreeDragDrop({
    nodes,
    canEdit: canEdit || isSuggestionMode,
    expandNode,
    onReparent: handleDndReparent,
    onAnnounce: announce,
  });

  // Show undo toast when reparent succeeds
  useEffect(() => {
    if (undoAction) {
      const label = undoAction.classLabel || getLocalName(undoAction.classIri);
      toast.addToast({
        type: "success",
        title: `Moved "${label}"`,
        duration: 5000,
        action: {
          label: "Undo",
          onClick: handleUndo,
        },
      });
      clearUndo();
    }
  }, [undoAction, toast, handleUndo, clearUndo]);

  const { reviewView, onReviewViewChange } = props;
  // A removed class, or the old place of a moved one, reads from the base ref (KTD13).
  const classDetailBranch = useReviewDetailRef(useReviewMode(), selectedIri, activeBranch);
  const guardReviewNavigation = useReviewNavigationGuard();
  const [ownViewMode, setOwnViewMode] = useState<DeveloperView>("tree");
  const viewMode: DeveloperView = reviewView ?? ownViewMode;
  const graphPaneRef = useRef<HTMLDivElement>(null);
  usePhoneGraphHeight(graphPaneRef, !!reviewView && viewMode === "graph");
  const setViewMode = useCallback((mode: DeveloperView) => {
    if (!reviewView) setOwnViewMode(mode);
    else if (mode !== "source" && mode !== reviewView) guardReviewNavigation(() => onReviewViewChange?.(mode));
  }, [reviewView, onReviewViewChange, guardReviewNavigation]);
  const [detailTab, setDetailTab] = useState("detail");
  const toolbarRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const bulkExpansion = useBulkExpansionControls({
    nodes, projectId, branch: activeBranch ?? "main", accessToken, byoKey: byoEntry?.key, canUseLLM: llmGate.canUseLLM,
    classAcceptanceLockedReason,
    returnReviewFocus: () => {
      const tree = viewMode === "tree" ? contentRef.current?.querySelector<HTMLElement>('[role="tree"][tabindex="0"]') : null;
      const activeView = toolbarRef.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
      (tree ?? activeView)?.focus({ preventScroll: true });
    },
  });
  const suggestFromTree = useCallback<OnClassSuggest>((iri, kind) => {
    setSuggestionIntent({ iri, kind, projectId, branch: activeBranch });
    setDetailTab("detail");
    selectNode(iri);
  }, [activeBranch, projectId, selectNode]);
  const sourceScopeKey = JSON.stringify([projectId, activeBranch, sourceFilePath]);
  const sourceMatchesScope = !sourceScope || (
    sourceScope.projectId === projectId && sourceScope.branch === activeBranch && sourceScope.filePath === sourceFilePath
  );
  const isSourceReady = sourceMatchesScope && (props.isSourceReady ?? !!sourceContent);
  const preloadStartedRef = useRef<string | null>(null);
  const sourceRequestedRef = useRef<string | null>(null);
  useEffect(() => {
    preloadStartedRef.current = null;
    sourceRequestedRef.current = null;
  }, [sourceScopeKey]);

  // Panel width state (default 320px = w-80)
  const [treePanelWidth, setTreePanelWidth] = useState(320);

  // Entity tab state
  const [activeTab, setActiveTab] = useState<EntityTab>("classes");
  useEffect(() => {
    setSuggestionIntent((intent) => intent && (
      intent.iri !== selectedIri || intent.projectId !== projectId || intent.branch !== activeBranch ||
      viewMode !== "tree" || activeTab !== "classes" || detailTab !== "detail"
    ) ? null : intent);
  }, [selectedIri, projectId, activeBranch, viewMode, activeTab, detailTab]);

  // Track selected entity per tab (properties/individuals have their own selection)
  const [selectedPropertyIri, setSelectedPropertyIri] = useState<string | null>(null);
  const [selectedIndividualIri, setSelectedIndividualIri] = useState<string | null>(null);

  // Expose entity navigation to parent via ref
  const { entityNavigationRef, navigateToNode: navToNode, setPendingScrollIri: setScrollIri } = props;
  useEffect(() => {
    if (!entityNavigationRef) return;

    const handler = (iri: string, type?: string) => {
      if (type !== "other") {
        if (!onSourceDraftChange && viewMode === "source" && sourceEditorRef.current) {
          setSourceContent(sourceEditorRef.current.getValue());
        }
        // Review keeps the view the reviewer chose while Previous and Next move.
        if (!reviewView) setViewMode("tree");
        else setDetailTab("detail");
      }
      if (type === "property") {
        setActiveTab("properties");
        setSelectedPropertyIri(iri);
      } else if (type === "individual") {
        setActiveTab("individuals");
        setSelectedIndividualIri(iri);
      } else if (type === "other") {
        // Untyped entities: switch to source view and scroll to IRI
        setViewMode("source");
        setScrollIri(iri);
      } else {
        setActiveTab("classes");
        navToNode(iri);
      }
    };

    entityNavigationRef.current = handler;
    return () => {
      if (entityNavigationRef.current === handler) {
        entityNavigationRef.current = null;
      }
    };
  }, [entityNavigationRef, navToNode, setScrollIri, viewMode, sourceEditorRef, setSourceContent, onSourceDraftChange, reviewView, setViewMode]);

  // Mirror the active-tab selection into the shared store so cross-page chrome
  // (e.g. the Viewer/Editor switcher, the side-page Back-to-project link via
  // useProjectHomeHref) can synthesize the right ?<type>Iri= key without having
  // to know about local-state plumbing here.
  //
  // No unmount cleanup: an unmount-clear races with side-page navigation —
  // the editor unmounts before settings/PRs/etc render, so reading the store
  // there returns null and the back-link drops the selection. The next editor
  // mount (same or different project) overwrites the store from its own URL
  // params, so stale values are short-lived and harmless.
  const setSelection = useSelectionStore((s) => s.setSelection);
  useEffect(() => {
    if (activeTab === "classes") {
      setSelection(selectedIri ?? null, selectedIri ? "class" : null);
    } else if (activeTab === "properties") {
      setSelection(selectedPropertyIri ?? null, selectedPropertyIri ? "property" : null);
    } else {
      setSelection(selectedIndividualIri ?? null, selectedIndividualIri ? "individual" : null);
    }
  }, [activeTab, selectedIri, selectedPropertyIri, selectedIndividualIri, setSelection]);

  // Property node list for BranchNavigator
  const [propertyNodes, setPropertyNodes] = useState<{ iri: string; label: string }[]>([]);

  // Shared search state
  const {
    showSearch,
    searchQuery,
    searchResults,
    isSearching,
    searchInputRef,
    toggleSearch,
    closeSearch,
    setSearchQuery,
    handleSearchSelect: baseSearchSelect,
  } = useTreeSearch({
    projectId,
    accessToken,
    branch: activeBranch,
    onSearchSelect: navigateToNode,
  });

  // Filtered tree search for classes
  const { filteredNodes, isBuilding: isFilteredTreeBuilding, truncated: filteredTreeTruncated } = useFilteredTree({
    searchResults: showSearch ? searchResults : null,
    projectId,
    accessToken,
    branch: activeBranch,
  });

  const handleSearchSelect = (iri: string) => {
    guardReviewNavigation(() => {
      baseSearchSelect(iri);
      closeSearch();
    });
  };

  // Preload source on hover
  const handleSourceTabHover = useCallback(() => {
    if (!isSourceReady && !sourceError && !isLoadingSource && !isPreloading && preloadStartedRef.current !== sourceScopeKey) {
      preloadStartedRef.current = sourceScopeKey;
      loadSourceContent(true);
    }
  }, [isSourceReady, sourceError, sourceScopeKey, isLoadingSource, isPreloading, loadSourceContent]);

  useEffect(() => {
    if ((viewMode === "source" || (viewMode === "tree" && detailTab === "source"))
      && !isSourceReady && !sourceError && !isLoadingSource && !isPreloading
      && sourceRequestedRef.current !== sourceScopeKey) {
      sourceRequestedRef.current = sourceScopeKey;
      void loadSourceContent(false);
    }
  }, [viewMode, detailTab, isSourceReady, sourceError, isLoadingSource, isPreloading, sourceScopeKey, loadSourceContent]);

  const handleViewModeChange = useCallback((mode: DeveloperView) => {
    if (!onSourceDraftChange && viewMode === "source" && mode !== "source" && sourceEditorRef.current) {
      setSourceContent(sourceEditorRef.current.getValue());
    }
    setViewMode(mode);
  }, [viewMode, sourceEditorRef, setSourceContent, onSourceDraftChange, setViewMode]);

  const handleNavigateToSource = useCallback((iri: string) => {
    setViewMode("source");
    setPendingScrollIri(iri);
    if (sourceEditorRef.current && sourceIriIndex.size > 0) {
      sourceEditorRef.current.scrollToIri(iri);
    }
  }, [sourceIriIndex, sourceEditorRef, setPendingScrollIri, setViewMode]);

  const classDetail = (
    <ClassDetailPanel
      // Remount on selection change so internal edit-state and
      // refs reset cleanly between selections.
      key={selectedIri ?? "no-class"}
      projectId={projectId}
      classIri={selectedIri}
      accessToken={accessToken}
      branch={classDetailBranch}
      onNavigateToClass={(iri) => navigateToNode(iri)}
      onNavigateToSource={handleNavigateToSource}
      onCopyIri={onCopyIri}
      selectedNodeFallback={selectedNodeFallback}
      canEdit={canEdit || isSuggestionMode}
      onUpdateClass={onUpdateClass}
      refreshKey={detailRefreshKey}
      showSignInToEdit={showSignInToEdit}
      onSignInToEdit={onSignInToEdit}
      canPropose={canPropose}
      onProposeEdit={onProposeEdit}
      isProposeEditStarting={isProposeEditStarting}
      isAnonymousProposalMode={isAnonymousProposalMode}
      canUseLLM={llmGate.canUseLLM}
      llmSuggestionLockedReason={llmSuggestionLockedReason}
      byoKey={byoEntry?.key}
      onAddSuggestedChild={onAddSuggestedChild}
      classAcceptanceLockedReason={classAcceptanceLockedReason}
      autoSuggestAnnotationsOnMount={isAutoSuggesting}
      autoSuggestOnMount={suggestionIntent}
      onAutoSuggestConsumed={consumeSuggestionIntent}
      headerActions={selectedIri ? (
        <BranchNavigator
          nodes={nodes}
          selectedIri={selectedIri}
          onNavigate={(iri) => selectNode(iri)}
          autoSuggestOnNavigate={true}
          scheduleAutoSuggest={handleAutoSuggest}
        />
      ) : undefined}
    />
  );

  const layout = (
    <div className="flex h-full min-w-0 flex-col max-md:h-auto">
      {/* LLM Budget Banner — spans full width, below toolbar, above content */}
      {!llmGate.isAnonymous && (
        <LLMBudgetBanner
          budgetExhausted={llmGate.budgetExhausted}
          monthlySpentUsd={llmGate.monthlySpentUsd}
          monthlyBudgetUsd={llmGate.monthlyBudgetUsd}
        />
      )}

      {/* Developer Sub-Header: View Mode Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-4 py-2 dark:border-slate-700 dark:bg-slate-800">
        <div ref={toolbarRef} className="flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-slate-900">
          <button
            aria-label="Tree"
            aria-pressed={viewMode === "tree"}
            onClick={() => handleViewModeChange("tree")}
            className={cn(
              "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
              viewMode === "tree"
                ? "bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white"
                : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white",
            )}
          >
            <TreePine className="h-4 w-4" />
            <span className="hidden sm:inline">Tree</span>
          </button>
          <button
            aria-label="Source"
            aria-pressed={viewMode === "source"}
            onClick={() => handleViewModeChange("source")}
            onMouseEnter={handleSourceTabHover}
            className={cn(
              "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
              viewMode === "source"
                ? "bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white"
                : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white",
            )}
          >
            <Code className="h-4 w-4" />
            <span className="hidden sm:inline">Source</span>
            {isPreloading && (
              <span className="h-2 w-2 animate-pulse rounded-full bg-primary-400" />
            )}
          </button>
          <button
            aria-label="Graph"
            aria-pressed={viewMode === "graph"}
            onClick={() => handleViewModeChange("graph")}
            className={cn(
              "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
              viewMode === "graph"
                ? "bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white"
                : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white",
            )}
          >
            <Share2 className="h-4 w-4" />
            <span className="hidden sm:inline">Graph</span>
          </button>
        </div>
        {/* LLM Role Badge + Pending Suggestion Badge — shown in toolbar */}
        {pendingCount > 0 && (
          <PendingSuggestionBadge count={pendingCount} onClick={scrollToFirstPending} />
        )}
        <LLMRoleBadge
          roleLimitLabel={llmGate.roleLimitLabel}
          userRole={userRole ?? undefined}
        />
      </div>

      {bulkExpansion.dialog && <BulkExpansionDialog {...bulkExpansion.dialog} />}
      <BulkExpansionReview {...bulkExpansion.review} isSuggestionMode={isSuggestionMode} onAddSuggestedChild={onAddSuggestedChild}
        classAcceptanceLockedReason={classAcceptanceLockedReason} />

      {/* Content Area */}
      <div ref={contentRef} className="relative flex min-w-0 flex-1 overflow-hidden max-md:flex-col max-md:overflow-visible">
        {viewMode === "graph" ? (
          // In review the graph and the class it selects share the area, as in the Standard layout.
          <div className={cn("flex min-w-0 flex-1 bg-white dark:bg-slate-800", reviewView && "max-md:pb-14 md:max-lg:flex-col")}>
            <div
              ref={graphPaneRef}
              data-testid="graph-pane"
              className={cn("min-w-0 flex-1 max-md:flex-none", reviewView
                // A phone gives the canvas everything above the docked sheet's one-line peek.
                ? "max-md:h-[var(--review-graph-h,60dvh)] max-md:w-full md:max-lg:h-3/5 md:max-lg:flex-none"
                : "max-md:h-[70dvh] max-md:w-full")}
            >
              <OntologyGraph
                focusIri={selectedIri}
                projectId={projectId}
                accessToken={accessToken}
                branch={activeBranch}
                labelHints={treeLabelHints}
                // Clicking a node refocuses the graph; the view switch leaves it.
                onNavigateToClass={navigateToNode}
              />
            </div>
            {reviewView && (
              <ReviewGraphDetail
                docked
                iri={selectedIri}
                label={selectedIri ? (selectedNodeFallback?.iri === selectedIri ? selectedNodeFallback.label : treeLabelHints.get(selectedIri)) ?? getLocalName(selectedIri) : undefined}
              >
                {classDetail}
              </ReviewGraphDetail>
            )}
          </div>
        ) : viewMode === "tree" ? (
          <>
            {/* Left Panel - Entity Tree/List with tabs */}
            <div className="flex shrink-0 flex-col bg-white max-md:w-full! dark:bg-slate-800" style={{ width: treePanelWidth }}>
              {/* Entity Type Tabs */}
              <EntityTabBar activeTab={activeTab} onTabChange={(tab) => guardReviewNavigation(() => setActiveTab(tab))} />

              {/* Toolbar: add + expand/collapse + search */}
              <EntityTreeToolbar
                canAdd={canAddEntity && activeTab === "classes"}
                onAdd={() => onAddEntity()}
                addLocked={mintingLocked}
                addLockedReason={mintingLockedReason}
                showSearch={showSearch}
                searchQuery={searchQuery}
                onToggleSearch={toggleSearch}
                onSearchChange={setSearchQuery}
                onCloseSearch={closeSearch}
                searchInputRef={searchInputRef}
                onExpandOneLevel={activeTab === "classes" ? expandOneLevel : undefined}
                onExpandAllFully={activeTab === "classes" ? expandAllFully : undefined}
                onCollapseAll={activeTab === "classes" ? collapseAll : undefined}
                onCollapseOneLevel={activeTab === "classes" ? collapseOneLevel : undefined}
                hasExpandableNodes={activeTab === "classes" ? hasExpandableNodes : false}
                hasExpandedNodes={activeTab === "classes" ? hasExpandedNodes : false}
                isExpandingAll={activeTab === "classes" ? isExpandingAll : false}
              />

              <RecentChangesTree
                enabled={isEditor}
                projectId={projectId}
                branch={activeBranch}
                accessToken={accessToken}
                visible={activeTab === "classes"}
              >
                {/* Trust ladder (R8, AE2): the minting affordance above is disabled;
                    this is where a contributor learns how to un-disable it. */}
                {trustGate && mintingLocked && canAddEntity && activeTab === "classes" && (
                  <div className="border-b border-slate-200 px-3 py-1.5 dark:border-slate-700">
                    <TrustExplainer gate={trustGate} />
                  </div>
                )}

                {/* Tab Content */}
                <div className="min-h-0 flex-1 overflow-y-auto max-md:max-h-64">
                  {activeTab === "classes" && (
                    <>
                      {(!isEditor && !activeBranch) || (isTreeLoading && nodes.length === 0) ? (
                        <div className="flex h-32 items-center justify-center">
                          <div className="h-6 w-6 animate-spin rounded-full border-2 border-primary-200 border-t-primary-600" />
                        </div>
                      ) : treeError ? (
                        <div className="p-4">
                          <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-center dark:border-red-900/50 dark:bg-red-900/20">
                            <p className="text-sm text-red-700 dark:text-red-400">{treeError}</p>
                          </div>
                        </div>
                      ) : nodes.length === 0 ? (
                        <div className="p-4 text-center">
                          <p className="text-sm text-slate-500 dark:text-slate-400">
                            No classes found in this ontology
                          </p>
                        </div>
                      ) : (
                        <DraggableTreeWrapper
                          isDragActive={dragState.isDragActive}
                          draggedLabel={dragState.draggedLabel}
                          dragMode={dragState.dragMode}
                          onDragStart={handleDragStart}
                          onDragOver={handleDragOver}
                          onDragEnd={handleDragEnd}
                          onDragCancel={handleDragCancel}
                        >
                          <BulkExpansionMenuContext.Provider value={bulkExpansion.menu}>
                            <ClassTree
                              nodes={nodes}
                              selectedIri={selectedIri}
                              onSelect={(iri) => guardReviewNavigation(() => selectNode(iri))}
                              onSuggest={suggestFromTree}
                              suggestLockedReason={llmSuggestionLockedReason || classAcceptanceLockedReason}
                              onExpand={expandNode}
                              onCollapse={collapseNode}
                              onAddChild={canAddEntity ? (parentIri: string) => onAddEntity(parentIri) : undefined}
                              addChildLocked={mintingLocked}
                              addChildLockedReason={mintingLockedReason}
                              onCopyIri={onCopyIri}
                              onDelete={canEdit ? onDeleteClass : undefined}
                              onViewInSource={handleNavigateToSource}
                              searchResults={showSearch ? searchResults : undefined}
                              isSearching={isSearching}
                              onSearchSelect={handleSearchSelect}
                              searchQuery={searchQuery}
                              draftIris={draftIris}
                              suggestedIris={acceptedSuggestionIris}
                              filteredTree={filteredNodes}
                              isFilteredTreeBuilding={isFilteredTreeBuilding}
                              filteredTreeTruncated={filteredTreeTruncated}
                              dragState={!showSearch && (canEdit || isSuggestionMode) ? dragState : undefined}
                              onDragEnterNode={handleDragEnterNode}
                              onDragLeaveNode={handleDragLeaveNode}
                            />
                          </BulkExpansionMenuContext.Provider>
                        </DraggableTreeWrapper>
                      )}
                    </>
                  )}

                  {activeTab === "properties" && (
                    <PropertyTree
                      projectId={projectId}
                      accessToken={accessToken}
                      branch={activeBranch}
                      selectedIri={selectedPropertyIri}
                      onSelect={(iri) => guardReviewNavigation(() => setSelectedPropertyIri(iri))}
                      onNodesLoaded={setPropertyNodes}
                    />
                  )}

                  {activeTab === "individuals" && (
                    <IndividualList
                      projectId={projectId}
                      accessToken={accessToken}
                      branch={activeBranch}
                      selectedIri={selectedIndividualIri}
                      onSelect={(iri) => guardReviewNavigation(() => setSelectedIndividualIri(iri))}
                    />
                  )}
                </div>
              </RecentChangesTree>
            </div>

            {/* Draggable Divider */}
            <ResizablePanelDivider
              className="max-md:hidden"
              width={treePanelWidth}
              onWidthChange={setTreePanelWidth}
              minWidth={200}
              maxWidth={600}
            />

            {/* Center Panel - Entity Details */}
            <Tabs.Root value={detailTab} onValueChange={(tab) => guardReviewNavigation(() => setDetailTab(tab))} className="flex min-w-0 flex-1 flex-col bg-white dark:bg-slate-800">
              <Tabs.List aria-label="Entity detail view" className="flex shrink-0 border-b border-slate-200 dark:border-slate-700">
                {[{ value: "detail", label: "Detail" }, { value: "source", label: "Entity source" }].map(tab => (
                  <Tabs.Trigger key={tab.value} value={tab.value} className="border-b-2 border-transparent px-4 py-2 text-sm font-medium text-slate-500 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary-600 data-[state=active]:border-primary-600 data-[state=active]:text-primary-600 dark:text-slate-400 dark:data-[state=active]:border-primary-400 dark:data-[state=active]:text-primary-400">{tab.label}</Tabs.Trigger>
                ))}
              </Tabs.List>
              <Tabs.Content value="detail" forceMount hidden={detailTab !== "detail"} inert={detailTab !== "detail"} className="min-h-0 flex-1 overflow-auto">
              {activeTab === "classes" ? (
                classDetail
              ) : activeTab === "properties" ? (
                <PropertyDetailPanel
                  key={selectedPropertyIri ?? "no-property"}
                  projectId={projectId}
                  propertyIri={selectedPropertyIri}
                  sourceContent={sourceContent || ""}
                  canEdit={canEdit || isSuggestionMode}
                  onUpdateProperty={onUpdateProperty}
                  branch={activeBranch}
                  refreshKey={detailRefreshKey}
                  onNavigateToEntity={(iri) => navigateToNode(iri)}
                  onCopyIri={onCopyIri}
                  accessToken={accessToken}
                  labelHints={treeLabelHintsRecord}
                  canUseLLM={llmGate.canUseLLM}
                  byoKey={byoEntry?.key}
                  onAddSuggestedProperty={onAddSuggestedProperty}
                  headerActions={selectedPropertyIri ? (
                    <BranchNavigator
                      nodes={nodes}
                      simpleNodes={propertyNodes}
                      selectedIri={selectedPropertyIri}
                      onNavigate={(iri) => setSelectedPropertyIri(iri)}
                      autoSuggestOnNavigate={true}
                      scheduleAutoSuggest={handleAutoSuggest}
                    />
                  ) : undefined}
                />
              ) : (
                <IndividualDetailPanel
                  key={selectedIndividualIri ?? "no-individual"}
                  projectId={projectId}
                  individualIri={selectedIndividualIri}
                  sourceContent={sourceContent || ""}
                  canEdit={canEdit}
                  onUpdateIndividual={onUpdateIndividual}
                  branch={activeBranch}
                  refreshKey={detailRefreshKey}
                  onNavigateToEntity={(iri) => navigateToNode(iri)}
                  onCopyIri={onCopyIri}
                  accessToken={accessToken}
                  labelHints={treeLabelHintsRecord}
                />
              )}
              </Tabs.Content>
              <Tabs.Content value="source" className="min-h-0 flex-1">
                <EntitySourcePreview
                  key={sourceScopeKey}
                  iri={activeTab === "classes" ? selectedIri : activeTab === "properties" ? selectedPropertyIri : selectedIndividualIri}
                  sourceContent={sourceMatchesScope ? (sourceDraft?.content ?? sourceContent) : ""}
                  filePath={sourceFilePath}
                  isReady={isSourceReady}
                  isLoading={isLoadingSource || isPreloading}
                  error={sourceError}
                  onRetry={() => loadSourceContent(false)}
                  onOpenFullSource={handleNavigateToSource}
                />
              </Tabs.Content>
            </Tabs.Root>

          </>
        ) : (
          /* Source View */
          <div className="min-w-0 flex-1 bg-white max-md:h-[70dvh] max-md:flex-none dark:bg-slate-800">
            {isLoadingSource || isPreloading ? (
              <div className="flex h-full items-center justify-center">
                <div className="text-center">
                  <div className="mx-auto h-8 w-8 animate-spin rounded-full border-4 border-primary-200 border-t-primary-600" />
                  <p className="mt-4 text-sm text-slate-500 dark:text-slate-400">Loading source...</p>
                </div>
              </div>
            ) : sourceError ? (
              <div className="flex h-full items-center justify-center">
                <div className="text-center">
                  <FileCode className="mx-auto h-12 w-12 text-red-400" />
                  <h3 className="mt-4 text-lg font-medium text-red-700 dark:text-red-400">
                    Failed to load source
                  </h3>
                  <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">{sourceError}</p>
                  <Button variant="outline" size="sm" onClick={() => loadSourceContent(false)} className="mt-4">
                    Try Again
                  </Button>
                </div>
              </div>
            ) : (
              <OntologySourceEditor
                key={sourceScopeKey}
                ref={sourceEditorRef}
                projectId={projectId}
                initialValue={sourceContent}
                sourceRevision={sourceRevision}
                draft={sourceDraft}
                onDraftChange={onSourceDraftChange}
                accessToken={accessToken}
                readOnly={!canEdit}
                onSave={onSaveSource}
                onNavigateToClass={async (iri) => {
                  handleViewModeChange("tree");
                  try {
                    await navigateToNode(iri);
                  } catch {
                    console.log(`Could not navigate to ${iri} - may not be a class`);
                  }
                }}
                height="100%"
                prebuiltIriIndex={sourceDraft ? undefined : sourceIriIndex}
                pendingScrollIri={pendingScrollIri}
                onScrollComplete={() => setPendingScrollIri(null)}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );

  return isEditor ? <ChangedEntitiesProvider>{layout}</ChangedEntitiesProvider> : layout;
}
