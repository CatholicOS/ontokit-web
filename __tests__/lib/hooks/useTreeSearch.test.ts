import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { useEffect } from "react";
import { useTreeSearch } from "@/lib/hooks/useTreeSearch";

vi.mock("@/lib/api/client", () => ({
  projectOntologyApi: {
    searchEntities: vi.fn(),
  },
}));

import { projectOntologyApi } from "@/lib/api/client";

const mockedSearchEntities = projectOntologyApi.searchEntities as ReturnType<typeof vi.fn>;

const mockSearchResponse = {
  results: [
    { iri: "http://example.org/Person", label: "Person", entity_type: "class", deprecated: false },
    { iri: "http://example.org/Animal", label: "Animal", entity_type: "class", deprecated: false },
  ],
  total: 2,
};

const latestSearchResponse = {
  results: [{ iri: "http://example.org/Book", label: "Book", entity_type: "class", deprecated: false }],
  total: 1,
};

function deferredSearch() {
  let resolve!: (response: typeof mockSearchResponse) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<typeof mockSearchResponse>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

describe("useTreeSearch", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  const defaultOpts = {
    projectId: "proj-1",
    accessToken: "token",
    branch: "main",
    onSearchSelect: vi.fn(),
  };

  it("initializes with search hidden", () => {
    const { result } = renderHook(() => useTreeSearch(defaultOpts));
    expect(result.current.showSearch).toBe(false);
    expect(result.current.searchQuery).toBe("");
    expect(result.current.searchResults).toBeNull();
    expect(result.current.isSearching).toBe(false);
  });

  it("toggleSearch shows search panel", () => {
    const { result } = renderHook(() => useTreeSearch(defaultOpts));

    act(() => {
      result.current.toggleSearch();
    });

    expect(result.current.showSearch).toBe(true);
  });

  it("toggleSearch hides search and resets state", () => {
    const { result } = renderHook(() => useTreeSearch(defaultOpts));

    act(() => {
      result.current.toggleSearch(); // show
    });
    act(() => {
      result.current.setSearchQuery("test");
    });
    act(() => {
      result.current.toggleSearch(); // hide
    });

    expect(result.current.showSearch).toBe(false);
    expect(result.current.searchQuery).toBe("");
    expect(result.current.searchResults).toBeNull();
  });

  it("closeSearch resets all search state", () => {
    const { result } = renderHook(() => useTreeSearch(defaultOpts));

    act(() => {
      result.current.toggleSearch();
    });
    act(() => {
      result.current.setSearchQuery("test");
    });
    act(() => {
      result.current.closeSearch();
    });

    expect(result.current.showSearch).toBe(false);
    expect(result.current.searchQuery).toBe("");
    expect(result.current.searchResults).toBeNull();
  });

  it("debounces search and returns results", async () => {
    mockedSearchEntities.mockResolvedValue(mockSearchResponse);
    const { result } = renderHook(() => useTreeSearch(defaultOpts));

    act(() => {
      result.current.toggleSearch();
    });
    act(() => {
      result.current.setSearchQuery("Person");
    });

    // Before debounce fires, isSearching should be true
    expect(result.current.isSearching).toBe(true);

    // Wait for debounce (300ms) + async resolution
    await waitFor(() => {
      expect(result.current.isSearching).toBe(false);
      expect(result.current.searchResults).toEqual(mockSearchResponse.results);
    }, { timeout: 2000 });

    expect(mockedSearchEntities).toHaveBeenCalledWith("proj-1", "Person", "token", "main");
  });

  it("does not search when query is whitespace", async () => {
    const { result } = renderHook(() => useTreeSearch(defaultOpts));

    act(() => {
      result.current.toggleSearch();
    });
    act(() => {
      result.current.setSearchQuery("   ");
    });

    // Wait a bit to ensure no search fires
    await act(async () => {
      await new Promise((r) => setTimeout(r, 400));
    });

    expect(mockedSearchEntities).not.toHaveBeenCalled();
    expect(result.current.searchResults).toBeNull();
  });

  it("does not search when search is not shown", async () => {
    const { result } = renderHook(() => useTreeSearch(defaultOpts));

    act(() => {
      result.current.setSearchQuery("test");
    });

    await act(async () => {
      await new Promise((r) => setTimeout(r, 400));
    });

    expect(mockedSearchEntities).not.toHaveBeenCalled();
  });

  it("handleSearchSelect calls onSearchSelect and closes search", () => {
    const onSearchSelect = vi.fn();
    const { result } = renderHook(() =>
      useTreeSearch({ ...defaultOpts, onSearchSelect }),
    );

    act(() => {
      result.current.toggleSearch();
    });
    act(() => {
      result.current.handleSearchSelect("http://example.org/Person");
    });

    expect(onSearchSelect).toHaveBeenCalledWith("http://example.org/Person");
    expect(result.current.showSearch).toBe(false);
    expect(result.current.searchQuery).toBe("");
  });

  it("sets empty results on search error", async () => {
    mockedSearchEntities.mockRejectedValue(new Error("Network error"));
    const { result } = renderHook(() => useTreeSearch(defaultOpts));

    act(() => {
      result.current.toggleSearch();
    });
    act(() => {
      result.current.setSearchQuery("test");
    });

    await waitFor(() => {
      expect(result.current.isSearching).toBe(false);
      expect(result.current.searchResults).toEqual([]);
    }, { timeout: 2000 });
  });

  describe("overlapping searches", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    function advanceDebounce() {
      act(() => vi.advanceTimersByTime(300));
    }

    function startSearch() {
      const first = deferredSearch();
      const latest = deferredSearch();
      mockedSearchEntities.mockReturnValueOnce(first.promise).mockReturnValueOnce(latest.promise);
      const hook = renderHook(useTreeSearch, { initialProps: defaultOpts });
      act(() => {
        hook.result.current.toggleSearch();
        hook.result.current.setSearchQuery("Person");
      });
      advanceDebounce();
      expect(mockedSearchEntities).toHaveBeenCalledTimes(1);
      return { ...hook, first, latest };
    }

    it.each(["resolve", "reject"] as const)("ignores an old %s during the next query's debounce", async (outcome) => {
      const { result, first, latest } = startSearch();
      act(() => result.current.setSearchQuery("Book"));

      await act(async () => {
        if (outcome === "resolve") first.resolve(mockSearchResponse);
        else first.reject(new Error("Old search failed"));
      });

      expect(mockedSearchEntities).toHaveBeenCalledTimes(1);
      expect(result.current.isSearching).toBe(true);
      expect(result.current.searchResults).toEqual([]);
      advanceDebounce();
      await act(async () => latest.resolve(latestSearchResponse));
      expect(result.current.searchResults).toEqual(latestSearchResponse.results);
      expect(result.current.isSearching).toBe(false);
    });

    it.each(["resolve", "reject"] as const)("ignores an old %s after the latest query succeeds", async (outcome) => {
      const { result, first, latest } = startSearch();
      act(() => result.current.setSearchQuery("Book"));
      advanceDebounce();
      await act(async () => latest.resolve(latestSearchResponse));

      await act(async () => {
        if (outcome === "resolve") first.resolve(mockSearchResponse);
        else first.reject(new Error("Old search failed"));
      });

      expect(result.current.searchResults).toEqual(latestSearchResponse.results);
      expect(result.current.isSearching).toBe(false);
    });

    it.each([
      ["projectId", "proj-2"],
      ["branch", "topic"],
      ["accessToken", "replacement"],
    ] as const)("retires the same query when %s changes", async (key, value) => {
      const { result, rerender, first, latest } = startSearch();
      const nextOpts = { ...defaultOpts, [key]: value };
      rerender(nextOpts);
      advanceDebounce();
      expect(mockedSearchEntities).toHaveBeenLastCalledWith(
        nextOpts.projectId, "Person", nextOpts.accessToken, nextOpts.branch,
      );

      await act(async () => first.resolve(mockSearchResponse));
      expect(result.current.isSearching).toBe(true);
      expect(result.current.searchResults).toEqual([]);
      await act(async () => latest.resolve(latestSearchResponse));
      expect(result.current.searchResults).toEqual(latestSearchResponse.results);
      expect(result.current.isSearching).toBe(false);
    });

    it("exposes only current-branch matches to consumers", async () => {
      mockedSearchEntities.mockResolvedValueOnce(mockSearchResponse);
      const observeSearch = vi.fn();
      const { result, rerender } = renderHook(function useObservedTreeSearch(options) {
        const search = useTreeSearch(options);
        const { searchResults, isSearching } = search;
        const { branch } = options;
        useEffect(() => {
          observeSearch(branch, searchResults, isSearching);
        }, [branch, searchResults, isSearching]);
        return search;
      }, { initialProps: defaultOpts });
      act(() => {
        result.current.toggleSearch();
        result.current.setSearchQuery("Person");
      });
      await act(async () => vi.advanceTimersByTime(300));
      expect(result.current.searchResults).toEqual(mockSearchResponse.results);
      observeSearch.mockClear();

      rerender({ ...defaultOpts, branch: "topic" });

      expect(observeSearch).toHaveBeenNthCalledWith(1, "topic", [], true);
    });

    it("retires a pending search when the query is cleared", async () => {
      const { result, first } = startSearch();
      act(() => result.current.setSearchQuery(" "));
      await act(async () => first.resolve(mockSearchResponse));

      expect(result.current.searchResults).toBeNull();
      expect(result.current.isSearching).toBe(false);
    });

    it("clears loading on close and ignores a response that arrives while hidden", async () => {
      const { result, first } = startSearch();
      act(() => result.current.closeSearch());
      const loadingOnClose = result.current.isSearching;

      await act(async () => first.resolve(mockSearchResponse));
      expect(result.current.searchResults).toBeNull();
      expect(loadingOnClose).toBe(false);
      expect(result.current.isSearching).toBe(false);
    });

    it("ignores a request from the previous panel when reopened with a different query", async () => {
      const { result, first, latest } = startSearch();
      act(() => result.current.toggleSearch());
      act(() => {
        result.current.toggleSearch();
        result.current.setSearchQuery("Book");
      });
      advanceDebounce();
      await act(async () => latest.resolve(latestSearchResponse));
      await act(async () => first.reject(new Error("Closed search failed")));

      expect(result.current.searchResults).toEqual(latestSearchResponse.results);
      expect(result.current.isSearching).toBe(false);
    });
  });
});
