import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFixtureBackend } from "@/lib/compare/fixtureBackend";
import { COMPARE_DEMO_BASE, COMPARE_DEMO_HEAD, buildDemoHierarchy, buildDemoItems } from "@/lib/compare/fixtures";
import { ToastProvider } from "@/lib/context/ToastContext";
import { useEditorModeStore } from "@/lib/stores/editorModeStore";
import { useSelectionStore } from "@/lib/stores/selectionStore";

const boundary = vi.hoisted(() => ({
  session: { data: null as null | { accessToken: string; user: { email: string } }, status: "unauthenticated" },
  replace: vi.fn(), push: vi.fn(),
  search: new URLSearchParams(),
  backend: undefined as unknown,
}));
vi.mock("next-auth/react", () => ({ useSession: () => boundary.session, signIn: vi.fn(), signOut: vi.fn() }));
vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "route-project" }),
  useSearchParams: () => boundary.search,
  usePathname: () => "/projects/route-project/editor",
  useRouter: () => ({ replace: boundary.replace, push: boundary.push }),
}));
vi.mock("@monaco-editor/react", () => ({ loader: { config: vi.fn() }, default: () => <textarea aria-label="Turtle source boundary" /> }));
// Review reads the in-memory backend; every other request goes through the HTTP boundary below.
vi.mock("@/lib/hooks/useCompare", async (original) => ({
  ...(await original<typeof import("@/lib/hooks/useCompare")>()),
  useCompareBackend: () => boundary.backend,
}));
import EditorPage from "@/app/projects/[id]/editor/page";

// The page, the review provider, the bar, the shortcut registry, and the review
// session are real. HTTP, sockets, workers, Monaco, and the framework session
// and router are replaced at their boundaries.
let role: string;
let client: QueryClient;
let unexpected: string[];
let preferences: unknown[];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const lease = { iri: "https://folio.example/Lease", label: "Lease", child_count: 0 };

function mount(search: Record<string, string>) {
  boundary.search = new URLSearchParams(search);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={client}><ToastProvider><EditorPage /></ToastProvider></QueryClientProvider>);
}
const review = { branch: COMPARE_DEMO_HEAD, review: "1", base: COMPARE_DEMO_BASE, head: COMPARE_DEMO_HEAD };
const replaced = () => boundary.replace.mock.calls.map(([href]) => String(href));

beforeEach(() => {
  vi.clearAllMocks();
  useSelectionStore.getState().clear();
  window.sessionStorage.clear();
  window.localStorage.clear();
  vi.stubEnv("NEXT_PUBLIC_AUTH_MODE", "required");
  vi.stubEnv("NEXT_PUBLIC_ZITADEL_CONFIGURED", "false");
  boundary.session = { data: { accessToken: "route-fixture-token", user: { email: "reviewer@example.test" } }, status: "authenticated" };
  boundary.backend = createFixtureBackend({ items: buildDemoItems(), hierarchy: buildDemoHierarchy() });
  role = "owner";
  useEditorModeStore.getState().setEditorMode("standard");
  unexpected = [];
  preferences = [];
  vi.stubGlobal("WebSocket", class { close() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("Worker", class { postMessage() {} terminate() {} });
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith("/branch-preference")) {
      preferences.push(init?.body ? JSON.parse(String(init.body)) : new URL(String(input)).search);
      return json({});
    }
    if (path === "/api/v1/projects/route-project") {
      return json({ id: "route-project", name: "Route ontology", source_file_path: "ontology.ttl", user_role: role, is_public: false });
    }
    if (path.endsWith("/suggestions/capabilities")) return json({ tier: "reviewer", can_mint_entities: true, accepted_count: 0, promotion_threshold: 3 });
    if (path.endsWith("/ontology/tree")) return json({ nodes: [lease], total_classes: 1 });
    if (path.includes("/ontology/classes/")) {
      return json({
        iri: lease.iri, labels: [{ value: lease.label, lang: "en" }], comments: [], parent_iris: [], parent_labels: {},
        equivalent_iris: [], disjoint_iris: [], child_count: 0, instance_count: 0, deprecated: false, is_defined: true, annotations: [],
      });
    }
    if (path.endsWith("/pull-requests")) return json({ items: [], total: 0 });
    if (path.endsWith("/lint/status")) return json(null);
    if (path.endsWith("/llm/status")) return json({ configured: false });
    if (path === "/api/v1/pr-party/me") return json({ is_reviewer: false });
    if (path.endsWith("/suggestions/pending")) return json({ items: [] });
    if (path.endsWith("/branches")) {
      return json({
        items: [{ name: COMPARE_DEMO_BASE, is_current: true }, { name: COMPARE_DEMO_HEAD, is_current: false }],
        current_branch: COMPARE_DEMO_BASE, default_branch: COMPARE_DEMO_BASE,
      });
    }
    if (path.endsWith("/normalization/status")) return json({ needs_normalization: false });
    if (path.endsWith("/revisions/file")) return json({ content: "", revision: "head-commit", filename: "ontology.ttl" });
    if (path.endsWith("/remote-sync")) return json({ enabled: false });
    if (path.endsWith("/translation/config")) return json({ enabled: false, source_language: "en", language_tags: [] });
    if (path.endsWith("/translation/palette")) return json({ languages: [] });
    if (path.endsWith("/translation/state") || path.endsWith("/translation/entity-state")) return json({ items: [] });
    if (path.endsWith("/ancestors")) return json({ nodes: [], total_classes: 0 });
    if (path.endsWith("/lint/issues")) return json({ items: [], total: 0 });
    if (path.endsWith("/analytics/changed-entities")) return json({ truncated: false, items: [] });
    if (path.endsWith("/references") || path.endsWith("/history")) return json({ groups: [], events: [], total: 0 });
    if (path.endsWith("/similar")) return json([]);
    unexpected.push(path);
    return json({ detail: "Unexpected test request" }, 404);
  }));
});
afterEach(() => {
  cleanup();
  useSelectionStore.getState().clear();
  client?.clear();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  expect(unexpected).toEqual([]);
});

describe("Editor page in review mode", () => {
  it("keeps the review bar out of ordinary editing", async () => {
    mount({ branch: COMPARE_DEMO_BASE });
    await screen.findByRole("heading", { name: "Route ontology" });
    expect(screen.queryByTestId("review-bar")).toBeNull();
    fireEvent.keyDown(document.body, { key: "j" });
    expect(replaced().some((href) => href.includes("change="))).toBe(false);
  });

  it("shows the bar above the tree and moves to the next change with J", async () => {
    mount(review);
    const bar = await screen.findByRole("region", { name: "Review" });
    await waitFor(() => expect(within(bar).getByTestId("review-progress").textContent).toContain("0 of 46 decided"));
    expect(within(bar).getByRole("button", { name: /Accept shown/ })).toBeTruthy();
    fireEvent.keyDown(document.body, { key: "j" });
    await waitFor(() => expect(replaced().some((href) => new URLSearchParams(href.split("?")[1]).has("change"))).toBe(true));
    const moved = replaced().find((href) => href.includes("change="))!;
    expect(new URLSearchParams(moved.split("?")[1]).get("review")).toBe("1");
  });

  it("ignores review keys while the reviewer types in a field", async () => {
    mount(review);
    await screen.findByRole("region", { name: "Review" });
    const field = document.createElement("input");
    document.body.append(field);
    field.focus();
    fireEvent.keyDown(field, { key: "j" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(replaced().some((href) => href.includes("change="))).toBe(false);
    field.remove();
  });

  it("switches the editor to the draft on entry and names the branch to restore", async () => {
    mount({ ...review, branch: COMPARE_DEMO_BASE });
    await screen.findByRole("region", { name: "Review" });
    await waitFor(() => expect(replaced().some((href) => new URLSearchParams(href.split("?")[1]).get("branch") === COMPARE_DEMO_HEAD)).toBe(true));
    expect(window.sessionStorage.getItem("ontokit:review:prior-branch:route-project")).toBe(COMPARE_DEMO_BASE);
    // The branch selector follows the editor to the draft, and the member's saved branch stays as it was.
    await screen.findByRole("button", { name: new RegExp(COMPARE_DEMO_HEAD.replace(/[/-]/g, "\\$&")) });
    expect(JSON.stringify(preferences)).not.toContain(encodeURIComponent(COMPARE_DEMO_HEAD));
    expect(window.sessionStorage.getItem("ontokit:branch:route-project")).not.toBe(COMPARE_DEMO_HEAD);
  });

  it("lets a read-only member stay and read, with no decision controls", async () => {
    role = "viewer";
    mount(review);
    const bar = await screen.findByRole("region", { name: "Review" });
    await waitFor(() => expect(within(bar).getByTestId("review-progress").textContent).toContain("0 of 46 decided"));
    expect(within(bar).queryByRole("button", { name: /Accept shown/ })).toBeNull();
    expect(within(bar).queryByRole("button", { name: /pull request/ })).toBeNull();
    expect(replaced()).not.toContain("/projects/route-project");
  });
});
