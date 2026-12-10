"use client";

import { useState, useCallback, useRef, useEffect, useMemo } from "react";
import { projectOntologyApi, type EntitySearchResult } from "@/lib/api/client";

interface UseTreeSearchOptions {
  projectId: string;
  accessToken?: string;
  branch?: string;
  onSearchSelect: (iri: string) => void;
}

interface UseTreeSearchReturn {
  showSearch: boolean;
  searchQuery: string;
  searchResults: EntitySearchResult[] | null;
  isSearching: boolean;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  toggleSearch: () => void;
  closeSearch: () => void;
  setSearchQuery: (query: string) => void;
  handleSearchSelect: (iri: string) => void;
}

const pendingSearchResults: EntitySearchResult[] = [];

export function useTreeSearch({
  projectId,
  accessToken,
  branch,
  onSearchSelect,
}: UseTreeSearchOptions): UseTreeSearchReturn {
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);

  const searchContext = useMemo(() => {
    const query = searchQuery.trim();
    return showSearch && query ? { projectId, query, accessToken, branch } : null;
  }, [showSearch, searchQuery, projectId, accessToken, branch]);
  const [settledSearch, setSettledSearch] = useState<{
    context: NonNullable<typeof searchContext>;
    results: EntitySearchResult[];
  } | null>(null);
  const activeResults =
    settledSearch?.context === searchContext ? settledSearch.results : null;
  const isSearching = searchContext !== null && activeResults === null;

  const toggleSearch = useCallback(() => {
    setShowSearch((prev) => {
      if (!prev) {
        setTimeout(() => searchInputRef.current?.focus(), 0);
      } else {
        setSearchQuery("");
        setSettledSearch(null);
      }
      return !prev;
    });
  }, []);

  const closeSearch = useCallback(() => {
    setShowSearch(false);
    setSearchQuery("");
    setSettledSearch(null);
  }, []);

  const handleSearchSelect = useCallback(
    (iri: string) => {
      onSearchSelect(iri);
      closeSearch();
    },
    [onSearchSelect, closeSearch],
  );

  // Debounced search
  useEffect(() => {
    if (!searchContext) return;
    const { projectId, query, accessToken, branch } = searchContext;
    let isCurrent = true;
    const timer = setTimeout(async () => {
      let results: EntitySearchResult[];
      try {
        const response = await projectOntologyApi.searchEntities(
          projectId,
          query,
          accessToken,
          branch,
        );
        results = response.results;
      } catch {
        results = [];
      }
      if (isCurrent) setSettledSearch({ context: searchContext, results });
    }, 300);
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [searchContext]);

  return {
    showSearch,
    searchQuery,
    searchResults: isSearching ? pendingSearchResults : activeResults,
    isSearching,
    searchInputRef,
    toggleSearch,
    closeSearch,
    setSearchQuery,
    handleSearchSelect,
  };
}
