import { memo, useMemo, useState, useSyncExternalStore } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReviewModeProvider, useReviewMode } from "@/components/review/ReviewModeProvider";
import { createFixtureBackend, type FixtureBackend } from "@/lib/compare/fixtureBackend";
import { COMPARE_DEMO_BASE, COMPARE_DEMO_HEAD, buildDemoHierarchy, buildDemoItems } from "@/lib/compare/fixtures";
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
  // Next's router keeps one identity across renders; the mock must too.
  const router = { replace: go, push: go };
  return { listeners, state, go, router };
});
const held = vi.hoisted(() => ({ backend: undefined as unknown }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/projects/compare-demo/editor",
  useRouter: () => nav.router,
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

const pair = { base: COMPARE_DEMO_BASE, head: COMPARE_DEMO_HEAD };
let fixture: FixtureBackend;
let client: QueryClient;
const rendered = vi.fn();

const noop = () => {};

/** Stands for a tree row: it reads the review context and nothing else. */
const Row = memo(function Row() {
  const review = useReviewMode();
  rendered();
  return (
    <>
      <output data-testid="row">{review ? "reviewing" : "plain"}</output>
      <output data-testid="current">{review?.current?.change_id ?? ""}</output>
      <output data-testid="url-change">{review?.state.change ?? ""}</output>
      <button type="button" onClick={() => review?.step("next")}>step next</button>
    </>
  );
});

function Harness() {
  const [tick, setTick] = useState(0);
  // The child element is fixed, so only a changed context value can re-render the row.
  const child = useMemo(() => <Row />, []);
  return (
    <ReviewModeProvider
      projectId="compare-demo" sessionStatus="authenticated" userId="reviewer" userRole="owner"
      activeBranch={COMPARE_DEMO_HEAD} onSwitchBranch={noop} onNavigate={noop}
    >
      <output data-testid="tick">{tick}</output>
      <button type="button" onClick={() => setTick((count) => count + 1)}>render again</button>
      {child}
    </ReviewModeProvider>
  );
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  fixture = createFixtureBackend({ items: buildDemoItems(), hierarchy: buildDemoHierarchy() });
  held.backend = fixture;
  nav.state.search = reviewHref("compare-demo", pair).split("?")[1];
  rendered.mockClear();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  client.clear();
});

describe("review context identity", () => {
  it("does not re-render consumers when the provider renders again with nothing changed", async () => {
    render(<QueryClientProvider client={client}><Harness /></QueryClientProvider>);
    await waitFor(() => expect(screen.getByTestId("row").textContent).toBe("reviewing"));
    // Let the summary, move, and renewal reads settle before counting.
    await waitFor(() => expect(client.isFetching()).toBe(0));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    const settled = rendered.mock.calls.length;
    for (let step = 1; step <= 3; step += 1) {
      fireEvent.click(screen.getByRole("button", { name: "render again" }));
      expect(screen.getByTestId("tick").textContent).toBe(String(step));
    }
    expect(rendered).toHaveBeenCalledTimes(settled);
  });

  it("takes the current change from the URL, so a hand-edited link drops it at once", async () => {
    render(<QueryClientProvider client={client}><Harness /></QueryClientProvider>);
    await waitFor(() => expect(screen.getByTestId("row").textContent).toBe("reviewing"));
    fireEvent.click(screen.getByRole("button", { name: "step next" }));
    await waitFor(() => expect(screen.getByTestId("current").textContent).not.toBe(""));
    const stepped = screen.getByTestId("current").textContent!;
    await waitFor(() => expect(screen.getByTestId("url-change").textContent).toBe(stepped));

    // Someone edits the address bar to name another change.
    act(() => {
      nav.state.search = new URLSearchParams({ ...Object.fromEntries(new URLSearchParams(nav.state.search)), change: "deadbeefdeadbeef" }).toString();
      nav.listeners.forEach((listener) => listener());
    });
    expect(screen.getByTestId("url-change").textContent).toBe("deadbeefdeadbeef");
    expect(screen.getByTestId("current").textContent).toBe("");

    // Editing it back restores the held change without another read.
    act(() => {
      nav.state.search = new URLSearchParams({ ...Object.fromEntries(new URLSearchParams(nav.state.search)), change: stepped }).toString();
      nav.listeners.forEach((listener) => listener());
    });
    expect(screen.getByTestId("current").textContent).toBe(stepped);
  });
});
