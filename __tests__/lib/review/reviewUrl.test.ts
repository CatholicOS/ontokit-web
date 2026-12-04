import { beforeEach, describe, expect, it } from "vitest";
import {
  clearReviewParams, readResumeChange, readReviewParams, reviewHref, savePriorBranch, takePriorBranch, writeResumeChange, writeReviewParams,
} from "@/lib/review/reviewUrl";

const pair = { base: "main", head: "ai-draft/x" };
const change = "0123456789abcdef0123456789abcdef";

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe("review URL state", () => {
  it("reads review mode, the pair, filters, change, and view", () => {
    const state = readReviewParams(new URLSearchParams(`review=1&base=main&head=ai-draft%2Fx&language=es&decision=needs_renewal&change=${change}&view=graph`));
    expect(state).toMatchObject({ active: true, base: "main", head: "ai-draft/x", change, view: "graph" });
    expect(state.filters.language).toEqual(["es"]);
    expect(state.filters.decision).toEqual(["needs_renewal"]);
  });

  it("stays inactive without both refs and drops junk values", () => {
    expect(readReviewParams(new URLSearchParams("review=1&base=main")).active).toBe(false);
    expect(readReviewParams(new URLSearchParams("base=main&head=x")).active).toBe(false);
    const state = readReviewParams(new URLSearchParams("review=1&base=main&head=x&view=cards&change=<script>&origin=robot"));
    expect(state).toMatchObject({ active: true, view: "tree", change: undefined });
    expect(state.filters.origin).toEqual([]);
  });

  it("merges a patch and keeps the editor's own params", () => {
    const current = new URLSearchParams("classIri=https%3A%2F%2Fexample.org%2FA&branch=main&review=1&base=main&head=x&language=es");
    const next = writeReviewParams(current, { filters: { language: ["es", "fr"], origin: ["ai"] }, change, view: "graph" });
    expect(next.get("classIri")).toBe("https://example.org/A");
    expect(next.getAll("language")).toEqual(["es", "fr"]);
    expect(next.get("origin")).toBe("ai");
    expect(next.get("view")).toBe("graph");
    expect(writeReviewParams(next, { view: "tree", change: null }).has("view")).toBe(false);
    expect(writeReviewParams(next, { view: "tree", change: null }).has("change")).toBe(false);
    expect(current.has("change")).toBe(false);
  });

  it("clears only review keys on exit", () => {
    const next = clearReviewParams(new URLSearchParams(`classIri=a&branch=x&review=1&base=main&head=x&language=es&change=${change}&view=graph`));
    expect(next.toString()).toBe("classIri=a&branch=x");
  });

  it("links Tree and Graph to the editor and List to the compare page with the same filters and change", () => {
    expect(reviewHref("p 1", { ...pair, filters: { language: ["es"] }, change })).toBe(`/projects/p%201/editor?review=1&base=main&head=ai-draft%2Fx&language=es&change=${change}`);
    expect(reviewHref("p", { ...pair, view: "graph" })).toContain("view=graph");
    expect(reviewHref("p", { ...pair, filters: { language: ["es"] }, change, view: "list" })).toBe(`/projects/p/compare?base=main&head=ai-draft%2Fx&language=es&change=${change}`);
  });

  it("remembers the last change per pair and the branch to restore", () => {
    expect(readResumeChange("p", pair)).toBeUndefined();
    writeResumeChange("p", pair, change);
    expect(readResumeChange("p", pair)).toBe(change);
    expect(readResumeChange("p", { base: "main", head: "other" })).toBeUndefined();
    writeResumeChange("p", pair, undefined);
    expect(readResumeChange("p", pair)).toBeUndefined();

    savePriorBranch("p", "feature/mine");
    savePriorBranch("p", "ai-draft/x");
    expect(takePriorBranch("p")).toBe("feature/mine");
    expect(takePriorBranch("p")).toBeUndefined();
  });
});
