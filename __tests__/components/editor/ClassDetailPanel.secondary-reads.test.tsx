import { TooltipProvider } from "@radix-ui/react-tooltip";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { llmHookHarness } from "@/__tests__/fixtures/llm-hook-harness";
import { ClassDetailPanel } from "@/components/editor/ClassDetailPanel";
import { analyticsApi } from "@/lib/api/analytics";
import { projectOntologyApi, type OWLClassDetail } from "@/lib/api/client";
import { embeddingsApi } from "@/lib/api/embeddings";
import { lintApi } from "@/lib/api/lint";
import { qualityApi } from "@/lib/api/quality";
import { ToastProvider } from "@/lib/context/ToastContext";

vi.mock("@/lib/api/analytics", () => ({ analyticsApi: { getEntityHistory: vi.fn() } }));
vi.mock("@/lib/api/client", () => ({ projectOntologyApi: { getClassDetail: vi.fn() } }));
vi.mock("@/lib/api/embeddings", () => ({ embeddingsApi: { getSimilarEntities: vi.fn() } }));
vi.mock("@/lib/api/lint", () => ({ lintApi: { getIssues: vi.fn() } }));
vi.mock("@/lib/api/quality", () => ({ qualityApi: { getCrossReferences: vi.fn() } }));
vi.mock("@/lib/hooks/useTranslationConfig", () => ({ useTranslationConfig: () => ({}) }));
vi.mock("@/lib/hooks/useTranslationState", () => ({ useTranslationState: () => ({}) }));

const getDetail = vi.mocked(projectOntologyApi.getClassDetail);
const getCrossReferences = vi.mocked(qualityApi.getCrossReferences);
const getHistory = vi.mocked(analyticsApi.getEntityHistory);
const getSimilar = vi.mocked(embeddingsApi.getSimilarEntities);

const selection = {
  projectId: "test-project",
  classIri: "https://example.test/Person",
  branch: "main",
  accessToken: "synthetic-token",
};

type Selection = Omit<typeof selection, "accessToken"> & {
  accessToken?: string;
  refreshKey?: number;
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => { resolve = complete; });
  return { promise, resolve };
}

function detail(classIri: string, label: string): OWLClassDetail {
  return {
    iri: classIri,
    labels: [{ value: label, lang: "en" }],
    comments: [],
    deprecated: false,
    parent_iris: [],
    parent_labels: {},
    equivalent_iris: [],
    disjoint_iris: [],
    child_count: 0,
    instance_count: 0,
    is_defined: false,
    annotations: [],
  };
}

function deferReads({ projectId, classIri, branch, accessToken }: Selection, label: string) {
  const primary = deferred<Awaited<ReturnType<typeof getDetail>>>();
  const references = deferred<Awaited<ReturnType<typeof getCrossReferences>>>();
  const history = deferred<Awaited<ReturnType<typeof getHistory>>>();
  const similar = deferred<Awaited<ReturnType<typeof getSimilar>>>();

  getDetail.mockReturnValueOnce(primary.promise);
  getCrossReferences.mockReturnValueOnce(references.promise);
  getHistory.mockReturnValueOnce(history.promise);
  if (accessToken) getSimilar.mockReturnValueOnce(similar.promise);

  return {
    expectStarted() {
      const args = [projectId, classIri, accessToken, branch];
      expect(getDetail).toHaveBeenCalledWith(...args);
      expect(getCrossReferences).toHaveBeenCalledWith(...args);
      expect(getHistory).toHaveBeenCalledWith(...args, 50);
      if (accessToken) expect(getSimilar).toHaveBeenCalledWith(...args, 10);
    },
    resolveDetail() {
      primary.resolve(detail(classIri, `${label} class`));
    },
    resolveSecondary() {
      references.resolve({
        target_iri: classIri,
        total: 1,
        groups: [{
          context: "parent_iris",
          context_label: "As parent class",
          references: [{
            source_iri: "https://example.test/Reference",
            source_type: "class",
            source_label: `${label} reference`,
            reference_context: "parent_iris",
          }],
        }],
      });
      history.resolve({
        entity_iri: classIri,
        total: 1,
        events: [{
          id: label,
          project_id: projectId,
          branch,
          entity_iri: classIri,
          entity_type: "class",
          event_type: "create",
          user_id: null,
          user_name: `${label} author`,
          changed_fields: [],
          created_at: "2026-12-10T00:00:00Z",
        }],
      });
      similar.resolve([{
        iri: "https://example.test/Similar",
        label: `${label} concept`,
        entity_type: "class",
        score: 0.9,
        deprecated: false,
      }]);
    },
  };
}

function mount(initial: Selection) {
  const { client, wrapper } = llmHookHarness();
  const panel = (props: Selection) => (
    <TooltipProvider>
      <ToastProvider>
        <ClassDetailPanel {...props} />
      </ToastProvider>
    </TooltipProvider>
  );
  const view = render(panel(initial), { wrapper });
  return { client, select: (next: Selection) => view.rerender(panel(next)) };
}

async function expandPanels() {
  for (const name of ["Used By (1)", "History (1)", "Similar (1)"]) {
    fireEvent.click(await screen.findByRole("button", { name }));
  }
}

function expectResults(label: string) {
  for (const result of ["reference", "author", "concept"]) {
    expect(screen.getByText(`${label} ${result}`)).toBeDefined();
  }
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(lintApi.getIssues).mockResolvedValue({
    items: [], total: 0, limit: 50, skip: 0,
  });
});

afterEach(cleanup);

describe("ClassDetailPanel secondary reads", () => {
  it("starts all three reads during detail loading and displays the settled results after detail", async () => {
    const reads = deferReads(selection, "Selected");
    const { client } = mount(selection);

    await waitFor(reads.expectStarted);
    await act(async () => reads.resolveSecondary());
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(screen.queryByRole("heading", { name: "Selected class" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Used By|History|Similar/ })).toBeNull();

    await act(async () => reads.resolveDetail());
    await screen.findByRole("heading", { name: "Selected class" });
    await expandPanels();
    expectResults("Selected");
    for (const read of [getCrossReferences, getHistory, getSimilar]) {
      expect(read).toHaveBeenCalledTimes(1);
    }
  });

  it.each([
    ["class", { classIri: "https://example.test/Organization" }],
    ["branch", { branch: "review" }],
  ])("keeps late results from an older %s out of the current panels", async (_change, context) => {
    const next = { ...selection, ...context };
    const older = deferReads(selection, "Older");
    const current = deferReads(next, "Current");
    const { client, select } = mount(selection);
    await waitFor(older.expectStarted);

    select(next);
    await waitFor(current.expectStarted);
    await act(async () => {
      current.resolveDetail();
      current.resolveSecondary();
    });
    await screen.findByRole("heading", { name: "Current class" });
    await expandPanels();
    expectResults("Current");

    await act(async () => {
      older.resolveDetail();
      older.resolveSecondary();
    });
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expectResults("Current");
    expect(screen.queryByText(/^Older /)).toBeNull();
  });

  it("refetches stale panels after a detail refresh", async () => {
    const original = deferReads(selection, "Original");
    const { client, select } = mount(selection);
    await act(async () => {
      original.resolveDetail();
      original.resolveSecondary();
    });
    await screen.findByRole("heading", { name: "Original class" });
    await expandPanels();

    await act(async () => {
      await client.invalidateQueries({ refetchType: "none" });
    });
    const refreshed = deferReads(selection, "Refreshed");
    select({ ...selection, refreshKey: 1 });
    await act(async () => refreshed.resolveDetail());
    await screen.findByRole("heading", { name: "Refreshed class" });
    await waitFor(() => {
      for (const read of [getCrossReferences, getHistory, getSimilar]) {
        expect(read).toHaveBeenCalledTimes(2);
      }
    });
    await act(async () => refreshed.resolveSecondary());
    await expandPanels();
    expectResults("Refreshed");
  });

  it("starts public reads during detail loading for an anonymous selection", async () => {
    const reads = deferReads({ ...selection, accessToken: undefined }, "Anonymous");
    mount({ ...selection, accessToken: undefined });
    await waitFor(reads.expectStarted);
    await act(async () => {
      reads.resolveDetail();
      reads.resolveSecondary();
    });
    await screen.findByRole("button", { name: "Used By (1)" });
    await screen.findByRole("button", { name: "History (1)" });
    expect(getSimilar).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /Similar/ })).toBeNull();
  });
});
