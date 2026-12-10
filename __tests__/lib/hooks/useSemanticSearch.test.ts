import { describe, expect, it, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import type { ReactNode } from "react";
import { useSemanticSearch } from "@/lib/hooks/useSemanticSearch";
import type { SemanticSearchResponse } from "@/lib/api/embeddings";

vi.mock("@/lib/api/embeddings", () => ({
  embeddingsApi: {
    semanticSearch: vi.fn(),
  },
}));

vi.mock("@/lib/api/client", () => ({
  projectOntologyApi: {
    searchEntities: vi.fn(),
  },
}));

import { embeddingsApi } from "@/lib/api/embeddings";
import { projectOntologyApi } from "@/lib/api/client";

const mockedSemanticSearch = embeddingsApi.semanticSearch as ReturnType<typeof vi.fn>;
const mockedSearchEntities = projectOntologyApi.searchEntities as ReturnType<typeof vi.fn>;

function createWrapper() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // eslint-disable-next-line react/display-name
  return ({ children }: { children: ReactNode }) =>
    React.createElement(QueryClientProvider, { client: qc }, children);
}

const semanticResponse: SemanticSearchResponse = {
  results: [
    { iri: "http://example.org/A", label: "A", entity_type: "class", score: 0.95, deprecated: false },
  ],
  search_mode: "semantic",
};

const textSearchResponse = {
  results: [
    { iri: "http://example.org/B", label: "B", entity_type: "class", deprecated: false },
    { iri: "http://example.org/A", label: "A", entity_type: "individual", deprecated: false },
    { iri: "http://example.org/C", label: "C", entity_type: "class", deprecated: true },
  ],
  total: 3,
};

const cappedTextResponse = {
  results: [
    { ...textSearchResponse.results[0], score: 1 },
    { ...textSearchResponse.results[1], score: 1 },
  ],
  search_mode: "text_fallback",
};

describe("useSemanticSearch", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("is disabled when enabled flag is false", () => {
    const { result } = renderHook(
      () => useSemanticSearch("proj-1", "test", false, "token", "main"),
      { wrapper: createWrapper() },
    );
    expect(result.current.isFetching).toBe(false);
    expect(mockedSemanticSearch).not.toHaveBeenCalled();
  });

  it("is disabled when query is empty", () => {
    const { result } = renderHook(
      () => useSemanticSearch("proj-1", "", true, "token"),
      { wrapper: createWrapper() },
    );
    expect(result.current.isFetching).toBe(false);
  });

  it("is disabled when query is whitespace only", () => {
    const { result } = renderHook(
      () => useSemanticSearch("proj-1", "   ", true, "token"),
      { wrapper: createWrapper() },
    );
    expect(result.current.isFetching).toBe(false);
  });

  it("is disabled when projectId is empty", () => {
    const { result } = renderHook(
      () => useSemanticSearch("", "test", true, "token"),
      { wrapper: createWrapper() },
    );
    expect(result.current.isFetching).toBe(false);
  });

  it("performs semantic search in semantic mode", async () => {
    mockedSemanticSearch.mockResolvedValue(semanticResponse);
    const { result } = renderHook(
      () => useSemanticSearch("proj-1", "test query", true, "token", "main", "semantic"),
      { wrapper: createWrapper() },
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual(semanticResponse);
    expect(mockedSemanticSearch).toHaveBeenCalledWith(
      "proj-1",
      "test query",
      "token",
      "main",
      20,
    );
  });

  it.each([402, 503])("caps text results when semantic search returns %s", async (status) => {
    mockedSemanticSearch.mockRejectedValue(Object.assign(new Error("Embeddings unavailable"), { status }));
    mockedSearchEntities.mockResolvedValue(textSearchResponse);

    const { result } = renderHook(
      () => useSemanticSearch("proj-1", "test query", true, "token", "main", "semantic", 2),
      { wrapper: createWrapper() },
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual(cappedTextResponse);
    expect(mockedSearchEntities).toHaveBeenCalledWith(
      "proj-1",
      "test query",
      "token",
      "main",
    );
  });

  it("surfaces authorization failures without falling back", async () => {
    mockedSemanticSearch.mockRejectedValue(Object.assign(new Error("Forbidden"), { status: 403 }));

    const { result } = renderHook(
      () => useSemanticSearch("proj-1", "test query", true, "token", "main", "semantic"),
      { wrapper: createWrapper() },
    );

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(mockedSearchEntities).not.toHaveBeenCalled();
  });

  it("surfaces 404 failures without falling back", async () => {
    mockedSemanticSearch.mockRejectedValue(Object.assign(new Error("Not found"), { status: 404 }));

    const { result } = renderHook(
      () => useSemanticSearch("proj-1", "test query", true, "token", "main", "semantic"),
      { wrapper: createWrapper() },
    );

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(mockedSearchEntities).not.toHaveBeenCalled();
  });

  it("caps text results in explicit text mode", async () => {
    mockedSearchEntities.mockResolvedValue(textSearchResponse);

    const { result } = renderHook(
      () => useSemanticSearch("proj-1", "test", true, "token", "main", "text", 2),
      { wrapper: createWrapper() },
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual(cappedTextResponse);
    expect(mockedSearchEntities).toHaveBeenCalledWith("proj-1", "test", "token", "main");
    expect(mockedSemanticSearch).not.toHaveBeenCalled();
  });

  it("returns error when both semantic and text search fail in semantic mode", async () => {
    mockedSemanticSearch.mockRejectedValue(Object.assign(new Error("fail"), { status: 503 }));
    mockedSearchEntities.mockRejectedValue(new Error("also fail"));

    const { result } = renderHook(
      () => useSemanticSearch("proj-1", "test", true, "token"),
      { wrapper: createWrapper() },
    );

    await waitFor(() => expect(result.current.isError).toBe(true));
  });

  it("returns error when text search fails in text mode", async () => {
    mockedSearchEntities.mockRejectedValue(new Error("text fail"));

    const { result } = renderHook(
      () => useSemanticSearch("proj-1", "test", true, "token", undefined, "text"),
      { wrapper: createWrapper() },
    );

    await waitFor(() => expect(result.current.isError).toBe(true));
  });
});
