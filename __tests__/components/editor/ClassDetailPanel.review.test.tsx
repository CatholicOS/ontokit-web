import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSyncExternalStore, type ReactNode } from "react";
import { PropertyDetailPanel } from "@/components/editor/PropertyDetailPanel";
import { IndividualDetailPanel } from "@/components/editor/IndividualDetailPanel";
import { ClassDetailPanel } from "@/components/editor/ClassDetailPanel";
import { ReviewBar } from "@/components/review/ReviewBar";
import { ReviewModeProvider } from "@/components/review/ReviewModeProvider";
import { ApiError, projectOntologyApi } from "@/lib/api/client";
import { revisionsApi } from "@/lib/api/revisions";
import type { CompareItem } from "@/lib/api/compare";
import { createFixtureBackend, type FixtureBackend } from "@/lib/compare/fixtureBackend";
import { buildDemoHierarchy, buildDemoItems, COMPARE_DEMO_BASE, COMPARE_DEMO_HEAD } from "@/lib/compare/fixtures";
import { Provider as TooltipProvider } from "@radix-ui/react-tooltip";
import { ToastProvider } from "@/lib/context/ToastContext";

const nav = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const location = { search: "" };
  const replace = (url: string) => {
    location.search = url.split("?")[1] ?? "";
    listeners.forEach((listener) => listener());
  };
  return { listeners, location, router: { replace } };
});
vi.mock("next/navigation", () => ({
  usePathname: () => "/projects/project/editor",
  useRouter: () => nav.router,
  useSearchParams: () => new URLSearchParams(useSyncExternalStore(
    (listener) => {
      nav.listeners.add(listener);
      return () => nav.listeners.delete(listener);
    },
    () => nav.location.search,
  )),
}));
vi.mock("@/lib/hooks/useCompare", async (original) => ({
  ...(await original<typeof import("@/lib/hooks/useCompare")>()),
  useCompareBackend: () => fixture,
}));
vi.mock("@/lib/api/lint", () => ({ lintApi: { getIssues: async () => ({ items: [] }) } }));
vi.mock("@/lib/hooks/useTranslationConfig", () => ({ useTranslationConfig: () => ({}) }));
vi.mock("@/lib/hooks/useTranslationState", () => ({ useTranslationState: () => ({}) }));

const items = buildDemoItems();
const pair = { base: COMPARE_DEMO_BASE, head: COMPARE_DEMO_HEAD };
const lease = "https://folio.example/Lease";
const rent = "https://folio.example/RentEscalationClause";
const tenant = "https://folio.example/Tenant";
let fixture: FixtureBackend;
const sourceSave = vi.fn();
const navigate = vi.fn();

async function accept(...changes: CompareItem[]) {
  const snapshot = await fixture.compare({ ...pair, limit: 1 });
  await fixture.setDecisions(snapshot, changes.map(({ change_id }) => ({ change_id, decision: "accepted" })));
}

function open(iri = lease, userRole = "editor", panel?: ReactNode) {
  nav.location.search = new URLSearchParams({ review: "1", ...pair, language: "es" }).toString();
  vi.mocked(projectOntologyApi.getClassDetail).mockResolvedValue({
    iri, labels: [{ value: "Unchanged English label", lang: "en" }, { value: "Arrendamiento", lang: "es" }],
    comments: [{ value: "Unchanged comment", lang: "en" }],
    parent_iris: [], parent_labels: {}, equivalent_iris: [], disjoint_iris: [], annotations: [], child_count: 0, instance_count: 0, is_defined: false, deprecated: false,
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ToastProvider><TooltipProvider>
        <ReviewModeProvider projectId="project" accessToken="test-token" sessionStatus="authenticated"
          activeBranch={pair.head} userRole={userRole} onSwitchBranch={vi.fn()} onNavigate={navigate}>
          <ReviewBar />
          {panel ?? <ClassDetailPanel classIri={iri} projectId="project" branch={pair.head} canEdit onUpdateClass={sourceSave} />}
        </ReviewModeProvider>
      </TooltipProvider></ToastProvider>
    </QueryClientProvider>,
  );
}

function row(name: RegExp) {
  return screen.findByRole("group", { name });
}

beforeEach(() => {
  window.localStorage.clear();
  vi.clearAllMocks();
  vi.spyOn(projectOntologyApi, "getClassDetail");
  fixture = createFixtureBackend({ items, hierarchy: buildDemoHierarchy(), latencyMs: 0 });
});

describe("inline class review", () => {
  it("edits a translation in place and records acceptance without saving source", async () => {
    open();
    const label = await row(/Label added, Spanish/);
    expect(within(label).getByText("Added")).toBeTruthy();
    expect(within(label).getByText("Before: None")).toBeTruthy();
    expect(within(label).getByText("Arrendamiento")).toBeTruthy();
    expect(screen.getAllByText("Arrendamiento")).toHaveLength(1);
    expect(screen.getAllByText("Unchanged English label").length).toBeGreaterThan(0);
    expect(screen.getByText("Unchanged comment")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    fireEvent.click(within(label).getByRole("button", { name: /^Edit/ }));
    fireEvent.change(within(label).getByRole("textbox", { name: /Proposed value/ }), { target: { value: "Contrato de alquiler" } });
    fireEvent.click(within(label).getByRole("button", { name: "Save and accept" }));
    expect(await within(label).findByText("Accepted with edit")).toBeTruthy();
    expect(within(label).getByText("Contrato de alquiler")).toBeTruthy();
    const result = await fixture.compare({ ...pair, entity: [lease], language: ["es"] });
    expect(result.items[0].decision?.edited_value?.value).toBe("Contrato de alquiler");
    expect(sourceSave).not.toHaveBeenCalled();
  });

  it("warns about and rejects all four dependent changes", async () => {
    open(rent);
    const declaration = await row(/Entity added/);
    const parent = await row(/Parent added/);
    expect(within(parent).queryByRole("button", { name: /^Edit|Ask AI/ })).toBeNull();
    fireEvent.click(within(declaration).getByRole("button", { name: /^Reject/ }));
    const dialog = await screen.findByRole("dialog", { name: "Reject 5 changes?" });
    expect(within(dialog).getByText(/4 dependent changes/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Reject 5 changes" }));
    await waitFor(() => expect(within(declaration).getByText("Rejected")).toBeTruthy());
    const result = await fixture.compare({ ...pair, entity: [rent] });
    expect(result.items.map(({ decision }) => decision?.decision)).toEqual(Array(5).fill("rejected"));
  });

  it("names and reverses a prerequisite rejection only after confirmation", async () => {
    const snapshot = await fixture.compare({ ...pair, limit: 1 });
    const declaration = items.find(({ entity, change_type }) => entity.iri === rent && change_type === "entity_added")!;
    await fixture.setDecisions(snapshot, [{ change_id: declaration.change_id, decision: "rejected" }]);
    open(rent);
    const label = await row(/Label added, German/);
    fireEvent.click(within(label).getByRole("button", { name: /^Accept/ }));
    const dialogue = await screen.findByRole("dialog", { name: "Accept 2 changes?" });
    expect(within(dialogue).getByText(/Reverses your rejection of Rent escalation clause/)).toBeTruthy();
    fireEvent.click(within(dialogue).getByRole("button", { name: "Cancel" }));
    expect(within(label).getByText("Rejected")).toBeTruthy();
    fireEvent.click(within(label).getByRole("button", { name: /^Accept/ }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Accept 2 changes" }));
    expect(await within(label).findByText("Accepted")).toBeTruthy();
    expect(within(await row(/Entity added/)).getByText("Accepted")).toBeTruthy();
  });

  it("replaces an AI proposal in place and preserves other acceptances", async () => {
    const def = items.find(({ entity, change_type }) => entity.iri === lease && change_type === "definition_added")!;
    const spanish = items.find(({ entity, language }) => entity.iri === lease && language === "es")!;
    await accept(def, spanish);
    open();
    const definition = await row(/Definition added/);
    fireEvent.click(within(definition).getByRole("button", { name: /^Ask AI to revise/ }));
    const superseded = await screen.findByText("Earlier acceptance superseded");
    expect(superseded).toBeTruthy();
    const revised = await fixture.compare({ ...pair, entity: [lease] });
    const replacement = revised.items.find(({ supersedes }) => supersedes?.change_id === def.change_id)!;
    expect(replacement.after?.value).not.toBe(def.after?.value);
    expect(document.querySelector(`[data-change-id="${def.change_id}"]`)).toBeNull();
    expect(within(await row(/Definition added/)).getByRole("button", { name: /^Accept/ })).not.toHaveProperty("disabled", true);
    expect(within(await row(/Label added, Spanish/)).getByText("Accepted")).toBeTruthy();
    expect(await fixture.createPullRequest(revised)).toMatchObject({ applied: 1, left_out: { superseded: 1 } });
  });

  it("keeps the old proposal and acceptance when revise fails", async () => {
    const def = items.find(({ entity, change_type }) => entity.iri === lease && change_type === "definition_added")!;
    await accept(def);
    vi.spyOn(fixture, "revise").mockRejectedValue(new ApiError(502, "", JSON.stringify({ detail: "Could not revise this proposal." })));
    open();
    const definition = await row(/Definition added/);
    fireEvent.click(within(definition).getByRole("button", { name: /^Ask AI to revise/ }));
    expect(await screen.findByText("Could not revise this proposal.")).toBeTruthy();
    expect(within(definition).getByText("Accepted")).toBeTruthy();
    expect(within(definition).getByText(def.after!.value)).toBeTruthy();
  });

  it("shows a retry inside the pane when changes fail to load", async () => {
    const original = fixture.compare;
    const compare = vi.spyOn(fixture, "compare").mockImplementation((query) =>
      query.entity?.includes(lease) ? Promise.reject(new Error("Changes unavailable")) : original(query));
    open();
    expect(await screen.findByText("Could not load changes for this entity.")).toBeTruthy();
    expect(screen.getByText("Unchanged comment")).toBeTruthy();
    compare.mockImplementation(original);
    fireEvent.click(screen.getByRole("button", { name: "Retry loading changes" }));
    expect(await row(/Label added, Spanish/)).toBeTruthy();
  });

  it("moves keyboard focus to Next and guards navigation with a dirty inline edit", async () => {
    open();
    const label = await row(/Label added, Spanish/);
    act(() => label.focus());
    fireEvent.click(within(label).getByRole("button", { name: /^Edit/ }));
    fireEvent.change(within(label).getByRole("textbox"), { target: { value: "Unsaved wording" } });
    const next = screen.getByRole("button", { name: /Next/i });
    fireEvent.click(next);
    const dialog = await screen.findByRole("dialog", { name: "Keep your unsaved edit?" });
    expect(navigate).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Discard edit" }));
    await waitFor(() => expect(navigate).toHaveBeenCalled());
    expect(screen.queryByText("Unsaved wording")).toBeNull();
  });


  it("focuses a new change when Next moves within the selected entity", async () => {
    fixture = createFixtureBackend({ items: items.filter(({ entity }) => entity.iri === lease), latencyMs: 0 });
    open(lease);
    const spanish = await row(/Label added, Spanish/);
    await waitFor(() => expect(within(spanish).getByRole("button", { name: /^Accept/ })).not.toHaveProperty("disabled", true));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(spanish).toBe(document.activeElement));
    expect(navigate).toHaveBeenCalledWith(lease, undefined);
  });

  it("keeps an edit across closure confirmation before exiting", async () => {
    open(rent);
    const german = await row(/Label added, German/);
    fireEvent.click(within(german).getByRole("button", { name: /^Edit/ }));
    fireEvent.change(within(german).getByRole("textbox"), { target: { value: "Neue Formulierung" } });
    fireEvent.click(screen.getByRole("button", { name: "Exit review" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Keep edit" }));
    const closure = await screen.findByRole("dialog", { name: "Accept 2 changes?" });
    fireEvent.click(within(closure).getByRole("button", { name: "Accept 2 changes" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Review" })).toBeNull());
    const snapshot = await fixture.compare({ ...pair, entity: [rent] });
    expect(snapshot.items.find(({ language }) => language === "de")?.decision?.edited_value?.value).toBe("Neue Formulierung");
  });

  it("presents a move as one decision with both parents", async () => {
    const deposit = "https://folio.example/SecurityDeposit";
    open(deposit);
    const moved = await row(/Parent move/);
    expect(within(moved).getByText("Payment")).toBeTruthy();
    expect(within(moved).getByText("Contract")).toBeTruthy();
    expect(screen.queryByRole("group", { name: /Parent (added|removed)/ })).toBeNull();
    fireEvent.click(within(moved).getByRole("button", { name: /^Accept/ }));
    const dialog = await screen.findByRole("dialog", { name: "Accept 1 change?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Accept 1 change" }));
    await waitFor(() => expect(within(moved).getByText("Accepted")).toBeTruthy());
    const result = await fixture.compare({ ...pair, entity: [deposit], change_type: ["parent_added", "parent_removed"] });
    expect(result.items.map((item) => item.decision?.decision)).toEqual(["accepted", "accepted"]);
  });

  it("renews a stale acceptance when its added-class dependency changes", async () => {
    const german = items.find(({ entity, language }) => entity.iri === rent && language === "de")!;
    const definition = items.find(({ entity, change_type }) => entity.iri === rent && change_type === "definition_added")!;
    await accept(german);
    fixture.editHead(definition.change_id, "New definition");
    open(rent);
    const label = await row(/Label added, German/);
    expect(within(label).getByText("Stale")).toBeTruthy();
    const renew = within(label).getByRole("button", { name: /^Renew acceptance/ });
    expect(renew.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(renew);
    if (screen.queryByRole("dialog")) {
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /^Accept/ }));
    }
    await waitFor(async () => {
      const stored = await fixture.compare({ ...pair, entity: [rent], language: ["de"] });
      expect(stored.items[0].decision).toMatchObject({ state: "current", decision: "accepted" });
    });
  });

  it("renders a viewer's inline changes with no review or ordinary edit controls", async () => {
    open(tenant, "viewer");
    const synonym = await row(/Lessee|skos:altLabel/);
    expect(within(synonym).getByText("Lessee")).toBeTruthy();
    expect(within(synonym).queryByRole("button")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});

describe("other named entity panels", () => {
  const property = "https://folio.example/hasParty";
  const individual = "https://folio.example/SampleLease2026";
  const source = `
@prefix folio: <https://folio.example/> .
@prefix owl: <http://www.w3.org/2002/07/owl#> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
folio:hasParty a owl:ObjectProperty ; rdfs:label "has party"@en ; rdfs:comment "Unchanged property context"@en .
folio:SampleLease2026 a owl:NamedIndividual ; rdfs:label "Sample lease 2026"@en ; rdfs:comment "Unchanged individual context"@en .
`;

  beforeEach(() => {
    vi.spyOn(revisionsApi, "getFileAtVersion").mockResolvedValue({ project_id: "project", content: source, version: pair.head, revision: "fixture-head", filename: "ontology.ttl" });
  });

  it("places a human-authored change in property labels without AI revise", async () => {
    open(property, "editor", <PropertyDetailPanel projectId="project" propertyIri={property}
      branch={pair.head} sourceContent={source} canEdit onUpdateProperty={sourceSave} />);
    const label = await row(/Label changed, English/);
    expect(within(label).getByText("party")).toBeTruthy();
    expect(within(label).queryByRole("button", { name: /^Ask AI/ })).toBeNull();
    expect(screen.getByText("Unchanged property context")).toBeTruthy();
  });

  it("places a removed edge in individual relationships without Edit or AI revise", async () => {
    open(individual, "editor", <IndividualDetailPanel projectId="project" individualIri={individual}
      branch={pair.head} sourceContent={source} canEdit onUpdateIndividual={sourceSave} />);
    const edge = await row(/Edge removed/);
    expect(within(edge).getByRole("button", { name: /^Accept/ })).toBeTruthy();
    expect(within(edge).getByRole("button", { name: /^Reject/ })).toBeTruthy();
    expect(within(edge).queryByRole("button", { name: /^Edit|Ask AI/ })).toBeNull();
    expect(screen.getByText("Relationships")).toBeTruthy();
    expect(screen.getByText("Unchanged individual context")).toBeTruthy();
  });
});
