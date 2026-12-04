"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useSession, signIn } from "next-auth/react";
import { useParams, useSearchParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Settings, LogIn, LayoutDashboard } from "lucide-react";
import { ShareButton } from "@/components/editor/ShareButton";
import { DemoProjectLink } from "@/components/projects/demo-project-entry";
import { Header } from "@/components/layout/header";
import { Button } from "@/components/ui/button";
import { NoOntologyFileEmptyState } from "@/components/projects/NoOntologyFileEmptyState";
import { ModeSwitcher } from "@/components/editor/ModeSwitcher";
import { ViewerEditorSwitcher } from "@/components/editor/ViewerEditorSwitcher";
import { SuggestEditButton } from "@/components/editor/SuggestEditButton";
import { readSelectionFromSearchParams } from "@/lib/utils/selectionUrl";
import { DeveloperEditorLayout } from "@/components/editor/developer/DeveloperEditorLayout";
import { StandardEditorLayout } from "@/components/editor/standard/StandardEditorLayout";
import { BranchProvider, useBranch } from "@/lib/context/BranchContext";
import { useProjectViewer } from "@/lib/hooks/useProjectViewer";
import { useEditorModeStore } from "@/lib/stores/editorModeStore";
import { useSelectionStore } from "@/lib/stores/selectionStore";
import { useToast } from "@/lib/context/ToastContext";
import { useProject, derivePermissions } from "@/lib/hooks/useProject";
import { isClientAuthDisabled, shouldShowAuthUI } from "@/lib/auth-mode";
import type { OntologySourceEditorRef } from "@/components/editor/OntologySourceEditor";

export default function ProjectViewerPage() {
  const { data: session, status } = useSession();
  const params = useParams();
  const projectId = params.id as string;
  const authMode = process.env.NEXT_PUBLIC_AUTH_MODE || "required";
  const showAuthUI = shouldShowAuthUI();

  // Project data from shared React Query cache
  const { project, isRetiredRedirecting, isLoading, error, errorKind } = useProject(projectId, session?.accessToken);
  const { canManage, hasOntology } = derivePermissions(project, session?.accessToken);
  // Project settings need a token for every read and action, so auth-disabled
  // mode never links there, even when the API reports an owner role.
  const settingsUnavailable = isClientAuthDisabled();

  if (isLoading || isRetiredRedirecting || (status === "loading" && authMode === "required")) {
    return (
      <>
        <Header />
        <main id="main-content" className="min-h-[calc(100vh-4rem)] bg-slate-50 dark:bg-slate-900">
          <div className="flex h-[calc(100vh-4rem)] items-center justify-center">
            <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary-200 border-t-primary-600" />
          </div>
        </main>
      </>
    );
  }

  if (error || !project) {
    return (
      <>
        <Header />
        <main id="main-content" className="min-h-[calc(100vh-4rem)] bg-slate-50 dark:bg-slate-900">
          <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6 lg:px-8">
            <Link
              href="/"
              className="mb-6 inline-flex items-center gap-2 text-sm text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
            >
              <ArrowLeft className="h-4 w-4" />
              Back to projects
            </Link>
            <div className="rounded-lg border border-red-200 bg-red-50 p-8 text-center dark:border-red-900/50 dark:bg-red-900/20">
              <h2 className="text-xl font-semibold text-red-700 dark:text-red-400">
                {errorKind === "private-403" && !showAuthUI
                  ? "This is a private project"
                  : error || "Project not found"}
              </h2>
              {errorKind === "private-403" && !showAuthUI && (
                <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
                  Sign-in is unavailable in this configuration, so private projects can&apos;t be opened here.
                </p>
              )}
              <div className="mt-4 flex items-center justify-center gap-3">
                {errorKind === "private-403" && showAuthUI && (
                  <Button onClick={() => signIn("zitadel")} className="gap-2">
                    <LogIn className="h-4 w-4" />
                    Sign In
                  </Button>
                )}
                <Link href="/">
                  <Button variant="outline">Back to Projects</Button>
                </Link>
              </div>
            </div>
          </div>
        </main>
      </>
    );
  }

  if (!hasOntology) {
    return (
      <>
        <Header />
        <main id="main-content" className="min-h-[calc(100vh-4rem)] bg-slate-100 dark:bg-slate-900">
          <div className="border-b border-slate-200 bg-white px-4 py-3 dark:border-slate-700 dark:bg-slate-800">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-4">
                <Link
                  href="/"
                  className="flex items-center gap-2 text-sm text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
                >
                  <ArrowLeft className="h-4 w-4" />
                  Back
                </Link>
                <div className="h-5 w-px bg-slate-200 dark:bg-slate-700" />
                <h1 className="font-semibold text-slate-900 dark:text-white">{project.name}</h1>
              </div>
              <div className="flex items-center gap-2">
                <DemoProjectLink sourceProjectId={projectId} />
                <ShareButton projectId={projectId} />
                <Link
                  href={`/projects/${projectId}/changes`}
                  className="inline-flex h-8 items-center rounded-md px-3 text-sm font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 dark:text-slate-400 dark:hover:bg-slate-700 dark:hover:text-white dark:focus-visible:ring-primary-400"
                >
                  Changes
                </Link>
                <Link
                  href={`/projects/${projectId}/compare`}
                  className="inline-flex h-8 items-center rounded-md px-3 text-sm font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 dark:text-slate-400 dark:hover:bg-slate-700 dark:hover:text-white dark:focus-visible:ring-primary-400"
                >
                  Compare
                </Link>
                <Link href={`/projects/${projectId}/dashboard`}>
                  <Button variant="ghost" size="sm" title="Project dashboard" className="text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white">
                    <LayoutDashboard className="h-4 w-4" />
                  </Button>
                </Link>
                {canManage && !settingsUnavailable && (
                  <Link href={`/projects/${projectId}/settings`}>
                    <Button variant="ghost" size="sm" title="Project settings" className="text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white">
                      <Settings className="h-4 w-4" />
                    </Button>
                  </Link>
                )}
              </div>
            </div>
          </div>
          <NoOntologyFileEmptyState projectId={projectId} settingsAvailable={!settingsUnavailable} canManage={canManage} />
        </main>
      </>
    );
  }

  return (
    <BranchProvider projectId={projectId} accessToken={session?.accessToken}>
      <ViewerContent
        projectId={projectId}
        accessToken={session?.accessToken}
        sessionStatus={status}
      />
    </BranchProvider>
  );
}

/**
 * Inner viewer component that lives inside BranchProvider
 * so it can access the default branch via useBranch().
 */
function ViewerContent({
  projectId,
  accessToken,
  sessionStatus,
}: {
  projectId: string;
  accessToken?: string;
  sessionStatus: "loading" | "authenticated" | "unauthenticated";
}) {
  const searchParams = useSearchParams();
  // Memoize the parsed URL selection so the URL-restore effect doesn't re-fire
  // (and risk clobbering the user's in-page selection) on every render.
  const searchParamsString = searchParams.toString();
  const initialSelection = useMemo(
    () => readSelectionFromSearchParams(new URLSearchParams(searchParamsString)),
    [searchParamsString],
  );
  const editorMode = useEditorModeStore((s) => s.editorMode);

  // Mark this surface as the user's most recent project view so side-page
  // Back-to-project links route them back to the viewer — regardless of
  // whether their global preferEditMode preference says viewer or editor.
  const setProjectViewMode = useSelectionStore((s) => s.setMode);
  useEffect(() => {
    setProjectViewMode("viewer");
  }, [setProjectViewMode]);

  // Use the default branch from the BranchProvider context
  const { defaultBranch, isLoading: isBranchLoading } = useBranch();
  const resolvedBranch = isBranchLoading ? undefined : defaultBranch;

  const viewer = useProjectViewer({
    projectId,
    accessToken,
    sessionStatus,
    activeBranch: resolvedBranch,
  });

  const {
    project, canManage, canEdit, canSuggest, hasValidAccess,
    nodes, totalClasses, isTreeLoading, treeError,
    selectedIri, expandNode, collapseNode, selectNode,
    navigateToNode, collapseAll, collapseOneLevel, expandOneLevel, expandAllFully,
    hasExpandableNodes, hasExpandedNodes, isExpandingAll,
    selectedNodeFallback,
    sourceContent, setSourceContent, isLoadingSource, sourceError, isPreloading,
    loadSourceContent, sourceIriIndex,
  } = viewer;
  const showAuthUI = shouldShowAuthUI();
  // Same predicate as the editor's anonymous proposal mode: AUTH_MODE is not
  // "required", the visitor can neither edit nor suggest normally, and the
  // project is public (the api only allows anonymous sessions there). Wait for
  // the session to settle so a signed-in editor never sees it flash.
  const authMode = process.env.NEXT_PUBLIC_AUTH_MODE || "required";
  const canPropose = authMode !== "required" && sessionStatus !== "loading"
    && !canEdit && !canSuggest && !!project?.is_public;

  const sourceEditorRef = useRef<OntologySourceEditorRef>(null);
  const [pendingScrollIri, setPendingScrollIri] = useState<string | null>(null);
  const entityNavigationRef = useRef<((iri: string, type?: string) => void) | null>(null);
  // Tracks the URL selection we've already applied — see editor page for the
  // full rationale. Prevents an in-page selection change from being clobbered
  // by a re-fire of this effect.
  const consumedSelectionRef = useRef<string | null>(null);

  // Restore selected entity from URL query param. Class navigation goes
  // through the class tree once it's loaded; properties and individuals are
  // dispatched through the layout's nav handler so the active tab and
  // per-tab selection are set correctly.
  useEffect(() => {
    if (!initialSelection || isBranchLoading) return;
    const key = `${initialSelection.type}:${initialSelection.iri}`;
    if (consumedSelectionRef.current === key) return;

    if (initialSelection.type === "class") {
      if (isTreeLoading || !nodes.length) return;
      if (selectedIri === initialSelection.iri) {
        consumedSelectionRef.current = key;
        return;
      }
      let cancelled = false;
      navigateToNode(initialSelection.iri)
        .then(() => {
          if (!cancelled) consumedSelectionRef.current = key;
        })
        .catch((err) => {
          if (!cancelled) console.error("Failed to restore selection from URL:", err);
        });
      return () => {
        cancelled = true;
      };
    }
    if (!entityNavigationRef.current) return;
    entityNavigationRef.current(initialSelection.iri, initialSelection.type);
    consumedSelectionRef.current = key;
  }, [initialSelection, isBranchLoading, isTreeLoading, nodes.length, selectedIri, navigateToNode]);

  const toast = useToast();
  const handleCopyIri = useCallback(async (iri: string) => {
    try {
      await navigator.clipboard.writeText(iri);
      toast.success("IRI copied to clipboard");
    } catch {
      toast.error("Failed to copy IRI");
    }
  }, [toast]);
  const noop = () => {};

  return (
    <>
      <Header />
      <main id="main-content" className="min-h-[calc(100vh-4rem)] bg-slate-100 dark:bg-slate-900">
        {/* Viewer Header — one row on desktop; on phones the project title gets
            its own row and the actions wrap beneath it so nothing is cut off. */}
        <div className="border-b border-slate-200 bg-white px-4 py-3 max-md:px-3 max-md:py-2 dark:border-slate-700 dark:bg-slate-800">
          <div
            data-testid="viewer-header-row"
            className="flex items-center justify-between gap-y-2 max-md:flex-wrap md:flex-wrap"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-4 max-md:w-full max-md:gap-2">
              <Link
                href="/"
                className="flex items-center gap-2 text-sm text-slate-600 max-md:shrink-0 hover:text-slate-900 max-md:-ml-1 max-md:min-h-11 max-md:px-1 dark:text-slate-400 dark:hover:text-slate-200"
              >
                <ArrowLeft aria-hidden="true" className="h-4 w-4" />
                <span className="max-md:sr-only">Back</span>
              </Link>
              <div className="h-5 w-px bg-slate-200 max-md:hidden dark:bg-slate-700" />
              <h1
                title={project?.name}
                className="font-semibold text-slate-900 max-md:min-w-0 max-md:truncate dark:text-white"
              >
                {project?.name}
              </h1>
              <span className="text-sm text-slate-500 max-md:shrink-0 max-md:text-xs dark:text-slate-400">{totalClasses} classes</span>
              {canSuggest && <ViewerEditorSwitcher projectId={projectId} className="max-md:shrink-0" />}
              {/* Stays visible on phones so a stored Developer preference is never a dead end. */}
              <ModeSwitcher />
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-2 max-md:w-full">
              {canPropose && (
                <SuggestEditButton
                  projectId={projectId}
                  className="max-md:min-h-11 max-md:flex-1 max-md:justify-center"
                />
              )}
              <DemoProjectLink sourceProjectId={projectId} />
              {/* Share */}
              <ShareButton
                projectId={projectId}
                selectedIri={selectedIri}
                selectedLabel={selectedNodeFallback?.label}
              />
              <Link
                href={`/projects/${projectId}/changes`}
                className="inline-flex h-8 items-center rounded-md px-3 text-sm font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 max-md:h-11 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white dark:focus-visible:ring-primary-400"
              >
                Changes
              </Link>
              <Link
                href={`/projects/${projectId}/compare`}
                className="inline-flex h-8 items-center rounded-md px-3 text-sm font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 max-md:h-11 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white dark:focus-visible:ring-primary-400"
              >
                Compare
              </Link>

              {/* Dashboard link */}
              <Link href={`/projects/${projectId}/dashboard`} aria-label="Project dashboard">
                <Button variant="ghost" size="sm" title="Project dashboard" className="text-slate-500 hover:text-slate-900 max-md:h-11 max-md:w-11 dark:text-slate-400 dark:hover:text-white">
                  <LayoutDashboard aria-hidden="true" className="h-4 w-4" />
                </Button>
              </Link>

              {/* Sign In affordance for unauthenticated users — the Viewer/Editor switcher above
                  carries authenticated users into the editor. Without an active identity
                  provider sign-in cannot succeed, so a read-only note replaces it. */}
              {!canSuggest && !hasValidAccess && !showAuthUI && (
                <span
                  data-testid="viewer-sign-in-unavailable"
                  title="Sign-in is unavailable in this configuration."
                  className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-600 dark:bg-slate-700 dark:text-slate-300"
                >
                  Read-only
                  <span className="sr-only"> — sign-in is unavailable in this configuration</span>
                </span>
              )}
              {!canSuggest && !hasValidAccess && showAuthUI && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => signIn("zitadel")}
                  className="gap-1 rounded-full bg-primary-50 px-3 py-1 text-xs font-medium text-primary-700 hover:bg-primary-100 max-md:h-11 max-md:min-w-11 max-md:justify-center max-md:px-0 dark:bg-primary-900/20 dark:text-primary-400 dark:hover:bg-primary-900/30"
                >
                  <LogIn aria-hidden="true" className="h-3 w-3 max-md:h-4 max-md:w-4" />
                  <span className="max-md:sr-only">Sign in to edit</span>
                </Button>
              )}

              {canManage && !isClientAuthDisabled() && (
                <Link href={`/projects/${projectId}/settings`}>
                  <Button variant="ghost" size="sm" title="Project settings" className="text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white">
                    <Settings className="h-4 w-4" />
                  </Button>
                </Link>
              )}
            </div>
          </div>
        </div>

        {/* Main Viewer Layout — mode-dependent, fully read-only */}
        {/* Phones: the page itself scrolls (no fixed-height panes), so the
            sticky "Back to classes" bar and the native scroll both work. */}
        <div className="relative flex h-[calc(100vh-4rem-3.5rem)] max-md:h-auto max-md:min-h-[calc(100dvh-4rem)]">
          <div className="flex-1 flex min-w-0 overflow-hidden max-md:overflow-visible">
            {editorMode === "developer" ? (
              <div className="flex min-w-0 flex-1 flex-col">
                <DeveloperEditorLayout
                  projectId={projectId}
                  accessToken={accessToken}
                  activeBranch={resolvedBranch}
                  canEdit={false}
                  canSuggest={false}
                  isSuggestionMode={false}
                  nodes={nodes}
                  isTreeLoading={isTreeLoading}
                  treeError={treeError}
                  selectedIri={selectedIri}
                  selectNode={selectNode}
                  expandNode={expandNode}
                  collapseNode={collapseNode}
                  expandOneLevel={expandOneLevel}
                  expandAllFully={expandAllFully}
                  collapseAll={collapseAll}
                  collapseOneLevel={collapseOneLevel}
                  hasExpandableNodes={hasExpandableNodes}
                  hasExpandedNodes={hasExpandedNodes}
                  isExpandingAll={isExpandingAll}
                  navigateToNode={navigateToNode}
                  entityNavigationRef={entityNavigationRef}
                  sourceContent={sourceContent}
                  sourceFilePath={project?.git_ontology_path}
                  sourceScope={viewer.sourceScope}
                  isSourceReady={viewer.isSourceReady}
                  setSourceContent={setSourceContent as (content: string | ((prev: string) => string)) => void}
                  isLoadingSource={isLoadingSource}
                  sourceError={sourceError}
                  isPreloading={isPreloading}
                  loadSourceContent={loadSourceContent}
                  sourceIriIndex={sourceIriIndex}
                  pendingScrollIri={pendingScrollIri}
                  setPendingScrollIri={setPendingScrollIri}
                  sourceEditorRef={sourceEditorRef}
                  onSaveSource={async () => {}}
                  onAddEntity={noop}
                  onCopyIri={handleCopyIri}
                  selectedNodeFallback={selectedNodeFallback}
                  detailRefreshKey={0}
                />
              </div>
            ) : (
              <StandardEditorLayout
                projectId={projectId}
                accessToken={accessToken}
                activeBranch={resolvedBranch}
                canEdit={false}
                canSuggest={false}
                isSuggestionMode={false}
                nodes={nodes}
                isTreeLoading={isTreeLoading}
                treeError={treeError}
                selectedIri={selectedIri}
                selectNode={selectNode}
                expandNode={expandNode}
                collapseNode={collapseNode}
                expandOneLevel={expandOneLevel}
                expandAllFully={expandAllFully}
                collapseAll={collapseAll}
                collapseOneLevel={collapseOneLevel}
                hasExpandableNodes={hasExpandableNodes}
                hasExpandedNodes={hasExpandedNodes}
                isExpandingAll={isExpandingAll}
                navigateToNode={navigateToNode}
                entityNavigationRef={entityNavigationRef}
                onAddEntity={noop}
                onCopyIri={handleCopyIri}
                selectedNodeFallback={selectedNodeFallback}
                sourceContent={sourceContent}
              />
            )}
          </div>
        </div>
      </main>
    </>
  );
}
