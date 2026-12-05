import { TooltipProvider } from "@radix-ui/react-tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ComparePage from "@/app/projects/[id]/compare/page";
import type { CompareBackend } from "@/lib/api/compare";
import { createFixtureBackend, type FixtureBackend } from "@/lib/compare/fixtureBackend";
import { COMPARE_DEMO_BASE, COMPARE_DEMO_HEAD, buildDemoItems, buildLargeItems } from "@/lib/compare/fixtures";

const navigation = vi.hoisted(() => ({
  path: "/projects/project-1/compare",
  search: "",
  push: vi.fn(),
  demo: false,
  account: "reviewer" as string | null,
  authLoading: false,
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "project-1" }),
  usePathname: () => navigation.path,
  useSearchParams: () => new URLSearchParams(navigation.search),
  useRouter: () => ({ push: navigation.push }),
}));
vi.mock("next-auth/react", () => ({
  useSession: () => ({
    data: navigation.account ? { user: { id: navigation.account }, accessToken: "test-bearer" } : null,
    status: navigation.authLoading ? "loading" : navigation.account ? "authenticated" : "unauthenticated",
  }),
}));
vi.mock("@/components/layout/header", () => ({ Header: () => <header>OntoKit</header> }));

vi.mock("@/lib/hooks/useCompare", async (importOriginal) => {
  const hooks = await importOriginal<typeof import("@/lib/hooks/useCompare")>();
  return {
    ...hooks,
    useCompareBackend: (...args: Parameters<typeof hooks.useCompareBackend>) => {
      const http = hooks.useCompareBackend(...args);
      return navigation.demo ? backend : http;
    },
  };
});

let client: QueryClient;
let backend: CompareBackend;
let failCompare: number | undefined;
let maxApiPageSize: number | undefined;
let failApply: string | undefined;
let reviewRole: string;
let applyGate: Promise<void> | undefined;
const alternateHead = "another-draft";
let rerenderPage: () => void;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

async function toResponse(work: () => Promise<unknown>) {
  try {
    return json(await work());
  } catch (error) {
    const status = (error as { status?: number }).status ?? 500;
    return new Response((error as Error).message, { status });
  }
}

/** Route the typed client's HTTP calls into a fresh in-memory compare backend. */
function stubApi() {
  const alternate = createFixtureBackend({ items: buildDemoItems(), head: alternateHead });
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const path = url.pathname.replace("/api/v1/projects/project-1", "");
    if (!path) return json({ id: "project-1", user_role: reviewRole });
    if (path === "/branches") return json({ items: [{ name: COMPARE_DEMO_BASE }, { name: COMPARE_DEMO_HEAD }, { name: alternateHead }], default_branch: COMPARE_DEMO_BASE });
    if (path === "/compare") {
      if (failCompare === 404) return json({ detail: "Not Found" }, 404);
      if (failCompare) return new Response("boom", { status: failCompare });
      const params = url.searchParams;
      if (maxApiPageSize && Number(params.get("limit")) > maxApiPageSize) {
        return json({ detail: "The compare response exceeds 8 MiB. Request a smaller page or narrower filters." }, 413);
      }
      return toResponse(() => (params.get("head") === alternateHead ? alternate : backend).compare({
        base: params.get("base")!, head: params.get("head")!, cursor: params.get("cursor") ?? undefined,
        limit: Number(params.get("limit")) || undefined,
        change_type: params.getAll("change_type") as never, language: params.getAll("language"),
        origin: params.getAll("origin") as never, entity_type: params.getAll("entity_type") as never,
        decision: params.getAll("decision") as never,
      }));
    }
    const { decisions, decision, filters, title, ...pair } = body ?? {};
    if (path === "/compare/decisions" && init?.method === "GET") {
      return toResponse(() => backend.listDecisions({
        base: url.searchParams.get("base")!, head: url.searchParams.get("head")!,
        limit: Number(url.searchParams.get("limit")) || undefined, cursor: url.searchParams.get("cursor") ?? undefined,
      }));
    }
    if (path === "/compare/decisions/preview" && init?.method === "POST") {
      return toResponse(() => backend.previewDecisions(pair, { decision, filters, change_ids: pair.change_ids, overwrite: pair.overwrite }));
    }
    if (path === "/compare/decisions" && init?.method === "PUT") return toResponse(() => backend.setDecisions(pair, decisions, pair));
    if (path === "/compare/decisions/bulk" && init?.method === "POST") return toResponse(() => backend.setDecisionsByFilter(pair, decision, filters, pair));
    if (path === "/compare/apply" && init?.method === "POST") {
      if (applyGate) await applyGate;
      return failApply ? json({ detail: failApply }, 409) : toResponse(() => backend.createPullRequest(pair, title));
    }
    throw new Error(`Unexpected request: ${url.pathname}`);
  }));
}

function renderPage() {
  const tree = () => (
    <QueryClientProvider client={client}>
      <TooltipProvider><ComparePage /></TooltipProvider>
    </QueryClientProvider>
  );
  const view = render(tree());
  rerenderPage = () => view.rerender(tree());
  return view;
}

async function loaded() {
  await screen.findByRole("heading", { name: /changes across .* entities/ });
}

function count() {
  return screen.getByTestId("review-count").textContent;
}

beforeEach(() => {
  navigation.demo = false;
  navigation.account = "reviewer";
  navigation.authLoading = false;
  reviewRole = "editor";
  navigation.search = `?base=${COMPARE_DEMO_BASE}&head=${encodeURIComponent(COMPARE_DEMO_HEAD)}`;
  navigation.push.mockReset().mockImplementation((href: string) => {
    navigation.search = new URL(href, "https://example.org").search;
    rerenderPage?.();
  });
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  backend = createFixtureBackend({ items: buildDemoItems() });
  failCompare = undefined;
  maxApiPageSize = undefined;
  failApply = undefined;
  applyGate = undefined;
  stubApi();
});

afterEach(() => {
  cleanup();
  client.clear();
  vi.unstubAllGlobals();
});

describe("Compare page", () => {
  it("asks for refs when the link has none and defaults the base to the default branch", async () => {
    navigation.search = "";
    renderPage();
    expect(await screen.findByText("Choose a base and a head to compare")).toBeTruthy();
    await waitFor(() => expect((screen.getByLabelText("Base (original)") as HTMLSelectElement).value).toBe(COMPARE_DEMO_BASE));
    expect((screen.getByLabelText("Head (draft)") as HTMLSelectElement).value).toBe("");
  });

  it("shows real RDF values and omits fixture-only revision controls on a live project", async () => {
    renderPage();
    await loaded();
    expect(screen.getByText("Arrendamiento")).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: /^Select for AI revision:/ })).toBeNull();
  });

  it.each(["anonymous", "viewer"])("shows read-only changes to a %s without issuing decision writes", async (identity) => {
    navigation.account = identity === "anonymous" ? null : identity;
    reviewRole = "viewer";
    renderPage();
    await loaded();
    expect(await screen.findByText(/Only project editors/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Accept: / })).toBeNull();
    expect(screen.queryByRole("button", { name: /Create pull request/ })).toBeNull();
    expect(vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === "PUT" || init?.method === "POST")).toBe(false);
  });

  it("does not issue anonymous ref or compare reads while authentication resolves", async () => {
    navigation.account = null;
    navigation.authLoading = true;
    renderPage();
    await screen.findByText(/Loading branches/);
    expect(vi.mocked(fetch).mock.calls.map(([url]) => String(url))).not.toEqual(expect.arrayContaining([expect.stringMatching(/\/(branches|compare)(\?|$)/)]));
    navigation.authLoading = false;
    navigation.account = "reviewer";
    rerenderPage();
    await loaded();
    const [url, init] = vi.mocked(fetch).mock.calls.find(([url]) => String(url).includes("/compare?"))!;
    expect(url).toBeTruthy();
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer test-bearer");
  });

  it("explains that a branch cannot be compared with itself", async () => {
    navigation.search = `?base=main&head=main`;
    renderPage();
    expect(await screen.findByText("Base and head are the same branch")).toBeTruthy();
  });

  it("shows a digest, groups rows by entity, and keeps filters in the URL", async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    expect(screen.getByRole("heading", { name: "Lease", level: 3 })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Language" })).toBeTruthy();

    await user.click(within(screen.getByRole("group", { name: "Language" })).getByRole("button", { name: /Spanish \(es\)/ }));
    expect(navigation.search).toContain("language=es");
    await waitFor(() => expect(screen.getByRole("button", { name: /Spanish \(es\)/ }).getAttribute("aria-pressed")).toBe("true"));
    await waitFor(() => expect(screen.queryByText("Bail")).toBeNull());
    expect(screen.getByText("Arrendamiento")).toBeTruthy();
  });

  it("lets reviewers apply the API's OWL property types as entity filters", async () => {
    const user = userEvent.setup();
    const items = buildDemoItems().map((item) => item.entity.label === "has party"
      ? { ...item, entity: { ...item.entity, type: "object_property" } }
      : item);
    backend = createFixtureBackend({ items });
    renderPage();
    await loaded();
    await user.click(screen.getByRole("button", { name: "Object properties" }));
    expect(navigation.search).toContain("entity_type=object_property");
    await screen.findByText("1–2 of 2 matching changes");
    const list = screen.getByRole("region", { name: "Changes by entity" });
    expect(within(list).getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)).toEqual(["has party"]);
  });

  it("accepts and rejects single changes, keeps a running count, and undoes", async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    expect(count()).toContain("0 accepted");

    await user.click(screen.getAllByRole("button", { name: /^Accept: Label added, Spanish/ })[0]);
    await waitFor(() => expect(count()).toContain("1 accepted"));
    expect(screen.getAllByRole("button", { name: /^Accept: Label added, Spanish/ })[0].getAttribute("aria-pressed")).toBe("true");

    await user.click(screen.getAllByRole("button", { name: /^Reject: Label added, French/ })[0]);
    await waitFor(() => expect(count()).toContain("1 rejected"));

    await user.click(screen.getByRole("button", { name: /^Undo: rejected/ }));
    await waitFor(() => expect(count()).toContain("0 rejected"));
    expect(count()).toContain("1 accepted");
  });

  it("keeps another reviewer's newer mark when undo is attempted", async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    const accept = screen.getAllByRole("button", { name: /^Accept: / })[0];
    const changeId = accept.closest("li")!.getAttribute("data-change-id")!;
    await user.click(accept);
    await waitFor(() => expect(count()).toContain("1 accepted"));
    const first = await backend.compare({ base: COMPARE_DEMO_BASE, head: COMPARE_DEMO_HEAD });
    await backend.setDecisions(first, [{ change_id: changeId, decision: "rejected", comment: "Reviewed elsewhere" }]);
    await user.click(screen.getByRole("button", { name: /^Undo: accepted/ }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("Decisions changed since this action"));
    expect((await backend.listDecisions(first)).items).toMatchObject([
      { change_id: changeId, decision: "rejected", comment: "Reviewed elsewhere" },
    ]);
    expect(count()).toContain("1 rejected");
  });

  it("checks only the relevant stored mark when undoing a change beyond the first decision page", async () => {
    const user = userEvent.setup();
    backend = createFixtureBackend({
      items: buildLargeItems(101).map((item) => ({ ...item, entity: { ...item.entity, label: item.entity.iri } })),
    });
    const first = await backend.compare({ base: COMPARE_DEMO_BASE, head: COMPARE_DEMO_HEAD, limit: 101 });
    await backend.setDecisionsByFilter(first, "accepted", {});
    const target = first.items.find((item) => item.change_id === "64".padStart(32, "0"))!;
    renderPage();
    await loaded();
    await user.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByText("101–101 of 101 matching changes");
    const row = screen.getByRole("listitem");
    expect(row.getAttribute("data-change-id")).toBe(target.change_id);
    await user.click(within(row).getByRole("button", { name: /^Reject:/ }));
    await waitFor(() => expect(count()).toContain("1 rejected"));
    await user.click(screen.getByRole("button", { name: /^Undo: rejected/ }));
    await waitFor(() => expect(count()).toContain("101 accepted"));
    const read = vi.mocked(fetch).mock.calls.find(([input, init]) =>
      new URL(String(input)).pathname.endsWith("/compare/decisions") && init?.method === "GET");
    const params = new URL(String(read?.[0])).searchParams;
    expect(params.get("limit")).toBe("1");
    expect(params.get("cursor")).toBe("63".padStart(32, "0"));
  });

  it("bulk-accepts every change matching the active filter after confirming, then undoes it", async () => {
    const user = userEvent.setup();
    navigation.search += "&language=es&change_type=label_added";
    renderPage();
    await loaded();
    const spanishLabels = buildDemoItems().filter((item) => item.language === "es" && item.change_type === "label_added").length;

    await user.click(screen.getByRole("button", { name: `Accept matching (${spanishLabels})` }));
    expect(screen.getByRole("group", { name: "Confirm bulk decision" }).textContent).toContain("Spanish, label added");
    await user.click(screen.getByRole("button", { name: `Accept ${spanishLabels} changes` }));
    await waitFor(() => expect(count()).toContain(`${spanishLabels} accepted`));

    await user.click(screen.getByRole("button", { name: /^Undo: accepted/ }));
    await waitFor(() => expect(count()).toContain("0 accepted"));
  });

  it("requires a fresh bulk confirmation when the active filter changes", async () => {
    const user = userEvent.setup();
    navigation.search += "&language=es&change_type=label_added";
    renderPage();
    await loaded();
    await user.click(screen.getByRole("button", { name: "Accept matching (11)" }));
    expect(screen.getByRole("group", { name: "Confirm bulk decision" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /French \(fr\)/ }));
    await screen.findByRole("button", { name: "Accept matching (20)" });
    expect(screen.queryByRole("group", { name: "Confirm bulk decision" })).toBeNull();
    expect(count()).toContain("0 accepted");
  });

  it("returns to the first page after a decision changes the filtered result's offsets", async () => {
    const user = userEvent.setup();
    backend = createFixtureBackend({ items: buildLargeItems(101) });
    navigation.search += "&decision=undecided";
    renderPage();
    await loaded();
    await user.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByText("101–101 of 101 matching changes");
    await user.click(screen.getByRole("button", { name: /^Accept:/ }));
    await screen.findByText("1–100 of 100 matching changes");
    expect(screen.queryByText("No changes match these filters")).toBeNull();
    expect(count()).toContain("1 accepted");
  });

  it("reads the same saved decision after paging, applying a filter, and mounting with a fresh cache", async () => {
    const user = userEvent.setup();
    backend = createFixtureBackend({ items: buildLargeItems(101) });
    const view = renderPage();
    await loaded();
    await user.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByText("101–101 of 101 matching changes");
    const [last] = screen.getAllByRole("listitem");
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    const id = last.getAttribute("data-change-id");
    await user.click(within(last).getByRole("button", { name: /^Accept:/ }));
    await waitFor(() => expect(count()).toContain("1 accepted"));
    await user.click(screen.getByRole("button", { name: "Previous" }));
    await screen.findByText("1–100 of 101 matching changes");
    expect(screen.getAllByRole("listitem")).toHaveLength(100);
    await user.click(screen.getByRole("button", { name: /^Accepted/ }));
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(1));
    expect(screen.getByRole("listitem").getAttribute("data-change-id")).toBe(id);
    view.unmount();
    client.clear();
    client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    renderPage();
    await screen.findByText("1–1 of 1 matching change");
    expect(screen.getByRole("listitem").getAttribute("data-change-id")).toBe(id);
    expect(screen.getByRole("button", { name: /^Accept:/ }).getAttribute("aria-pressed")).toBe("true");
  });

  it("edits a proposed value inline and shows the AI edited origin", async () => {
    const user = userEvent.setup();
    navigation.search += "&language=de";
    renderPage();
    await loaded();
    await user.click(screen.getByRole("button", { name: "Edit proposed value: Label added, German, rdfs:label on Lease" }));
    const field = screen.getByLabelText("Proposed value (German)");
    await user.clear(field);
    await user.type(field, "Mietvertrag über Wohnraum");
    await user.click(screen.getByRole("button", { name: "Save and accept" }));

    const row = await screen.findByRole("listitem", { name: /Label added, German, rdfs:label on Lease/ });
    await waitFor(() => expect(within(row).getByText("Mietvertrag über Wohnraum")).toBeTruthy());
    expect(within(row).getByText("AI edited")).toBeTruthy();
    expect(within(row).getByRole("button", { name: /^Accept:/ }).getAttribute("aria-pressed")).toBe("true");
    expect(count()).toContain("1 accepted");
    expect(within(row).getByRole("button", { name: /Restore AI value/ })).toBeTruthy();
  });

  it("sends selected changes to AI and shows revisions as new proposals in their batch", async () => {
    const user = userEvent.setup();
    navigation.demo = true;
    navigation.search += "&language=es&change_type=label_added";
    renderPage();
    await loaded();
    await user.click(screen.getByRole("checkbox", { name: /Label added, Spanish, rdfs:label on Lease/ }));
    await user.click(screen.getByRole("checkbox", { name: /Label added, Spanish, rdfs:label on Security deposit/ }));
    expect(screen.getByRole("heading", { name: "Ask AI to revise 2 selected changes" })).toBeTruthy();
    await user.type(screen.getByLabelText("Instruction"), "Use the full legal term.");
    await user.click(screen.getByRole("button", { name: "Ask AI to revise" }));

    expect(await screen.findByText("Contrato de arrendamiento")).toBeTruthy();
    expect(screen.getByText("Depósito en garantía")).toBeTruthy();
    expect(screen.getAllByText("Batch revise-1")).toHaveLength(2);
    expect(screen.getAllByText("New")).toHaveLength(2);
    expect(screen.queryByText("Arrendamiento")).toBeNull();
    expect(count()).toContain("0 accepted");
  });

  it("creates a pull request from accepted changes", async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    expect((screen.getByRole("button", { name: /Create pull request from accepted \(0\)/ }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getAllByRole("button", { name: /^Accept: / })[0]);
    await waitFor(() => expect((screen.getByRole("button", { name: /Create pull request from accepted \(1\)/ }) as HTMLButtonElement).disabled).toBe(false));
    await user.click(screen.getByRole("button", { name: /Create pull request from accepted/ }));
    await user.click(screen.getByRole("button", { name: "Create with 1 change" }));
    expect((await screen.findByRole("link", { name: "Open pull request #41" })).getAttribute("href")).toBe("/projects/project-1/pull-requests/41");
  });

  it("moves between rows and decides with the keyboard", async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    const rows = screen.getAllByRole("listitem");
    rows[0].focus();
    await user.keyboard("j");
    expect(document.activeElement).toBe(rows[1]);
    await user.keyboard("a");
    await waitFor(() => expect(count()).toContain("1 accepted"));
    await user.keyboard("u");
    await waitFor(() => expect(count()).toContain("0 accepted"));
  });

  it("keeps row shortcuts off nested controls", async () => {
    const user = userEvent.setup();
    navigation.search += "&language=de";
    renderPage();
    await loaded();
    const row = screen.getByRole("listitem", { name: /Label added, German, rdfs:label on Lease/ });
    const accept = within(row).getByRole("button", { name: /^Accept:/ });
    accept.focus();
    await user.keyboard("{Home}j");
    expect(document.activeElement).toBe(accept);
  });

  it("reopens a canceled keyboard edit with the saved value", async () => {
    const user = userEvent.setup();
    navigation.search += "&language=de";
    renderPage();
    await loaded();
    const row = screen.getByRole("listitem", { name: /Label added, German, rdfs:label on Lease/ });
    act(() => row.focus());
    await user.keyboard("e");
    const editor = screen.getByLabelText("Proposed value (German)");
    expect(document.activeElement).toBe(editor);
    await user.clear(editor);
    await user.type(editor, "Unsaved wording");
    await user.keyboard("{Escape}");
    expect(document.activeElement).toBe(row);
    await user.keyboard("e");
    expect(screen.getByLabelText("Proposed value (German)")).toHaveProperty("value", "Mietvertrag");
    expect(count()).toContain("0 accepted");
  });

  it("gives repeated values of the same property distinct decision control names", async () => {
    const [label] = buildDemoItems();
    backend = createFixtureBackend({ items: [
      label,
      { ...label, change_id: "f".repeat(32), after: { ...label.after!, value: "Acuerdo" } },
    ] });
    renderPage();
    expect(await screen.findByRole("button", { name: /^Accept:.*Contract.*Contrato/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Accept:.*Contract.*Acuerdo/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Reject:.*Contract.*Contrato/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Reject:.*Contract.*Acuerdo/ })).toBeTruthy();
  });

  it("isolates and reveals a long Arabic literal with its RDF language", async () => {
    const user = userEvent.setup();
    const [label] = buildDemoItems();
    const value = "هذا نص عربي طويل. ".repeat(12) + "النهاية report 2026";
    backend = createFixtureBackend({
      items: [{ ...label, language: "ar", after: { kind: "literal", value, language: "ar", datatype: null } }],
    });
    renderPage();
    const disclosure = await screen.findByRole("button", { name: /Show full value/ });
    expect(screen.queryByText(/النهاية report/)).toBeNull();
    await user.click(disclosure);
    const literal = screen.getByText(/النهاية report/);
    expect(literal.closest("bdi")).toHaveProperty("dir", "auto");
    expect(literal.closest("bdi")).toHaveProperty("lang", "ar");
    expect(screen.getByRole("button", { name: "Show less" }).getAttribute("aria-expanded")).toBe("true");
  });

  it("makes a full RDF IRI available to keyboard users without relying on a tooltip", async () => {
    const user = userEvent.setup();
    const edge = buildDemoItems().find((item) => item.change_type === "edge_added")!;
    backend = createFixtureBackend({ items: [edge] });
    renderPage();
    const disclosure = await screen.findByRole("button", { name: "Show full IRI" });
    disclosure.focus();
    await user.keyboard("{Enter}");
    expect(screen.getByText(edge.after!.value)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Show short IRI" })).toBe(document.activeElement);
  });

  it("warns when the draft head moved and reloads on request", async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    const loadedPage = await backend.compare({ base: COMPARE_DEMO_BASE, head: COMPARE_DEMO_HEAD });
    const lease = loadedPage.items.find((item) => item.entity.label === "Lease" && item.language === "es")!;
    await backend.requestRevision!(
      { base: loadedPage.base, head: loadedPage.head, base_sha: loadedPage.base_sha, head_sha: loadedPage.head_sha },
      [lease.change_id], "Elsewhere",
    );
    await user.click(screen.getAllByRole("button", { name: /^Accept: / })[0]);
    expect((await screen.findByRole("alert")).textContent).toContain("The compared refs changed since you loaded them");
    await user.click(screen.getByRole("button", { name: "Reload" }));
    expect(await screen.findByText("Contrato de arrendamiento")).toBeTruthy();
  });

  it("restarts at page one when the next page cursor belongs to a moved ref", async () => {
    const user = userEvent.setup();
    backend = createFixtureBackend({ items: buildLargeItems(201) });
    renderPage();
    await loaded();
    const first = await backend.compare({ base: COMPARE_DEMO_BASE, head: COMPARE_DEMO_HEAD });
    const target = first.items.find((item) => item.after?.kind === "literal")!;
    await backend.requestRevision!(first, [target.change_id], "Elsewhere");
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("The compared refs moved since the first page"));
    await user.click(screen.getByRole("button", { name: "Reload" }));
    await screen.findByText("1–100 of 201 matching changes");
    expect(screen.getByRole("button", { name: "Previous" })).toHaveProperty("disabled", true);
  });

  it("identifies a membership conflict when another reviewer changes a filtered page", async () => {
    const user = userEvent.setup();
    backend = createFixtureBackend({ items: buildLargeItems(201) });
    navigation.search += "&decision=undecided";
    renderPage();
    await loaded();
    const first = await backend.compare({ base: COMPARE_DEMO_BASE, head: COMPARE_DEMO_HEAD });
    await backend.setDecisions(first, [{ change_id: first.items[0].change_id, decision: "accepted" }]);
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("The matching changes shifted"));
    await user.click(screen.getByRole("button", { name: "Reload" }));
    await screen.findByText("1–100 of 200 matching changes");
  });

  it("keeps an acceptance out of the pull request after its added class changes, until the reviewer renews it", async () => {
    const user = userEvent.setup();
    const first = await backend.compare({ base: COMPARE_DEMO_BASE, head: COMPARE_DEMO_HEAD, limit: 500 });
    const added = first.items.filter((item) => item.entity.label === "Rent escalation clause");
    const contract = first.items.find((item) => item.entity.label === "Contract" && item.language === "es")!;
    const parent = added.find((item) => item.change_type === "parent_added")!;
    // Accepting the parent link accepts the added class it depends on.
    await backend.setDecisions(first, [{ change_id: contract.change_id, decision: "accepted" }, { change_id: parent.change_id, decision: "accepted" }]);
    // Another editor rewords the added class on the head, so the parent link's acceptance no longer describes it.
    (backend as FixtureBackend).editHead(added.find((item) => item.change_type === "label_added" && item.language === "en")!.change_id, "Rent review clause");
    renderPage();
    await loaded();
    const row = screen.getByRole("listitem", { name: /Parent added, rdfs:subClassOf on Rent escalation clause/ });
    expect(within(row).getByText("Needs review")).toBeTruthy();
    // The API leaves a stale acceptance out of the accepted count, so the button already says 2.
    await user.click(screen.getByRole("button", { name: /Create pull request from accepted \(2\)/ }));
    await user.click(screen.getByRole("button", { name: "Create with 2 changes" }));
    expect(await screen.findByRole("link", { name: "Open pull request #41" })).toBeTruthy();
    expect(screen.getByText(/holds 2 accepted changes/)).toBeTruthy();
    expect(screen.getByText("1 acceptance stayed out and needs renewal.")).toBeTruthy();
    const paths = vi.mocked(fetch).mock.calls.map(([url]) => new URL(String(url)).pathname);
    expect(paths).not.toContain("/api/v1/projects/project-1/compare/decisions");
    await user.click(within(row).getByRole("button", { name: /^Accept:/ }));
    await waitFor(() => expect(within(row).queryByText("Needs review")).toBeNull());
    expect((await backend.createPullRequest(await backend.compare({ base: COMPARE_DEMO_BASE, head: COMPARE_DEMO_HEAD }))).applied).toBe(3);
  });

  it("clears decisions with a counted overwrite taken from the preview", async () => {
    const user = userEvent.setup();
    navigation.search += "&language=es&change_type=label_added";
    const first = await backend.compare({ base: COMPARE_DEMO_BASE, head: COMPARE_DEMO_HEAD, language: ["es"], limit: 3 });
    await backend.setDecisions(first, first.items.map(({ change_id }, index) => ({ change_id, decision: index ? "accepted" : "rejected" })));
    renderPage();
    await loaded();
    await user.click(screen.getByRole("button", { name: "Clear decisions" }));
    await user.click(screen.getByRole("button", { name: "Clear decisions on 11 changes" }));
    await waitFor(() => expect(count()).toContain("0 accepted"));
    expect(count()).toContain("0 rejected");
    const calls = vi.mocked(fetch).mock.calls.map(([url, init]) => [new URL(String(url)).pathname.split("/compare/")[1], init?.body ? JSON.parse(String(init.body)) : undefined]);
    const preview = calls.findIndex(([path]) => path === "decisions/preview");
    const write = calls.findIndex(([path]) => path === "decisions/bulk");
    expect(preview).toBeGreaterThan(-1);
    expect(write).toBeGreaterThan(preview);
    expect(calls[write][1]).toMatchObject({ decision: "pending", overwrite: true, expected_count: 3, filters: { language: ["es"], decision: ["accepted", "rejected"] } });
  });

  it("does not show an earlier pair's pull request when apply finishes after navigating to another draft", async () => {
    const user = userEvent.setup();
    let finish!: () => void;
    applyGate = new Promise<void>((resolve) => { finish = resolve; });
    renderPage();
    await loaded();
    await user.click(screen.getAllByRole("button", { name: /^Accept: / })[0]);
    await waitFor(() => expect(count()).toContain("1 accepted"));
    await user.click(screen.getByRole("button", { name: /Create pull request from accepted/ }));
    await user.click(screen.getByRole("button", { name: "Create with 1 change" }));
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).endsWith("/compare/apply"))).toBe(true));
    try {
      await user.selectOptions(screen.getByLabelText("Head (draft)"), alternateHead);
      await waitFor(() => expect(count()).toContain("0 accepted"));
    } finally {
      const mockedFetch = vi.mocked(fetch);
      const requestIndex = mockedFetch.mock.calls.findIndex(([url]) => String(url).endsWith("/compare/apply"));
      await act(async () => {
        finish();
        await mockedFetch.mock.results[requestIndex].value;
      });
    }
    expect(await screen.findByRole("button", { name: /Create pull request from accepted \(0\)/ })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Open pull request #41" })).toBeNull();
  });

  it("shows an apply conflict as a PR error without calling it a moved ref", async () => {
    const user = userEvent.setup();
    failApply = "The accepted changes cannot be serialized together.";
    renderPage();
    await loaded();
    await user.click(screen.getAllByRole("button", { name: /^Accept: / })[0]);
    await waitFor(() => expect(count()).toContain("1 accepted"));
    await user.click(screen.getByRole("button", { name: /Create pull request from accepted/ }));
    await user.click(screen.getByRole("button", { name: "Create with 1 change" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining(failApply));
    expect(screen.queryByRole("button", { name: "Reload" })).toBeNull();
  });

  it("recovers from an oversized response with smaller cursor pages", async () => {
    const user = userEvent.setup();
    backend = createFixtureBackend({ items: buildLargeItems(101) });
    maxApiPageSize = 50;
    renderPage();
    expect(await screen.findByText(/The compare response exceeds 8 MiB/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Try smaller page" }));
    await screen.findByText("1–50 of 101 matching changes");
    expect(screen.getAllByRole("listitem")).toHaveLength(50);
    await user.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByText("51–100 of 101 matching changes");
    expect(screen.getByText("Page 2 of 3")).toBeTruthy();
  });

  it("still applies bulk decisions when the optional undo snapshot exceeds the response cap", async () => {
    const user = userEvent.setup();
    backend = createFixtureBackend({ items: buildLargeItems(101) });
    maxApiPageSize = 100;
    renderPage();
    await loaded();
    await user.click(screen.getByRole("button", { name: "Accept all (101)" }));
    await user.click(screen.getByRole("button", { name: "Accept 101 changes" }));
    await waitFor(() => expect(count()).toContain("101 accepted"));
    expect(await screen.findByText(/Undo is unavailable for this batch/)).toBeTruthy();
  });

  it("explains a failed background refresh and lets the reviewer retry", async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    failCompare = 403;
    await act(async () => { await client.invalidateQueries({ queryKey: ["compare", "project-1", "account:reviewer", "diff"] }); });
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("Could not refresh changes"));
    expect(screen.getAllByRole("button", { name: /^Accept:/ })[0]).toHaveProperty("disabled", true);
    failCompare = undefined;
    await user.click(screen.getByRole("button", { name: "Retry refresh" }));
    await waitFor(() => expect(screen.getAllByRole("button", { name: /^Accept:/ })[0]).toHaveProperty("disabled", false));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("explains an API release that has no compare route", async () => {
    failCompare = 404;
    renderPage();
    expect(await screen.findByText("Compare is not available on this server")).toBeTruthy();
    expect(screen.getByText("This server runs an API release without Compare. Update the API, then retry.")).toBeTruthy();
    expect(screen.queryByText("These branches could not be compared")).toBeNull();
    // Review in Tree and Review in Graph read the same missing routes, so the page withholds them.
    expect(screen.queryByRole("navigation", { name: "Review views" })).toBeNull();
  });

  it("shows an error with retry, and an empty state when filters match nothing", async () => {
    const user = userEvent.setup();
    failCompare = 403;
    renderPage();
    expect(await screen.findByText("Failed to load changes")).toBeTruthy();
    failCompare = undefined;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await loaded();

    await user.click(screen.getByRole("button", { name: /^Rejected/ }));
    expect(await screen.findByText("No changes match these filters")).toBeTruthy();
  });
});
