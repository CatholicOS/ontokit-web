"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { MAX_COMPARE_PAGE_SIZE, type CompareBackend, type CompareFilters, type CompareItem } from "@/lib/api/compare";
import { compareKey } from "@/lib/hooks/useCompare";

const ENTITY_BATCH = 50;

export interface GraphChangeSource {
  projectId: string;
  backend: CompareBackend;
  viewer: string | null;
  state: { base: string; head: string };
}

/**
 * Every change on the classes a graph draws, read with the entity filter in batches of 50.
 * With `filters`, only the changes on those classes that the review filters match: the API
 * applies the filters, so the graph agrees with the Tree and the List, and the read stays
 * bounded by the classes on the canvas.
 */
export function useGraphChanges(review: GraphChangeSource | null, iris: string[], filters?: CompareFilters) {
  const ids = [...new Set(iris)].sort();
  const { projectId = "", backend, viewer = null } = review ?? {};
  const { base = "", head = "" } = review?.state ?? {};
  return useQuery<CompareItem[]>({
    // Under the review session's "diff" key, so a decision refreshes the counts on the canvas.
    queryKey: [...compareKey(projectId, viewer), "diff", "graph", base, head, ids, ...(filters ? [filters] : [])],
    enabled: !!backend && viewer !== null && base !== head && ids.length > 0,
    staleTime: 30_000,
    retry: false,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => {
      const items: CompareItem[] = [];
      for (let start = 0; start < ids.length; start += ENTITY_BATCH) {
        let cursor: string | undefined;
        do {
          signal.throwIfAborted();
          const page = await backend!.compare({ ...filters, base, head, entity: ids.slice(start, start + ENTITY_BATCH), limit: MAX_COMPARE_PAGE_SIZE, cursor });
          items.push(...page.items);
          cursor = page.next_cursor ?? undefined;
        } while (cursor);
      }
      return items;
    },
  });
}
