"use client";

import { useQuery } from "@tanstack/react-query";
import { MAX_COMPARE_PAGE_SIZE, type CompareItem } from "@/lib/api/compare";
import { compareKey } from "@/lib/hooks/useCompare";
import type { ReviewModeValue } from "./ReviewModeProvider";

/** Load the full context for one named entity, independent of the review bar's filters. */
export function useEntityChanges(review: ReviewModeValue, iri: string) {
  const { backend, projectId, viewer, state: { base, head } } = review;
  return useQuery({
    queryKey: [...compareKey(projectId, viewer), "diff", "entity", base, head, iri],
    enabled: viewer !== null && base !== head && !!iri,
    staleTime: 30_000,
    retry: false,
    queryFn: async ({ signal }) => {
      const items: CompareItem[] = [];
      let cursor: string | undefined;
      do {
        signal.throwIfAborted();
        const page = await backend.compare({ base, head, entity: [iri], limit: MAX_COMPARE_PAGE_SIZE, cursor });
        items.push(...page.items);
        cursor = page.next_cursor ?? undefined;
      } while (cursor);
      return items;
    },
  });
}
