"use client";

import { useReviewNavigationGuard } from "@/components/review/ReviewModeProvider";
import type { AcceptedSuggestionProvenance } from "@/lib/ontology/suggestionProvenance";

import { useState, useMemo, useCallback, useEffect, useRef } from "react";
import dynamic from "next/dynamic";
import { usePathname, useSearchParams } from "next/navigation";
import { LLMBudgetBanner } from "@/components/editor/LLMBudgetBanner";
import { LLMRoleBadge } from "@/components/editor/LLMRoleBadge";
import { useLLMGate } from "@/lib/hooks/useLLMGate";
import type { ProjectRole } from "@/lib/api/projects";
import { BulkExpansionMenuContext, suggestionLockReason, type OnClassSuggest } from "@/components/editor/TreeNodeContextMenu";
import { BulkExpansionDialog, useBulkExpansionControls } from "@/components/editor/suggestions/BulkExpansionDialog";
import { BulkExpansionReview } from "@/components/editor/suggestions/BulkExpansionReview";
import { ClassTree } from "@/components/editor/ClassTree";
import { ClassDetailPanel, type TreeNodeFallback, type ClassSuggestionIntent } from "@/components/editor/ClassDetailPanel";
import { EntityTabBar, type EntityTab } from "@/components/editor/standard/EntityTabBar";
import { graphOffClassesMessage } from "@/lib/compare/format";
import { PropertyTree } from "@/components/editor/standard/PropertyTree";
import { IndividualList } from "@/components/editor/standard/IndividualList";
import { PropertyDetailPanel } from "@/components/editor/PropertyDetailPanel";
import { IndividualDetailPanel } from "@/components/editor/IndividualDetailPanel";
import { ResizablePanelDivider } from "@/components/editor/ResizablePanelDivider";
import { EntityTreeToolbar } from "@/components/editor/shared/EntityTreeToolbar";
import { ChangedEntitiesProvider } from "@/components/editor/shared/ChangedEntitiesContext";
import { RecentChangesTree } from "@/components/editor/shared/RecentChangesToggle";
import { useReviewMode } from "@/components/review/ReviewModeProvider";
import { ReviewGraphDetail, usePhoneGraphHeight } from "@/components/review/ReviewGraphDetail";
import { useReviewDetailRef } from "@/lib/hooks/useReviewTree";
import { TrustExplainer, mintingLockReason, type TrustGate } from "@/components/editor/TrustExplainer";
import { useInvalidateChangedEntitiesAfterSave } from "@/lib/hooks/useChangedEntities";
import { useTreeSearch } from "@/lib/hooks/useTreeSearch";
import { useFilteredTree } from "@/lib/hooks/useFilteredTree";
import { Share2, ArrowLeft } from "lucide-react";
import { DraggableTreeWrapper } from "@/components/editor/shared/DraggableTreeWrapper";
import { useTreeDragDrop, type DragMode } from "@/lib/hooks/useTreeDragDrop";
import { useToast } from "@/lib/context/ToastContext";
import { useSelectionStore } from "@/lib/stores/selectionStore";
import { PendingSuggestionBadge } from "@/components/editor/PendingSuggestionBadge";
import { useAutoSuggestNavigation } from "@/lib/hooks/useAutoSuggestNavigation";
import { BranchNavigator } from "@/components/editor/BranchNavigator";
import { useSuggestionStore } from "@/lib/stores/suggestionStore";
import { useByoKeyStore } from "@/lib/stores/byoKeyStore";
import { cn } from "@/lib/utils";
import {
  MOBILE_BACK_LABEL,
  isSinglePaneViewport,
  isMobileDetailEntry,
  markMobileDetailEntry,
  type MobilePane,
  mobilePaneVisibility,
  mobileSelectionKey,
  pushMobileDetailEntry,
  resolveMobilePane,
} from "@/lib/editor/mobilePane";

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
import type { ClassUpdatePayload } from "@/lib/api/client";
import type { TurtlePropertyUpdateData } from "@/lib/ontology/turtlePropertyUpdater";
import type { TurtleIndividualUpdateData } from "@/lib/ontology/turtleIndividualUpdater";
import type { ClassTreeNode } from "@/lib/ontology/types";
import { useDraftStore } from "@/lib/stores/draftStore";
import { getLocalName } from "@/lib/utils";
import { extractTreeLabelMap } from "@/lib/graph/buildGraphData";
import { useAnnounce } from "@/components/ui/ScreenReaderAnnouncer";

export interface StandardEditorLayoutProps {
  /** Review mode owns Tree versus Graph; when set, the review bar and URL control the graph pane. */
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

  // Actions
  onAddEntity: (parentIri?: string) => void;
  onDeleteClass?: (iri: string, label: string) => void;
  onCopyIri?: (iri: string) => void;

  // Detail panel
  selectedNodeFallback: TreeNodeFallback | null;

  // Class editing
  onUpdateClass?: (classIri: string, data: ClassUpdatePayload) => Promise<void>;
  /** Bumped to trigger detail panel re-fetch after an update */
  detailRefreshKey?: number;

  // Property & Individual editing
  sourceContent?: string;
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

export function StandardEditorLayout(props: StandardEditorLayoutProps) {
  const {
    projectId,
    accessToken,
    activeBranch,
    canEdit,
    canSuggest: _canSuggest = false,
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
    onAddEntity,
    onDeleteClass,
    onCopyIri,
    selectedNodeFallback,
    onUpdateClass,
    detailRefreshKey,
    sourceContent,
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

    // Optimistic tree update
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
      // Capture handleUndo before clearing so the toast closure has a valid reference
      const undoFn = handleUndo;
      toast.addToast({
        type: "success",
        title: `Moved "${label}"`,
        duration: 5000,
        action: {
          label: "Undo",
          onClick: undoFn,
        },
      });
      clearUndo();
    }
  }, [undoAction, toast, handleUndo, clearUndo]);

  // Panel width state (default 320px = w-80)
  const [treePanelWidth, setTreePanelWidth] = useState(320);

  // Graph view state
  const { reviewView, onReviewViewChange } = props;
  // A removed class, or the old place of a moved one, reads from the base ref (KTD13).
  const classDetailBranch = useReviewDetailRef(useReviewMode(), selectedIri, activeBranch);
  const guardReviewNavigation = useReviewNavigationGuard();
  const [ownShowGraph, setOwnShowGraph] = useState(false);
  const showGraph = reviewView ? reviewView === "graph" : ownShowGraph;
  const graphPaneRef = useRef<HTMLDivElement>(null);
  usePhoneGraphHeight(graphPaneRef, !!reviewView && showGraph);
  const setShowGraph = useCallback((show: boolean) => {
    if (!reviewView) setOwnShowGraph(show);
    else if (show !== (reviewView === "graph")) guardReviewNavigation(() => onReviewViewChange?.(show ? "graph" : "tree"));
  }, [reviewView, onReviewViewChange, guardReviewNavigation]);

  // Entity tab state
  const [activeTab, setActiveTab] = useState<EntityTab>("classes");

  // Track selected entity per tab (properties/individuals have their own selection)
  const [selectedPropertyIri, setSelectedPropertyIri] = useState<string | null>(null);
  const [selectedIndividualIri, setSelectedIndividualIri] = useState<string | null>(null);

  // Expose entity navigation to parent via ref
  const { entityNavigationRef, navigateToNode: navToNode } = props;
  useEffect(() => {
    if (!entityNavigationRef) return;

    const handler = (iri: string, type?: string) => {
      // Always exit graph view first — otherwise the user clicks a lint issue
      // and stays staring at the graph instead of the entity they navigated to.
      // Review keeps the view the reviewer chose while Previous and Next move.
      if (!reviewView) setShowGraph(false);
      else setMobileDismissedKey(null);
      if (type === "property") {
        setActiveTab("properties");
        setSelectedPropertyIri(iri);
      } else if (type === "individual") {
        setActiveTab("individuals");
        setSelectedIndividualIri(iri);
      } else {
        // For "other" (untyped) entities, navigate to class tree which
        // triggers ClassDetailPanel's 404 handler with a helpful message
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
  }, [entityNavigationRef, navToNode, reviewView, setShowGraph]);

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

  // Narrow screens show one pane at a time (see lib/editor/mobilePane.ts).
  // `mobileDismissedKey` records the selection the visitor backed out of, so
  // the tree shows without clearing the selection or its URL param.
  const [mobileDismissedKey, setMobileDismissedKey] = useState<string | null>(null);
  const activeSelectionIri =
    activeTab === "classes" ? selectedIri
      : activeTab === "properties" ? selectedPropertyIri
        : selectedIndividualIri;
  const mobileKey = mobileSelectionKey(activeTab, activeSelectionIri);
  const graphOffClasses = !!reviewView && activeTab !== "classes";
  const activeSelectionLabel = !activeSelectionIri ? undefined
    : activeTab !== "classes" ? treeLabelHints.get(activeSelectionIri) ?? getLocalName(activeSelectionIri)
    : (selectedNodeFallback?.iri === activeSelectionIri ? selectedNodeFallback.label : treeLabelHints.get(activeSelectionIri)) ?? getLocalName(activeSelectionIri);
  const mobilePane = resolveMobilePane({
    selectedIri: activeSelectionIri,
    showGraph,
    dismissedKey: mobileDismissedKey,
    selectionKey: mobileKey,
  });
  const paneVisibility = mobilePaneVisibility(mobilePane);
  const treePaneRef = useRef<HTMLDivElement>(null);
  const mobileBackRef = useRef<HTMLButtonElement>(null);
  const bulkExpansion = useBulkExpansionControls({
    nodes, projectId, branch: activeBranch ?? "main", accessToken, byoKey: byoEntry?.key, canUseLLM: llmGate.canUseLLM,
    classAcceptanceLockedReason,
    returnReviewFocus: () => {
      const pane = treePaneRef.current;
      const tree = pane?.querySelector<HTMLElement>('[role="tree"][tabindex="0"]');
      const target = isSinglePaneViewport() && mobilePane === "detail" ? mobileBackRef.current : tree ?? pane;
      target?.focus({ preventScroll: true });
    },
  });

  useEffect(() => {
    setSuggestionIntent((intent) => intent && (
      intent.iri !== selectedIri || intent.projectId !== projectId || intent.branch !== activeBranch ||
      activeTab !== "classes" || showGraph || (mobilePane === "tree" && isSinglePaneViewport())
    ) ? null : intent);
  }, [selectedIri, projectId, activeBranch, activeTab, showGraph, mobilePane]);
  const revealMobileTree = useCallback(() => {
    setShowGraph(false);
    setMobileDismissedKey(mobileKey);
    // The Back button disappears with the detail pane, so move focus (and the
    // scroll position) to the entity the visitor came from. The tree uses
    // aria-activedescendant, so the focus target is the tree container; the
    // pane itself is the fallback (e.g. while the tree is still loading).
    requestAnimationFrame(() => {
      const pane = treePaneRef.current;
      if (!pane) return;
      pane
        .querySelector<HTMLElement>('[role="treeitem"][aria-selected="true"]')
        ?.scrollIntoView({ block: "center" });
      const tree = pane.querySelector<HTMLElement>('[role="tree"][tabindex], [role="tree"]');
      (tree && tree.tabIndex >= 0 ? tree : pane).focus({ preventScroll: true });
    });
  }, [mobileKey, setShowGraph]);
  // On a phone the details sit on their own history entry (see
  // pushMobileDetailEntry), so the device's Back returns to the tree. The
  // on-screen Back control goes through history too, keeping the two in step.
  // True while the current history entry is the detail entry this layout
  // pushed. Next's router.replace rebuilds history.state without the marker,
  // so the marker alone cannot say whether the entry is ours.
  const ownsDetailEntryRef = useRef(false);
  // The popstate our own history.back() causes, which must not be re-handled.
  const ignoreNextPopRef = useRef(false);
  const prevMobilePaneRef = useRef<MobilePane>(mobilePane);
  const showMobileTree = useCallback(() => {
    if (isSinglePaneViewport() && ownsDetailEntryRef.current) {
      window.history.back();
      return;
    }
    revealMobileTree();
  }, [revealMobileTree]);
  useEffect(() => {
    const previous = prevMobilePaneRef.current;
    prevMobilePaneRef.current = mobilePane;
    if (!isSinglePaneViewport()) return;
    if (mobilePane === "detail") {
      pushMobileDetailEntry();
      ownsDetailEntryRef.current = true;
      return;
    }
    // The tree showed without a Back (tab switch, selection cleared, graph
    // closed): drop our detail entry so the next device Back is not swallowed.
    if (previous === "detail" && ownsDetailEntryRef.current) {
      ownsDetailEntryRef.current = false;
      ignoreNextPopRef.current = true;
      window.history.back();
    }
  }, [mobilePane]);
  // Restore the marker after a router commit (router.replace, demo banners'
  // replaceState) stripped it from the entry we own.
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const urlKey = `${pathname ?? ""}?${searchParams?.toString() ?? ""}`;
  useEffect(() => {
    if (mobilePane !== "detail" || !ownsDetailEntryRef.current || !isSinglePaneViewport()) return;
    // On Back/Forward the router re-renders with the traversed URL from its
    // own popstate listener, before ours has settled ownership. Deferring a
    // task lets every popstate listener run first, so the entry we just
    // returned to is never marked.
    const id = window.setTimeout(() => {
      if (ownsDetailEntryRef.current) markMobileDetailEntry();
    }, 0);
    return () => window.clearTimeout(id);
  }, [urlKey, mobilePane]);
  const revealMobileTreeRef = useRef(revealMobileTree);
  useEffect(() => {
    revealMobileTreeRef.current = revealMobileTree;
  }, [revealMobileTree]);
  useEffect(() => {
    const onPopState = (event: PopStateEvent) => {
      if (ignoreNextPopRef.current) {
        ignoreNextPopRef.current = false;
        return;
      }
      if (!isSinglePaneViewport()) return;
      if (isMobileDetailEntry(event.state)) {
        ownsDetailEntryRef.current = true;
        setMobileDismissedKey(null);
      } else {
        ownsDetailEntryRef.current = false;
        revealMobileTreeRef.current();
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);
  // Re-picking the same entity after backing out must reopen its details;
  // the detail pane then starts at its top instead of the tree's scroll offset.
  const openMobileDetail = useCallback(() => {
    setMobileDismissedKey(null);
    if (!isSinglePaneViewport()) return;
    window.scrollTo({ top: 0 });
    // The tree the visitor tapped in is now hidden; land focus on the
    // detail pane's Back control so keyboard/screen-reader users follow.
    requestAnimationFrame(() => mobileBackRef.current?.focus({ preventScroll: true }));
  }, []);
  const selectClassFromTree = useCallback((iri: string) => guardReviewNavigation(() => {
    openMobileDetail();
    selectNode(iri);
  }), [guardReviewNavigation, openMobileDetail, selectNode]);
  const suggestFromTree = useCallback<OnClassSuggest>((iri, kind) => {
    setSuggestionIntent({ iri, kind, projectId, branch: activeBranch });
    setShowGraph(false);
    selectClassFromTree(iri);
  }, [activeBranch, projectId, selectClassFromTree, setShowGraph]);
  const selectPropertyFromTree = useCallback((iri: string) => guardReviewNavigation(() => {
    openMobileDetail();
    setSelectedPropertyIri(iri);
  }), [guardReviewNavigation, openMobileDetail]);
  const selectIndividualFromTree = useCallback((iri: string) => guardReviewNavigation(() => {
    openMobileDetail();
    setSelectedIndividualIri(iri);
  }), [guardReviewNavigation, openMobileDetail]);

  // A tab switch on a phone lands on that tab's list even when the tab kept a
  // selection from earlier: the visitor switched tabs to browse, and picking
  // an entity there opens its details. Programmatic navigation (lint issues,
  // entity links) goes through `setActiveTab` directly and still opens them.
  const handleTabChange = useCallback((tab: EntityTab) => guardReviewNavigation(() => {
    const tabSelection =
      tab === "classes" ? selectedIri
        : tab === "properties" ? selectedPropertyIri
          : selectedIndividualIri;
    setActiveTab(tab);
    setMobileDismissedKey(mobileSelectionKey(tab, tabSelection));
    if (isSinglePaneViewport()) setShowGraph(false);
  }), [guardReviewNavigation, selectedIri, selectedPropertyIri, selectedIndividualIri, setShowGraph]);

  const handleSearchSelect = (iri: string) => {
    guardReviewNavigation(() => {
      openMobileDetail();
      baseSearchSelect(iri);
      closeSearch();
    });
  };

  const layout = (
    <div className="flex h-full min-w-0 flex-1 flex-col">
      {/* LLM Budget Banner — spans full width, above main content */}
      {!llmGate.isAnonymous && (
        <LLMBudgetBanner
          budgetExhausted={llmGate.budgetExhausted}
          monthlySpentUsd={llmGate.monthlySpentUsd}
          monthlyBudgetUsd={llmGate.monthlyBudgetUsd}
        />
      )}

      {/* LLM Role Badge + Pending Suggestion Badge — shown in a slim toolbar row when user has LLM access */}
      {(llmGate.roleLimitLabel || pendingCount > 0) && (
        <div className="flex items-center justify-end gap-2 border-b border-slate-200 bg-white px-4 py-1.5 dark:border-slate-700 dark:bg-slate-800">
          {pendingCount > 0 && (
            <PendingSuggestionBadge count={pendingCount} onClick={scrollToFirstPending} />
          )}
          <LLMRoleBadge
            roleLimitLabel={llmGate.roleLimitLabel}
            userRole={userRole ?? undefined}
          />
        </div>
      )}

      {bulkExpansion.dialog && <BulkExpansionDialog {...bulkExpansion.dialog} />}
      <BulkExpansionReview {...bulkExpansion.review} isSuggestionMode={isSuggestionMode} onAddSuggestedChild={onAddSuggestedChild}
        classAcceptanceLockedReason={classAcceptanceLockedReason} />

      <div className="flex min-h-0 flex-1">
      {/* Left Panel - Entity Tree/List with tabs */}
      <div
        ref={treePaneRef}
        tabIndex={-1}
        data-testid="standard-tree-pane"
        data-mobile-pane={mobilePane}
        className={cn(
          "flex w-full shrink-0 flex-col bg-white outline-hidden md:w-(--tree-panel-width) dark:bg-slate-800",
          paneVisibility.tree,
        )}
        style={{ "--tree-panel-width": `${treePanelWidth}px` } as React.CSSProperties}
      >
        {/* Entity Type Tabs */}
        <EntityTabBar activeTab={activeTab} onTabChange={handleTabChange} />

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
          <div className="min-h-0 flex-1 overflow-y-auto">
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
                        onSelect={selectClassFromTree}
                        onSuggest={suggestFromTree}
                        suggestLockedReason={llmSuggestionLockedReason || classAcceptanceLockedReason}
                        onExpand={expandNode}
                        onCollapse={collapseNode}
                        onAddChild={canAddEntity ? (parentIri: string) => onAddEntity(parentIri) : undefined}
                        addChildLocked={mintingLocked}
                        addChildLockedReason={mintingLockedReason}
                        onCopyIri={onCopyIri}
                        onDelete={canEdit ? onDeleteClass : undefined}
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
                onSelect={selectPropertyFromTree}
                onNodesLoaded={setPropertyNodes}
              />
            )}

            {activeTab === "individuals" && (
              <IndividualList
                projectId={projectId}
                accessToken={accessToken}
                branch={activeBranch}
                selectedIri={selectedIndividualIri}
                onSelect={selectIndividualFromTree}
              />
            )}
          </div>
        </RecentChangesTree>
      </div>

      {/* Draggable Divider */}
      <ResizablePanelDivider
        width={treePanelWidth}
        onWidthChange={setTreePanelWidth}
        minWidth={200}
        maxWidth={600}
        className="max-md:hidden"
      />

      {/* Right Panel - Entity Details or Graph */}
      <div
        data-testid="standard-detail-pane"
        className={cn(
          "min-w-0 flex-1 bg-white max-md:flex max-md:flex-col dark:bg-slate-800",
          paneVisibility.detail,
        )}
      >
        {/* Narrow screens only: return to the tree without losing the selection. */}
        <div className="sticky top-16 z-30 border-b border-slate-200 bg-white/95 px-2 py-1 backdrop-blur-sm md:hidden dark:border-slate-700 dark:bg-slate-800/95">
          <button
            ref={mobileBackRef}
            type="button"
            data-testid="mobile-back-to-tree"
            onClick={() => guardReviewNavigation(showMobileTree)}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 text-sm font-medium text-primary-700 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-500 dark:text-primary-400 dark:hover:bg-slate-700"
          >
            <ArrowLeft aria-hidden="true" className="h-4 w-4" />
            {MOBILE_BACK_LABEL[activeTab] ?? "Back"}
          </button>
        </div>
        {/* In review the graph and the class it selects share the pane, so a clicked class shows its changes. */}
        <div className={cn("max-md:min-h-0 max-md:flex-1 md:h-full", showGraph && reviewView && "max-md:pb-14 md:flex md:flex-col lg:flex-row")}>
        {showGraph && (
          // Phones drop the fixed-height chain, but React Flow needs a definite
          // height: fill the viewport below the sticky header (4rem) and the
          // sticky Back bar (~3.25rem). In review a phone gives the canvas what
          // the screen has left above the docked sheet's one-line peek.
          <div ref={graphPaneRef} data-testid="graph-pane" className={cn("flex h-full flex-col max-md:min-h-80", reviewView ? "min-w-0 max-md:h-[var(--review-graph-h,60dvh)] md:max-lg:h-3/5 lg:flex-1" : "max-md:h-[calc(100dvh-7.25rem)]")}>
            {/* In review the bar's Tree, Graph, and List switch owns the view. */}
            {!reviewView && (
            <div className="flex items-center gap-2 border-b border-slate-200 px-3 py-1.5 dark:border-slate-700">
              <button
                onClick={() => setShowGraph(false)}
                className="flex items-center gap-1 rounded-sm px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-700"
                aria-label="Back to details"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to Details
              </button>
            </div>
            )}
            <div className="min-h-0 flex-1">
              <OntologyGraph
                // The graph draws the class hierarchy. A property or an individual under review
                // gets a plain statement of that, not another class's graph beside its changes.
                focusIri={graphOffClasses ? null : selectedIri}
                emptyState={graphOffClasses ? graphOffClassesMessage(activeTab === "properties" ? "property" : "individual", activeSelectionIri ? activeSelectionLabel : undefined) : undefined}
                projectId={projectId}
                accessToken={accessToken}
                branch={activeBranch}
                labelHints={treeLabelHints}
                // Clicking a node refocuses the graph; "Back to Details" leaves it.
                onNavigateToClass={navigateToNode}
              />
            </div>
          </div>
        )}
        {(!showGraph || reviewView) && (
        <ReviewGraphDetail
          docked={showGraph}
          iri={activeTab === "classes" ? selectedIri : graphOffClasses ? activeSelectionIri : null}
          label={activeSelectionLabel}
        >
        {activeTab === "classes" ? (
          <ClassDetailPanel
            // Remount on selection change so internal edit-state and refs reset
            // cleanly — prevents the previous class's edit fields from bleeding
            // into the newly-selected class while the new fetch is in flight.
            key={selectedIri ?? "no-class"}
            projectId={projectId}
            classIri={selectedIri}
            accessToken={accessToken}
            branch={classDetailBranch}
            onNavigateToClass={(iri) => navigateToNode(iri)}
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
            restoreHiddenTreeFocus={() => {
              if (!isSinglePaneViewport()) return false;
              showMobileTree();
              return true;
            }}
            headerActions={selectedIri ? (
              <>
                <BranchNavigator
                  nodes={nodes}
                  selectedIri={selectedIri}
                  onNavigate={(iri) => selectNode(iri)}
                  autoSuggestOnNavigate={true}
                  scheduleAutoSuggest={handleAutoSuggest}
                />
                <button
                  onClick={() => setShowGraph(true)}
                  className="flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-400 dark:hover:bg-slate-700"
                  aria-label="Show relationship graph"
                >
                  <Share2 className="h-3.5 w-3.5" />
                  Graph
                </button>
              </>
            ) : undefined}
          />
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
        </ReviewGraphDetail>
        )}
        </div>
      </div>

      </div>{/* end flex min-h-0 flex-1 */}
    </div>
  );

  return isEditor ? <ChangedEntitiesProvider>{layout}</ChangedEntitiesProvider> : layout;
}
