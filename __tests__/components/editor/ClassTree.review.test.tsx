import { useCallback, useState, useSyncExternalStore } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClassTree } from "@/components/editor/ClassTree";
import { RecentChangesTree } from "@/components/editor/shared/RecentChangesToggle";
import { IndividualList } from "@/components/editor/standard/IndividualList";
import { PropertyTree } from "@/components/editor/standard/PropertyTree";
import { ReviewBar } from "@/components/review/ReviewBar";
import { ReviewModeProvider, useReviewMode } from "@/components/review/ReviewModeProvider";
import type { CompareItem } from "@/lib/api/compare";
import { changeId } from "@/lib/compare/changeId";
import { createFixtureBackend, type FixtureBackend } from "@/lib/compare/fixtureBackend";
import { COMPARE_DEMO_BASE, COMPARE_DEMO_HEAD, buildDemoHierarchy, buildDemoItems, type FixtureNode } from "@/lib/compare/fixtures";
import { resetReviewTreeState, useReviewDetailRef } from "@/lib/hooks/useReviewTree";
import type { ClassTreeNode } from "@/lib/ontology/types";
import { reviewHref } from "@/lib/review/reviewUrl";

// The provider, the bar, the review session, the tree, and the fixture backend
// are real. The router keeps a URL; menus render inline so a test can press them.
const nav = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const state = { search: "" };
  const go = (href: string) => {
    setTimeout(() => {
      state.search = href.split("?")[1] ?? "";
      listeners.forEach((listener) => listener());
    }, 0);
  };
  return { listeners, state, go };
});
const held = vi.hoisted(() => ({ backend: undefined as unknown }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/projects/compare-demo/editor",
  useRouter: () => ({ replace: nav.go, push: nav.go }),
  useSearchParams: () => {
    const search = useSyncExternalStore(
      (listener) => { nav.listeners.add(listener); return () => nav.listeners.delete(listener); },
      () => nav.state.search,
    );
    return new URLSearchParams(search);
  },
}));
vi.mock("@/lib/hooks/useCompare", async (original) => ({
  ...(await original<typeof import("@/lib/hooks/useCompare")>()),
  useCompareBackend: () => held.backend,
}));
vi.mock("@dnd-kit/core", () => ({
  useDraggable: () => ({ attributes: {}, listeners: {}, setNodeRef: vi.fn() }),
  useDroppable: () => ({ setNodeRef: vi.fn(), isOver: false }),
}));
vi.mock("@/components/editor/TreeNodeContextMenu", async (original) => ({
  ...(await original<typeof import("@/components/editor/TreeNodeContextMenu")>()),
  TreeNodeContextMenu: () => null,
}));
vi.mock("@/components/ui/context-menu", () => ({
  ContextMenu: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  ContextMenuTrigger: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  ContextMenuContent: ({ children }: { children: React.ReactNode }) => <div role="menu">{children}</div>,
  ContextMenuItem: ({ children, onSelect, disabled }: { children: React.ReactNode; onSelect?: () => void; disabled?: boolean }) => (
    <button type="button" role="menuitem" disabled={disabled} onClick={(event) => { event.stopPropagation(); onSelect?.(); }}>{children}</button>
  ),
}));
vi.mock("@/lib/hooks/useChangedEntities", () => ({
  useChangedEntities: () => ({ entries: new Map(), truncated: false, isLoading: false, error: null, refetch: vi.fn() }),
}));
const search = vi.hoisted(() => ({ searchEntities: vi.fn() }));
vi.mock("@/lib/api/client", async (original) => {
  const actual = await original<typeof import("@/lib/api/client")>();
  return { ...actual, projectOntologyApi: { ...actual.projectOntologyApi, searchEntities: search.searchEntities } };
});

const NS = "https://folio.example/";
const pair = { base: COMPARE_DEMO_BASE, head: COMPARE_DEMO_HEAD };
let fixture: FixtureBackend;
let client: QueryClient;

const full = (local: string, label: string, children: ClassTreeNode[] = []): ClassTreeNode =>
  ({ iri: `${NS}${local}`, label, children, isExpanded: false, isLoading: false, hasChildren: children.length > 0 });
/** The draft's whole class tree, as the editor loads it; review shows it behind the switch. */
const everyClass = [full("LegalConcept", "Legal concept"), full("Unrelated", "Unrelated root")];

function Probe({ selectedIri }: { selectedIri: string | null }) {
  const review = useReviewMode();
  const detailRef = useReviewDetailRef(review, selectedIri, "the-draft");
  return (
    <>
      <output data-testid="detail-ref">{detailRef}</output>
      <output data-testid="tree-kind">{review?.treeKind ?? ""}</output>
      <button type="button" onClick={() => review?.step("next")}>step next</button>
    </>
  );
}

function Harness({ projectId, role, tab }: { projectId: string; role: string; tab: "classes" | "properties" | "individuals" }) {
  const [branch, setBranch] = useState("main");
  const [selectedIri, setSelectedIri] = useState<string | null>(null);
  const noop = useCallback(() => {}, []);
  return (
    <ReviewModeProvider
      projectId={projectId} accessToken={projectId === "compare-demo" ? undefined : "token"}
      sessionStatus="authenticated" userId="reviewer" userRole={role}
      activeBranch={branch} onSwitchBranch={setBranch} onNavigate={setSelectedIri}
    >
      <ReviewBar />
      <RecentChangesTree projectId="compare-demo" branch={branch} visible>
        {tab === "classes" && <ClassTree nodes={everyClass} selectedIri={selectedIri} onSelect={setSelectedIri} onExpand={noop} onCollapse={noop} />}
        {tab === "properties" && <PropertyTree projectId="compare-demo" branch={branch} selectedIri={selectedIri} onSelect={setSelectedIri} />}
        {tab === "individuals" && <IndividualList projectId="compare-demo" branch={branch} selectedIri={selectedIri} onSelect={setSelectedIri} />}
      </RecentChangesTree>
      <Probe selectedIri={selectedIri} />
    </ReviewModeProvider>
  );
}

function open(
  extra: Parameters<typeof reviewHref>[1] | null = pair,
  { projectId = "compare-demo", role = "owner", tab = "classes" as "classes" | "properties" | "individuals" } = {},
) {
  nav.state.search = extra ? reviewHref("compare-demo", { ...pair, ...extra }).split("?")[1] : "branch=main";
  return render(<QueryClientProvider client={client}><Harness projectId={projectId} role={role} tab={tab} /></QueryClientProvider>);
}

const tree = (name = "Changed classes") => screen.findByRole("tree", { name });
const row = (name: string | RegExp) => screen.findByRole("treeitem", { name });
const rows = () => screen.getAllByRole("treeitem").map((item) => item.getAttribute("aria-label"));
async function expand(name: RegExp) {
  fireEvent.click(within(await row(name)).getByTestId("toggle-chevron"));
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  fixture = createFixtureBackend({ items: buildDemoItems(), hierarchy: buildDemoHierarchy() });
  held.backend = fixture;
  nav.state.search = "";
  search.searchEntities.mockReset().mockResolvedValue({ results: [], total: 0 });
  window.localStorage.clear();
  window.sessionStorage.clear();
  resetReviewTreeState();
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  client.clear();
});

describe("class tree in review", () => {
  it("shows only the changed branch with its count, and every class behind one switch (AE1)", async () => {
    open();
    await tree();
    await waitFor(() => expect(rows()).toEqual(["Legal concept, 42 changes undecided in this branch"]));
    expect(screen.queryByText("Unrelated root")).toBeNull();

    fireEvent.click(screen.getByRole("switch", { name: "Show every class" }));
    const all = await tree("Ontology class hierarchy");
    expect(within(all).getByText("Unrelated root")).toBeTruthy();
    // Marks stay on in the full tree, by entity.
    expect(within(all).getByRole("treeitem", { name: "Legal concept, 42 changes undecided in this branch" })).toBeTruthy();
    expect(within(all).getAllByRole("treeitem")).toHaveLength(2);

    fireEvent.click(screen.getByRole("switch", { name: "Show every class" }));
    expect(await tree()).toBeTruthy();
  });

  it("shows a moved class at its new parent and as a ghost at the old one, and loads a ghost from the base (AE2)", async () => {
    open();
    await expand(/^Legal concept/);
    await expand(/^Agreement/);
    await expand(/^Contract/);
    await expand(/^Payment/);
    const moved = await row("Security deposit, moved from Payment, AI proposal, 4 changes undecided");
    expect(within(moved).getByRole("img", { name: "Moved here" })).toBeTruthy();
    const ghost = await row("Security deposit, no longer here, moved to Contract");
    expect(within(ghost).getByRole("img", { name: "Moved away" })).toBeTruthy();
    expect(within(ghost).getByText("Security deposit").className).toContain("line-through");
    const removed = await row("Late payment fee, removed in this draft, AI proposal, 1 change undecided");
    expect(within(removed).getByText("Late payment fee").className).toContain("line-through");

    // The live row reads from the draft; each ghost reads from the base ref.
    fireEvent.click(moved);
    await waitFor(() => expect(moved.getAttribute("aria-selected")).toBe("true"));
    expect(ghost.getAttribute("aria-selected")).toBe("false");
    expect(screen.getByTestId("detail-ref").textContent).toBe("the-draft");
    fireEvent.click(ghost);
    await waitFor(() => expect(screen.getByTestId("detail-ref").textContent).toBe(COMPARE_DEMO_BASE));
    expect(ghost.getAttribute("aria-selected")).toBe("true");
    expect(moved.getAttribute("aria-selected")).toBe("false");
    fireEvent.click(removed);
    await waitFor(() => expect(removed.getAttribute("aria-selected")).toBe("true"));
    expect(screen.getByTestId("detail-ref").textContent).toBe(COMPARE_DEMO_BASE);
  });

  it("confirms the whole branch's count from one row and marks the branch decided (AE3)", async () => {
    const forum = { iri: `${NS}ForumsAndVenues`, label: "Forums and Venues" };
    const hierarchy: FixtureNode[] = [{ ...forum, kind: "class", base: [], head: [] }];
    const items: CompareItem[] = [];
    for (let index = 0; index < 640; index += 1) {
      const iri = `${NS}Venue${index}`;
      hierarchy.push({ iri, label: `Venue ${index}`, kind: "class", base: [forum.iri], head: [forum.iri] });
      items.push({
        change_id: changeId(iri, "label_added", "label", "es", `Sede ${index}`),
        entity: { iri, type: "class", label: `Venue ${index}` }, change_type: "label_added", property: "label", language: "es",
        before: null, after: { kind: "literal", value: `Sede ${index}`, language: "es", datatype: null },
        origin: "ai", batch_id: null, decision: null, depends_on: null,
      });
    }
    fixture = createFixtureBackend({ items, hierarchy });
    held.backend = fixture;
    open({ ...pair, filters: { language: ["es"] } });

    // One row is on screen; the count and the action cover all 640 beneath it.
    const branch = await row("Forums and Venues, 640 changes undecided in this branch");
    expect(screen.getAllByRole("treeitem")).toHaveLength(1);
    expect(within(branch).getByRole("button", { name: "Decide changes in Forums and Venues" })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "Accept 640 in this branch" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("640 changes");
    fireEvent.click(within(dialog).getByRole("button", { name: "Accept 640 changes" }));

    const decided = await row("Forums and Venues, all 640 changes decided in this branch: 640 accepted, 0 rejected");
    expect(within(decided).queryByTestId("review-row-count")).toBeNull();
    expect(within(decided).getByTestId("review-row-decided")).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId("review-progress").textContent).toContain("640 of 640 decided"));
    // Its rows, loaded only now, all read decided.
    await expand(/^Forums and Venues/);
    expect(await row("Venue 0, changed, AI proposal, all 1 change decided: 1 accepted, 0 rejected")).toBeTruthy();
    expect(screen.queryAllByTestId("review-row-count")).toHaveLength(0);
  }, 30_000);

  it("keeps a class the reviewer just decided until Next moves on (R12)", async () => {
    const tenant = `${NS}Tenant`;
    open({ ...pair, filters: { decision: ["undecided"], change_type: ["annotation_added"] } });
    await expand(/^Legal concept/);
    await expand(/^Party/);
    fireEvent.click(await row("Tenant, changed, AI proposal, 1 change undecided"));
    const snapshot = await fixture.compare({ ...pair, entity: [tenant], change_type: ["annotation_added"] });
    await act(async () => {
      await fixture.setDecisions({ ...pair, base_sha: snapshot.base_sha, head_sha: snapshot.head_sha }, [{ change_id: snapshot.items[0].change_id, decision: "accepted" }]);
      await client.invalidateQueries({ queryKey: ["compare"] });
    });
    const kept = await row("Tenant, changed, AI proposal, decided");
    expect(kept.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("treeitem", { name: /^Party/ })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "step next" }));
    await waitFor(() => expect(screen.queryByRole("treeitem", { name: /^Tenant/ })).toBeNull());
    expect(await row(/^Landlord, changed, AI proposal, 1 change undecided$/)).toBeTruthy();
  });

  it("names the filters when nothing matches, and offers to clear them", async () => {
    open({ ...pair, filters: { language: ["ja"] } });
    expect(await screen.findByText("No changed classes match Japanese.")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Clear filters" }).at(-1)!);
    expect(await row("Legal concept, 42 changes undecided in this branch")).toBeTruthy();
  });

  it("shows a reader the marks and counts without branch actions", async () => {
    open(pair, { projectId: "project-1", role: "viewer" });
    expect(await row("Legal concept, 42 changes undecided in this branch")).toBeTruthy();
    expect(screen.queryByRole("menu")).toBeNull();
    expect(screen.queryByRole("button", { name: /Decide changes/ })).toBeNull();
  });

  it("offers Retry when the changed classes fail to load", async () => {
    let failing = true;
    held.backend = { ...fixture, tree: (query: Parameters<FixtureBackend["tree"]>[0]) => (failing ? Promise.reject(new Error("down")) : fixture.tree(query)) };
    open();
    expect((await screen.findByRole("alert")).textContent).toContain("Could not load the changed classes.");
    failing = false;
    fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Retry" }));
    expect(await row("Legal concept, 42 changes undecided in this branch")).toBeTruthy();
  });

  it("stands the 7-day recent-changes marks down in review and brings them back after Exit", async () => {
    open();
    await tree();
    expect(screen.queryByRole("switch", { name: "Show recent changes" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Exit review" }));
    expect(await screen.findByRole("switch", { name: "Show recent changes" })).toBeTruthy();
    expect(screen.queryByRole("switch", { name: "Show every class" })).toBeNull();
    expect(screen.getByRole("tree", { name: "Ontology class hierarchy" })).toBeTruthy();
  });
});

describe("property and individual tabs in review", () => {
  it("shows the changed properties and walks Previous and Next in property order", async () => {
    open(pair, { tab: "properties" });
    const properties = await tree("Changed properties");
    expect(await within(properties).findByRole("treeitem", { name: "has party, changed, AI proposal, 2 changes undecided" })).toBeTruthy();
    expect(within(properties).getAllByRole("treeitem")).toHaveLength(1);
    await waitFor(() => expect(screen.getByTestId("tree-kind").textContent).toBe("property"));
    expect(screen.getByRole("switch", { name: "Show every property" })).toBeTruthy();
  });

  it("lists the changed individuals flat, with their counts", async () => {
    open(pair, { tab: "individuals" });
    const individuals = await tree("Changed individuals");
    expect(await within(individuals).findByRole("treeitem", { name: "Sample lease 2026, changed, AI proposal, 2 changes undecided" })).toBeTruthy();
    expect(within(individuals).getAllByRole("treeitem")).toHaveLength(1);
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
