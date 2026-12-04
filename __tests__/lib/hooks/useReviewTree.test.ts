import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { normalizeCompareFilters, type CompareBackend, type CompareFilters, type CompareItem } from "@/lib/api/compare";
import { ApiError } from "@/lib/api/client";
import { changeId } from "@/lib/compare/changeId";
import { createFixtureBackend, type FixtureBackend } from "@/lib/compare/fixtureBackend";
import { COMPARE_DEMO_BASE, COMPARE_DEMO_HEAD, buildDemoHierarchy, buildDemoItems, type FixtureNode } from "@/lib/compare/fixtures";
import { resetReviewTreeState, useReviewDetailRef, useReviewTree, type ReviewTreeSource } from "@/lib/hooks/useReviewTree";
import type { EntityTreeNode } from "@/lib/ontology/types";

const NS = "https://folio.example/";
const refs = { base: COMPARE_DEMO_BASE, head: COMPARE_DEMO_HEAD };
let client: QueryClient;
let fixture: FixtureBackend;
let backend: CompareBackend;

const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children);

const klass = (local: string, label: string, base: string[] | null, head: string[] | null = base): FixtureNode => ({
  iri: `${NS}${local}`, label, kind: "class",
  base: base && base.map((parent) => `${NS}${parent}`), head: head && head.map((parent) => `${NS}${parent}`),
});

function change(local: string, label: string, change_type: CompareItem["change_type"], value: string, origin: CompareItem["origin"] = "ai", language: string | null = "es"): CompareItem {
  const iri = `${NS}${local}`;
  const structural = change_type.startsWith("parent_") || change_type.startsWith("entity_");
  const side = { kind: structural ? "iri" as const : "literal" as const, value, language: structural ? null : language, datatype: null };
  const removal = change_type.endsWith("_removed");
  return {
    change_id: changeId(iri, change_type, "p", structural ? null : language, value),
    entity: { iri, type: "class", label }, change_type, property: "p", language: structural ? null : language,
    before: removal ? side : null, after: removal ? null : side, origin, batch_id: null, decision: null, depends_on: null,
  };
}

interface Props { filters?: CompareFilters; selectedIri?: string | null; focusRequest?: number; current?: CompareItem }

function mount(initial: Props = {}) {
  return renderHook(({ filters, selectedIri, focusRequest = 0, current }: Props) => {
    const review: ReviewTreeSource & { ghostRef: string } = {
      projectId: "project-1", backend, viewer: "account:reviewer", ghostRef: refs.base,
      state: { ...refs, filters: normalizeCompareFilters(filters ?? {}) }, current, focusRequest,
    };
    return {
      tree: useReviewTree(review, { kind: "class", selectedIri }),
      detailRef: useReviewDetailRef(review, selectedIri, refs.head),
    };
  }, { wrapper, initialProps: initial });
}

const flat = (nodes: EntityTreeNode[] | null): EntityTreeNode[] => (nodes ?? []).flatMap((node) => [node, ...flat(node.children)]);
const labels = (nodes: EntityTreeNode[] | null) => flat(nodes).map((node) => node.label);
const find = (nodes: EntityTreeNode[] | null, label: string, ghost = false) =>
  flat(nodes).find((node) => node.label === label && node.review!.ghost === ghost)!;

async function expand(view: ReturnType<typeof mount>, label: string) {
  await waitFor(() => expect(find(view.result.current.tree.nodes, label)).toBeDefined());
  act(() => view.result.current.tree.expand(find(view.result.current.tree.nodes, label).rowId!));
  await waitFor(() => expect(find(view.result.current.tree.nodes, label).isLoading).toBe(false));
}

function useDemo() {
  fixture = createFixtureBackend({ items: buildDemoItems(), hierarchy: buildDemoHierarchy() });
  backend = { ...fixture };
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  resetReviewTreeState();
  useDemo();
});

afterEach(() => client.clear());

describe("useReviewTree", () => {
  it("shows only the root whose branch changed, with the branch's count (AE1)", async () => {
    fixture = createFixtureBackend({
      hierarchy: [
        klass("AreaOfLaw", "Area of Law", []), klass("ForumsAndVenues", "Forums and Venues", []), klass("Court", "Court", ["ForumsAndVenues"]),
        klass("PatentLaw", "Patent Law", ["AreaOfLaw"]), klass("TaxLaw", "Tax Law", ["AreaOfLaw"]), klass("TortLaw", "Tort Law", ["AreaOfLaw"]),
      ],
      items: [
        change("PatentLaw", "Patent Law", "label_added", "Derecho de patentes"),
        change("TaxLaw", "Tax Law", "label_added", "Derecho tributario"),
        change("TortLaw", "Tort Law", "label_added", "Derecho de daños", "human"),
      ],
    });
    backend = { ...fixture };
    const view = mount();
    await waitFor(() => expect(labels(view.result.current.tree.nodes)).toEqual(["Area of Law"]));
    const root = view.result.current.tree.nodes![0];
    expect(root.review).toMatchObject({ status: "unchanged", matching: 3, undecided: 3, selfUndecided: 0, ghost: false, ai: false });
    expect(root.hasChildren).toBe(true);

    // Children arrive only when the row opens, and each says whether an AI proposed its change.
    await expand(view, "Area of Law");
    expect(labels(view.result.current.tree.nodes)).toEqual(["Area of Law", "Patent Law", "Tax Law", "Tort Law"]);
    await waitFor(() => expect(find(view.result.current.tree.nodes, "Patent Law").review!.ai).toBe(true));
    expect(find(view.result.current.tree.nodes, "Tort Law").review).toMatchObject({ status: "changed", ai: false, undecided: 1 });

    act(() => view.result.current.tree.collapse(root.rowId!));
    expect(labels(view.result.current.tree.nodes)).toEqual(["Area of Law"]);
  });

  it("puts a moved class under its new parent and leaves a ghost under the old one (AE2)", async () => {
    fixture = createFixtureBackend({
      hierarchy: [
        klass("AreaOfLaw", "Area of Law", []), klass("PatentLaw", "Patent Law", ["AreaOfLaw"]), klass("IndustrialDesign", "Industrial Design", ["AreaOfLaw"]),
        klass("DesignPatentLaw", "Design Patent Law", ["IndustrialDesign"], ["PatentLaw"]),
      ],
      items: [
        change("DesignPatentLaw", "Design Patent Law", "parent_added", `${NS}PatentLaw`),
        change("DesignPatentLaw", "Design Patent Law", "parent_removed", `${NS}IndustrialDesign`),
        // The move's two changes count on the ghost (KTD3); this label keeps the class listed at its new place.
        change("DesignPatentLaw", "Design Patent Law", "label_added", "Derecho de patentes de diseño"),
      ],
    });
    backend = { ...fixture };
    const view = mount();
    await expand(view, "Area of Law");
    await expand(view, "Patent Law");
    await expand(view, "Industrial Design");
    const { nodes } = view.result.current.tree;
    expect(find(nodes, "Design Patent Law").review).toMatchObject({ status: "moved", ghost: false, movedFrom: ["Industrial Design"] });
    const ghost = find(nodes, "Design Patent Law", true);
    expect(ghost.review).toMatchObject({ status: "moved_from", ghost: true, movedTo: ["Patent Law"], undecided: 2 });
    expect(ghost.rowId).not.toBe(find(nodes, "Design Patent Law").rowId);
    expect(ghost.hasChildren).toBe(false);
  });

  it("loads a ghost's detail from the base ref and everything else from the draft (KTD13)", async () => {
    const view = mount({ selectedIri: `${NS}LatePaymentFee` });
    await expand(view, "Legal concept");
    await expand(view, "Payment");
    expect(view.result.current.detailRef).toBe(refs.head);
    act(() => view.result.current.tree.select(find(view.result.current.tree.nodes, "Late payment fee", true).rowId!));
    expect(view.result.current.detailRef).toBe(refs.base);
    expect(view.result.current.tree.selectedRowId).toBe(find(view.result.current.tree.nodes, "Late payment fee", true).rowId);

    // The moved class reads from the draft at its new place and from the base at its old one.
    view.rerender({ selectedIri: `${NS}SecurityDeposit` });
    expect(view.result.current.detailRef).toBe(refs.head);
    act(() => view.result.current.tree.select(find(view.result.current.tree.nodes, "Security deposit", true).rowId!));
    expect(view.result.current.detailRef).toBe(refs.base);
    act(() => view.result.current.tree.selectLive());
    expect(view.result.current.detailRef).toBe(refs.head);
  });

  it("opens the path to a selection that is not on screen", async () => {
    const view = mount();
    await waitFor(() => expect(labels(view.result.current.tree.nodes)).toEqual(["Legal concept"]));
    view.rerender({ selectedIri: `${NS}Tenant`, focusRequest: 1 });
    await waitFor(() => expect(labels(view.result.current.tree.nodes)).toContain("Tenant"));
    expect(view.result.current.tree.selectedRowId).toBe(find(view.result.current.tree.nodes, "Tenant").rowId);
    expect(find(view.result.current.tree.nodes, "Party").isExpanded).toBe(true);
  });

  it("keeps a class that was just decided until the reviewer moves on (R12)", async () => {
    const tenant = `${NS}Tenant`;
    const view = mount({ filters: { decision: ["undecided"], change_type: ["annotation_added"] }, selectedIri: tenant });
    await waitFor(() => expect(labels(view.result.current.tree.nodes)).toContain("Tenant"));
    const pair = { ...refs, base_sha: "", head_sha: "" };
    const first = await fixture.compare({ ...refs, limit: 1 });
    Object.assign(pair, { base_sha: first.base_sha, head_sha: first.head_sha });
    const [lessee] = (await fixture.compare({ ...refs, entity: [tenant], change_type: ["annotation_added"] })).items;
    await act(async () => {
      await fixture.setDecisions(pair, [{ change_id: lessee.change_id, decision: "accepted" }]);
      await client.invalidateQueries({ queryKey: ["compare", "project-1"] });
    });

    // Decided and no longer matching "undecided", yet still there, with its ancestors, in its decided state.
    await waitFor(() => expect(find(view.result.current.tree.nodes, "Tenant").review).toMatchObject({ undecided: 0, matching: 0 }));
    expect(labels(view.result.current.tree.nodes)).toEqual(expect.arrayContaining(["Legal concept", "Party", "Tenant", "Landlord"]));
    expect(view.result.current.tree.selectedRowId).toBe(find(view.result.current.tree.nodes, "Tenant").rowId);

    // Next moves on; the decided row recedes.
    view.rerender({ filters: { decision: ["undecided"], change_type: ["annotation_added"] }, selectedIri: `${NS}Landlord`, focusRequest: 1 });
    await waitFor(() => expect(labels(view.result.current.tree.nodes)).not.toContain("Tenant"));
    expect(labels(view.result.current.tree.nodes)).toContain("Landlord");
  });

  it("marks a row whose level failed to load and loads it on Retry", async () => {
    let failing = true;
    backend = { ...fixture, tree: (query) => (failing && query.parent ? Promise.reject(new ApiError(500, "Server error", "down")) : fixture.tree(query)) };
    const view = mount();
    await waitFor(() => expect(labels(view.result.current.tree.nodes)).toEqual(["Legal concept"]));
    const root = view.result.current.tree.nodes![0];
    act(() => view.result.current.tree.expand(root.rowId!));
    await waitFor(() => expect(view.result.current.tree.nodes![0].review!.loadFailed).toBe(true));
    expect(view.result.current.tree.nodes![0].children).toEqual([]);

    failing = false;
    act(() => view.result.current.tree.retry(root.rowId!));
    await waitFor(() => expect(labels(view.result.current.tree.nodes)).toContain("Party"));
    expect(view.result.current.tree.nodes![0].review!.loadFailed).toBeUndefined();
  });

  it("reports changes on no named entity and loads nothing outside review", async () => {
    const view = mount();
    await waitFor(() => expect(view.result.current.tree.unplaced).toEqual({ matching: 0, undecided: 0 }));
    const idle = renderHook(() => useReviewTree(null, { kind: "class" }), { wrapper });
    expect(idle.result.current).toMatchObject({ active: false, nodes: null, isLoading: false });
  });
});
