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
      change_type: ["label_added", "label_added", "bogus" as never, "edge_added", "axiom_added"],
      language: ["es", "pt-BR", "bad\u0000tag", "es"],
      origin: ["ai", "robot" as never],
      entity_type: ["class", "object_property"],
      decision: ["undecided", "pending"],
    });
    expect([...new URLSearchParams(query)]).toEqual([
      ["base", "main"], ["head", "ai-draft/enrichment"], ["cursor", "o:100+/="], ["limit", String(MAX_COMPARE_PAGE_SIZE)],
      ["change_type", "label_added"], ["change_type", "edge_added"], ["change_type", "axiom_added"],
      ["language", "es"], ["language", "pt-BR"],
      ["origin", "ai"], ["entity_type", "class"], ["entity_type", "object_property"], ["decision", "undecided"], ["decision", "pending"],
    ]);
  });

  it("drops oversized cursors and junk filters", () => {
    expect(new URLSearchParams(compareQueryString({ base: "a", head: "b", cursor: "x".repeat(513) })).has("cursor")).toBe(false);
    expect(normalizeCompareFilters({ language: Array.from({ length: 80 }, (_, i) => `x${String.fromCharCode(97 + (i % 26))}${i}`) }).language.length).toBeLessThanOrEqual(50);
  });

  it("rejects empty, oversized, and refs containing NUL", () => {
    expect(sanitizeRef("main")).toBe("main");
    expect(sanitizeRef("")).toBeUndefined();
    expect(sanitizeRef(null)).toBeUndefined();
    expect(sanitizeRef("a".repeat(256))).toBeUndefined();
    expect(sanitizeRef("bad\u0000ref")).toBeUndefined();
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
    mockOk({ updated: 1 });
    await compareApi("p").setDecisions(pair, [{ change_id: "c1", decision: "accepted", edited_value: "Contrato" }]);
    const [input, init] = mockFetch.mock.calls[0];
    expect(new URL(input).pathname).toBe("/api/v1/projects/p/compare/decisions");
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body)).toEqual({ ...pair, decisions: [{ change_id: "c1", decision: "accepted", edited_value: "Contrato" }] });
  });

  it("rejects an edited value over the limit before calling the API", () => {
    expect(() => compareApi("p").setDecisions(pair, [{ change_id: "c1", decision: "accepted", edited_value: "x".repeat(10_001) }])).toThrow("10,000 characters");
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("sends bulk decisions as a normalized filter, not a list of IDs", async () => {
    mockOk({ updated: 3 });
    await compareApi("p").setDecisionsByFilter(pair, "accepted", { language: ["es"], change_type: ["label_added"], origin: ["nope" as never] });
    const [input, init] = mockFetch.mock.calls[0];
    expect(new URL(input).pathname).toBe("/api/v1/projects/p/compare/decisions/bulk");
    expect(JSON.parse(init.body)).toEqual({
      ...pair,
      decision: "accepted",
      filters: { change_type: ["label_added"], language: ["es"], origin: [], entity_type: [], decision: [], entity: [] },
    });
  });

  it("uses apply and returns the real pull request payload without advertising a live AI revision route", async () => {
    const result = { branch: "review/x", commit_sha: "c".repeat(40), applied: 2, pull_request_number: 7, pull_request_id: "pr-id" };
    mockOk(result);
    const client = compareApi("p");
    expect(await client.createPullRequest(pair, "  Apply reviewed changes  ")).toEqual(result);
    const [input, init] = mockFetch.mock.calls[0];
    expect(new URL(input).pathname).toBe("/api/v1/projects/p/compare/apply");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ ...pair, title: "Apply reviewed changes" });
    expect(client.requestRevision).toBeUndefined();
  });

  it("lists stored decisions by ref and uploads draft intake as multipart form data", async () => {
    const cursor = "1".repeat(32);
    const decisions = { ...pair, next_cursor: "2".repeat(32), items: [{ change_id: "2".repeat(32), decision: "accepted", stale: true, orphaned: false }] };
    const draft = { branch: "draft/upload-123", base: "main", base_sha: pair.base_sha, head_sha: pair.head_sha, batch_id: "123", changes: 2, statements_recorded: 2, compare_url: "/api/v1/projects/p/compare?base=main&head=draft%2Fupload-123" };
    mockOk(decisions);
    mockOk(draft);
    const client = compareApi("p", "test-bearer");
    expect(await client.listDecisions({ base: pair.base, head: pair.head, limit: 1, cursor })).toEqual(decisions);
    const file = new File(["# demo"], "draft.ttl");
    expect(await client.uploadDraft({ file, name: "Upload", base: "main", model: "test-model" })).toEqual(draft);
    const [read, write] = mockFetch.mock.calls;
    expect(new URL(read[0]).pathname).toBe("/api/v1/projects/p/compare/decisions");
    expect(Object.fromEntries(new URL(read[0]).searchParams)).toEqual({ base: pair.base, head: pair.head, limit: "1", cursor });
    expect(new URL(write[0]).pathname).toBe("/api/v1/projects/p/drafts");
    expect(write[1].method).toBe("POST");
    expect(new Headers(write[1].headers).get("Authorization")).toBe("Bearer test-bearer");
    expect(new Headers(write[1].headers).has("Content-Type")).toBe(false);
    expect(Object.fromEntries(write[1].body)).toEqual({ file, name: "Upload", base: "main", model: "test-model" });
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
    const detail = { message: "The compared refs moved", base_sha: "b".repeat(40), head_sha: "c".repeat(40) };
    mockError(409, "Conflict", JSON.stringify({ detail }));
    const request = compareApi("p").setDecisions(pair, [{ change_id: "c1", decision: "pending" }]);
    await expect(request).rejects.toBeInstanceOf(ApiError);
    await expect(request).rejects.toMatchObject({ status: 409, detail });
  });
});
