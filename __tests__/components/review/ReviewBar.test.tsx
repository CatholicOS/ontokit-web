import { useCallback, useState, useSyncExternalStore } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReviewBar } from "@/components/review/ReviewBar";
import { ReviewModeProvider, exitBranch, useReviewMode, type ReviewActions } from "@/components/review/ReviewModeProvider";
import { createFixtureBackend, type FixtureBackend } from "@/lib/compare/fixtureBackend";
import { COMPARE_DEMO_BASE, COMPARE_DEMO_HEAD, buildDemoHierarchy, buildDemoItems } from "@/lib/compare/fixtures";
import { reviewHref } from "@/lib/review/reviewUrl";
import { useDraftStore } from "@/lib/stores/draftStore";

// The provider, the bar, the shared review session, and the fixture backend are
// real. Only the framework router is replaced, with one that keeps a URL.
const nav = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const state = { search: "", pushed: [] as string[] };
  // Like the real router, the URL changes a moment after the call, not during it.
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
  useRouter: () => ({ replace: nav.go, push: (href: string) => { nav.state.pushed.push(href); } }),
  useSearchParams: () => {
    const search = useSyncExternalStore(
      (listener) => { nav.listeners.add(listener); return () => nav.listeners.delete(listener); },
      () => nav.state.search,
    );
    return new URLSearchParams(search);
  },
}));
const branches = vi.hoisted(() => ({ defaultBranch: undefined as string | undefined }));
vi.mock("@/lib/context/BranchContext", () => ({ useDefaultBranch: () => branches.defaultBranch }));
vi.mock("@/lib/hooks/useCompare", async (original) => ({
  ...(await original<typeof import("@/lib/hooks/useCompare")>()),
  useCompareBackend: () => held.backend,
}));

const pair = { base: COMPARE_DEMO_BASE, head: COMPARE_DEMO_HEAD };
let fixture: FixtureBackend;
let client: QueryClient;
let switched: string[];
let navigated: string[];
const actions: { current: ReviewActions | null } = { current: null };

function Probe() {
  const review = useReviewMode();
  return <output data-testid="current">{review?.current?.change_id ?? ""}</output>;
}

function Harness({ projectId, role, branch }: { projectId: string; role?: string; branch: string }) {
  // The editor follows a switch, as the page does.
  const [active, setActive] = useState(branch);
  const onSwitch = useCallback((name: string) => { switched.push(name); setActive(name); }, []);
  const onNavigate = useCallback((iri: string) => { navigated.push(iri); }, []);
  return (
    <ReviewModeProvider
      projectId={projectId}
      accessToken={projectId === "compare-demo" ? undefined : "token"}
      sessionStatus="authenticated"
      userId="reviewer"
      userRole={role}
      activeBranch={active}
      onSwitchBranch={onSwitch}
      onNavigate={onNavigate}
      actionsRef={actions}
    >
      <ReviewBar />
      <Probe />
    </ReviewModeProvider>
  );
}

function open(search: string, { projectId = "compare-demo", role = "owner", branch = "main" } = {}) {
  nav.state.search = search;
  return render(
    <QueryClientProvider client={client}><Harness projectId={projectId} role={role} branch={branch} /></QueryClientProvider>,
  );
}
const reviewSearch = (extra: Parameters<typeof reviewHref>[1] = pair) => reviewHref("compare-demo", { ...pair, ...extra }).split("?")[1];
const params = () => new URLSearchParams(nav.state.search);
const progress = () => screen.getByTestId("review-progress").textContent;

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  fixture = createFixtureBackend({ items: buildDemoItems(), hierarchy: buildDemoHierarchy() });
  held.backend = fixture;
  switched = [];
  navigated = [];
  branches.defaultBranch = undefined;
  nav.state.search = "";
  nav.state.pushed = [];
  window.localStorage.clear();
  window.sessionStorage.clear();
  useDraftStore.setState({ drafts: {} });
});

afterEach(() => {
  cleanup();
  client.clear();
});

describe("review bar", () => {
  it("stays out of the editor until the URL turns review on", () => {
    open("branch=main");
    expect(screen.queryByTestId("review-bar")).toBeNull();
    expect(actions.current).toBeNull();
  });

  it("shows whole-comparison progress, the pair, and every view", async () => {
    open(reviewSearch());
    const bar = await screen.findByRole("region", { name: "Review" });
    await waitFor(() => expect(progress()).toContain("0 of 46 decided"));
    expect(within(bar).getByText(COMPARE_DEMO_HEAD)).toBeTruthy();
    const views = within(bar).getByRole("group", { name: "Review view" });
    expect(within(views).getByRole("button", { name: "Tree" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(views).getByRole("button", { name: "Graph" }).getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByTestId("review-shown").textContent).toBe("All 46 changes shown");
  });

  it("switches the editor to the draft on entry and restores the branch on Exit", async () => {
    open(`branch=main&${reviewSearch()}`);
    await waitFor(() => expect(switched).toEqual([COMPARE_DEMO_HEAD]));
    expect(params().get("branch")).toBe(COMPARE_DEMO_HEAD);
    fireEvent.click(await screen.findByRole("button", { name: "Exit review" }));
    await waitFor(() => expect(screen.queryByTestId("review-bar")).toBeNull());
    expect(switched).toEqual([COMPARE_DEMO_HEAD, "main"]);
    expect(params().get("branch")).toBe("main");
    expect([...params().keys()]).toEqual(["branch"]);
  });

  it("lands on the default branch when Exit follows a copied link that opened on the draft", async () => {
    branches.defaultBranch = "main";
    // A copied review link already carries the draft as its branch, so entry switches nothing.
    open(`branch=${encodeURIComponent(COMPARE_DEMO_HEAD)}&${reviewSearch()}`, { branch: COMPARE_DEMO_HEAD });
    fireEvent.click(await screen.findByRole("button", { name: "Exit review" }));
    await waitFor(() => expect(screen.queryByTestId("review-bar")).toBeNull());
    expect(switched).toEqual(["main"]);
    expect(params().get("branch")).toBe("main");
    expect([...params().keys()]).toEqual(["branch"]);
    expect(window.sessionStorage.getItem("ontokit:review:prior-branch:compare-demo")).toBeNull();
  });

  it("restores the branch the reviewer came from, not the default, when it is known", async () => {
    branches.defaultBranch = "main";
    window.sessionStorage.setItem("ontokit:review:prior-branch:compare-demo", "feature/terms");
    open(`branch=${encodeURIComponent(COMPARE_DEMO_HEAD)}&${reviewSearch()}`, { branch: COMPARE_DEMO_HEAD });
    fireEvent.click(await screen.findByRole("button", { name: "Exit review" }));
    await waitFor(() => expect(screen.queryByTestId("review-bar")).toBeNull());
    expect(switched).toEqual(["feature/terms"]);
    expect(params().get("branch")).toBe("feature/terms");
  });

  it("stays put on Exit from a copied link until the default branch is known", async () => {
    open(`branch=${encodeURIComponent(COMPARE_DEMO_HEAD)}&${reviewSearch()}`, { branch: COMPARE_DEMO_HEAD });
    fireEvent.click(await screen.findByRole("button", { name: "Exit review" }));
    await waitFor(() => expect(screen.queryByTestId("review-bar")).toBeNull());
    expect(switched).toEqual([]);
    expect(params().get("branch")).toBe(COMPARE_DEMO_HEAD);
  });

  it("picks the Exit branch: the prior branch, else the default when the editor sits on the draft", () => {
    const head = COMPARE_DEMO_HEAD;
    expect(exitBranch({ prior: "feature/terms", activeBranch: head, head, defaultBranch: "main" })).toBe("feature/terms");
    expect(exitBranch({ prior: undefined, activeBranch: head, head, defaultBranch: "main" })).toBe("main");
    expect(exitBranch({ prior: undefined, activeBranch: head, head, defaultBranch: undefined })).toBeUndefined();
    // Entry was held (unsaved drafts): the editor never left its branch, so Exit moves nothing.
    expect(exitBranch({ prior: undefined, activeBranch: "feature/terms", head, defaultBranch: "main" })).toBeUndefined();
    // A draft that is itself the default branch has nowhere else to go.
    expect(exitBranch({ prior: undefined, activeBranch: head, head, defaultBranch: head })).toBeUndefined();
  });

  it("says in the Filters dialog that the Graph dims what the filters exclude", async () => {
    open(reviewSearch({ ...pair, filters: { language: ["es"] } }));
    const bar = await screen.findByRole("region", { name: "Review" });
    fireEvent.click(within(bar).getAllByRole("button", { name: /Filters/ })[0]);
    expect(await screen.findByText("Filters narrow Tree, List, and Previous and Next. Graph draws every change on the classes it shows and dims the changes outside the filters. Bulk actions cover the changes the filters match.")).toBeTruthy();
  });

  it("writes the view to the URL for Graph and hands List to the compare page with the filters", async () => {
    open(reviewSearch({ ...pair, filters: { language: ["es"] } }));
    const views = await screen.findByRole("group", { name: "Review view" });
    fireEvent.click(within(views).getByRole("button", { name: "Graph" }));
    await waitFor(() => expect(params().get("view")).toBe("graph"));
    expect(params().get("language")).toBe("es");
    fireEvent.click(within(views).getByRole("button", { name: "List" }));
    expect(nav.state.pushed).toHaveLength(1);
    expect(nav.state.pushed[0]).toMatch(/^\/projects\/compare-demo\/compare\?/);
    expect(new URLSearchParams(nav.state.pushed[0].split("?")[1]).get("language")).toBe("es");
  });

  it("names the active filters, counts what they show, and removes one from its chip", async () => {
    open(reviewSearch({ ...pair, filters: { language: ["es"] } }));
    await waitFor(() => expect(screen.getByTestId("review-shown").textContent).toContain("11 of 46"));
    fireEvent.click(screen.getByRole("button", { name: /^Remove filter: / }));
    await waitFor(() => expect(screen.getByTestId("review-shown").textContent).toBe("All 46 changes shown"));
    expect(params().has("language")).toBe(false);
  });

  it("moves with J and K through undecided changes, selects each entity, and resumes from the last one", async () => {
    const view = open(reviewSearch());
    await waitFor(() => expect(actions.current).not.toBeNull());
    await act(async () => { actions.current!.next(); });
    await waitFor(() => expect(screen.getByTestId("current").textContent).not.toBe(""));
    const first = screen.getByTestId("current").textContent!;
    expect(params().get("change")).toBe(first);
    expect(navigated).toHaveLength(1);
    await act(async () => { actions.current!.next(); });
    await waitFor(() => expect(screen.getByTestId("current").textContent).not.toBe(first));
    const second = screen.getByTestId("current").textContent!;
    await act(async () => { actions.current!.previous(); });
    await waitFor(() => expect(screen.getByTestId("current").textContent).toBe(first));

    // A later visit with no change in the URL picks up where the reviewer stopped.
    view.unmount();
    open(reviewSearch());
    await waitFor(() => expect(params().get("change")).toBe(first));
    expect(second).not.toBe(first);
  });

  it("starts from the first undecided change when the URL names a change the draft no longer holds", async () => {
    open(reviewSearch({ ...pair, change: "0".repeat(32) }));
    await waitFor(() => expect(actions.current).not.toBeNull());
    const first = (await fixture.next(pair)).change!.change_id;
    await act(async () => { actions.current!.next(); });
    await waitFor(() => expect(screen.getByTestId("current").textContent).toBe(first));
    expect(params().get("change")).toBe(first);
  });

  it("accepts the current change from the keyboard and counts it", async () => {
    open(reviewSearch());
    await waitFor(() => expect(actions.current).not.toBeNull());
    await act(async () => { actions.current!.accept(); });
    await waitFor(() => expect(progress()).toContain("0 of 46 decided"));
    await act(async () => { actions.current!.next(); });
    await waitFor(() => expect(screen.getByTestId("current").textContent).not.toBe(""));
    await act(async () => { actions.current!.accept(); });
    await waitFor(() => expect(progress()).not.toContain("0 of 46 decided"));
    const marks = await fixture.compare({ ...pair, limit: 500 });
    expect(marks.items.filter((item) => item.decision?.decision === "accepted").length).toBeGreaterThan(0);
  });

  it("lets a viewer read and move but not decide", async () => {
    open(reviewSearch(), { projectId: "project-1", role: "viewer", branch: COMPARE_DEMO_HEAD });
    await waitFor(() => expect(progress()).toContain("0 of 46 decided"));
    expect(screen.queryByRole("button", { name: /Accept shown/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /pull request/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Next/ })).toBeTruthy();
    await act(async () => { actions.current!.next(); });
    await waitFor(() => expect(screen.getByTestId("current").textContent).not.toBe(""));
    await act(async () => { actions.current!.accept(); });
    const after = await fixture.compare({ ...pair, limit: 500 });
    expect(after.items.every((item) => !item.decision)).toBe(true);
  });

  it("accepts everything shown after a counted confirmation", async () => {
    open(reviewSearch({ ...pair, filters: { language: ["es"] } }));
    await waitFor(() => expect(screen.getByTestId("review-shown").textContent).toContain("11 of 46"));
    fireEvent.click(screen.getAllByRole("button", { name: /Accept shown/ })[0]);
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /^Accept/ }));
    await waitFor(() => expect(progress()).toContain("11 of 46 decided"));
  });

  it("holds entry while the draft branch has unsaved editor drafts", async () => {
    useDraftStore.getState().setDraft(`compare-demo:${COMPARE_DEMO_HEAD}:https://example.test/Draft`, { updatedAt: 1 } as never);
    open(`branch=main&${reviewSearch()}`);
    const dialog = await screen.findByRole("dialog", { name: "Save or discard your drafts first" });
    expect(switched).toEqual([]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Discard 1 draft" }));
    await waitFor(() => expect(switched).toEqual([COMPARE_DEMO_HEAD]));
  });
});
