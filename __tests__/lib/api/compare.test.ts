import { beforeEach, describe, expect, it } from "vitest";
import { mockError, mockFetch, mockOk, resetFetch } from "@/__tests__/helpers/mockFetch";
import {
  MAX_COMPARE_PAGE_SIZE,
  MAX_REVISION_SELECTION,
  compareApi,
  compareQueryString,
  normalizeCompareFilters,
  sanitizeRef,
  validateRevisionRequest,
} from "@/lib/api/compare";
import { ApiError } from "@/lib/api/client";

const pair = { base: "main", head: "ai-draft/x", base_sha: "b".repeat(40), head_sha: "a".repeat(40) };

describe("compareApi", () => {
  beforeEach(resetFetch);

  it("serializes refs, an opaque cursor, a bounded limit, and repeated known filters", () => {
    const query = compareQueryString({
      base: "main",
      head: "ai-draft/enrichment",
      cursor: "o:100+/=",
      limit: 10_000,
      change_type: ["label_added", "label_added", "bogus" as never, "edge_added"],
      language: ["es", "pt-BR", "not a tag", "es"],
      origin: ["ai", "robot" as never],
      entity_type: ["class"],
      decision: ["undecided"],
    });
    expect([...new URLSearchParams(query)]).toEqual([
      ["base", "main"], ["head", "ai-draft/enrichment"], ["cursor", "o:100+/="], ["limit", String(MAX_COMPARE_PAGE_SIZE)],
      ["change_type", "label_added"], ["change_type", "edge_added"],
      ["language", "es"], ["language", "pt-BR"],
      ["origin", "ai"], ["entity_type", "class"], ["decision", "undecided"],
    ]);
  });

  it("drops oversized cursors and junk filters", () => {
    expect(new URLSearchParams(compareQueryString({ base: "a", head: "b", cursor: "x".repeat(5000) })).has("cursor")).toBe(false);
    expect(normalizeCompareFilters({ language: Array.from({ length: 80 }, (_, i) => `x${String.fromCharCode(97 + (i % 26))}${i}`) }).language.length).toBeLessThanOrEqual(50);
  });

  it("rejects empty, oversized, and control-character refs", () => {
    expect(sanitizeRef("main")).toBe("main");
    expect(sanitizeRef("")).toBeUndefined();
    expect(sanitizeRef(null)).toBeUndefined();
    expect(sanitizeRef("a".repeat(256))).toBeUndefined();
    expect(sanitizeRef("bad\nref")).toBeUndefined();
  });

  it("reads the compare endpoint with the bearer token and encoded project", async () => {
    mockOk({ base: "main", head: "x", items: [], next_cursor: "y".repeat(5000) });
    const response = await compareApi("p/1", "token-1").compare({ base: "main", head: "x" });
    const [input, init] = mockFetch.mock.calls[0];
    const url = new URL(input);
    expect(url.pathname).toBe("/api/v1/projects/p%2F1/compare");
    expect(url.searchParams.get("head")).toBe("x");
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer token-1");
    expect(response.next_cursor).toBeNull();
  });

  it("refuses to call the API without valid refs", () => {
    expect(() => compareApi("p").compare({ base: "", head: "x" })).toThrow("Choose a base and a head");
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("sends per-change marks with the base and head SHAs", async () => {
    mockOk({ by_decision: { accepted: 1, rejected: 0, undecided: 1 }, previous: [] });
    await compareApi("p").setDecisions(pair, [{ change_id: "c1", decision: "accepted", edited_value: "Contrato" }]);
    const [input, init] = mockFetch.mock.calls[0];
    expect(new URL(input).pathname).toBe("/api/v1/projects/p/compare/decisions");
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body)).toEqual({ ...pair, marks: [{ change_id: "c1", decision: "accepted", edited_value: "Contrato" }] });
  });

  it("rejects an edited value over the limit before calling the API", () => {
    expect(() => compareApi("p").setDecisions(pair, [{ change_id: "c1", decision: null, edited_value: "x".repeat(10_001) }])).toThrow("10,000 characters");
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("sends bulk decisions as a normalized filter, not a list of IDs", async () => {
    mockOk({ by_decision: { accepted: 3, rejected: 0, undecided: 0 }, previous: [], affected: 3 });
    await compareApi("p").setDecisionsByFilter(pair, "accepted", { language: ["es"], change_type: ["label_added"], origin: ["nope" as never] });
    const [input, init] = mockFetch.mock.calls[0];
    expect(new URL(input).pathname).toBe("/api/v1/projects/p/compare/decisions/by-filter");
    expect(JSON.parse(init.body)).toEqual({
      ...pair,
      decision: "accepted",
      filters: { change_type: ["label_added"], language: ["es"], origin: [], entity_type: [], decision: [] },
    });
  });

  it("creates the pull request and requests revisions through the compare routes", async () => {
    mockOk({ pr_number: 7, accepted_count: 2, branch: "review/x" });
    mockOk({ batch_id: "revise-1", head_sha: "c".repeat(40), items: [], replaced_change_ids: [] });
    const client = compareApi("p");
    await client.createPullRequest(pair, "  Apply reviewed changes  ");
    await client.requestRevision(pair, ["c1"], "  Use the full term.  ");
    expect(JSON.parse(mockFetch.mock.calls[0][1].body).title).toBe("Apply reviewed changes");
    expect(new URL(mockFetch.mock.calls[1][0]).pathname).toBe("/api/v1/projects/p/compare/revisions");
    expect(JSON.parse(mockFetch.mock.calls[1][1].body)).toMatchObject({ change_ids: ["c1"], instruction: "Use the full term." });
  });

  it("validates revision requests", () => {
    expect(() => validateRevisionRequest([], "x")).toThrow("Select at least one change");
    expect(() => validateRevisionRequest(["a"], "   ")).toThrow("Write an instruction");
    expect(() => validateRevisionRequest(Array.from({ length: MAX_REVISION_SELECTION + 1 }, String), "x")).toThrow("or fewer");
    expect(() => validateRevisionRequest(["a"], "x".repeat(2001))).toThrow("under 2000");
  });

  it("maps project branches to compare refs", async () => {
    mockOk({ items: [{ name: "main" }, { name: "draft" }, { name: "bad\u0000" }], default_branch: "main" });
    expect(await compareApi("p").listRefs()).toEqual({ refs: ["main", "draft"], default_base: "main", suggested_head: null });
  });

  it("surfaces API failures as ApiError", async () => {
    mockError(409, "Conflict", JSON.stringify({ detail: { code: "COMPARE_HEAD_MOVED", message: "moved" } }));
    await expect(compareApi("p").setDecisions(pair, [])).rejects.toBeInstanceOf(ApiError);
  });
});
