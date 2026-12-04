import { useMemo } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  compareApi,
  type CompareBackend,
  type CompareQuery,
  type CompareResponse,
  type DecisionCounts,
  type DecisionMark,
} from "@/lib/api/compare";
import { ApiError } from "@/lib/api/client";
import { demoBackend, isCompareDemoProject } from "@/lib/compare/fixtureBackend";

export const compareKey = (projectId: string) => ["compare", projectId] as const;

export function isHeadMovedError(error: unknown) {
  return error instanceof ApiError && error.status === 409;
}

export function useCompareBackend(projectId: string, accessToken?: string): CompareBackend {
  return useMemo(
    () => (isCompareDemoProject(projectId) ? demoBackend(projectId) : compareApi(projectId, accessToken)),
    [projectId, accessToken],
  );
}

export function useCompareRefs(projectId: string, backend: CompareBackend) {
  return useQuery({
    queryKey: [...compareKey(projectId), "refs"],
    queryFn: () => backend.listRefs(),
    enabled: !!projectId,
    staleTime: 60_000,
  });
}

export function useCompare(projectId: string, backend: CompareBackend, query: CompareQuery | undefined) {
  const retry = useQueryClient().getDefaultOptions().queries?.retry ?? 3;
  return useQuery({
    queryKey: [...compareKey(projectId), "diff", query],
    queryFn: () => backend.compare(query!),
    enabled: !!projectId && !!query,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    // Client errors (bad refs, bad cursor, stale head) will not fix themselves.
    retry: (failureCount, error) => {
      if (error instanceof ApiError && error.status < 500) return false;
      if (typeof retry === "function") return retry(failureCount, error);
      return typeof retry === "number" ? failureCount < retry : retry;
    },
  });
}

/**
 * Patch every cached compare page with marks the server confirmed, so rows and
 * counts update at once; a background refetch then reconciles filtered views.
 */
export function useApplyMarks(projectId: string) {
  const queryClient = useQueryClient();
  return (marks: DecisionMark[], byDecision: DecisionCounts) => {
    const next = new Map(marks.map((mark) => [mark.change_id, mark]));
    queryClient.setQueriesData<CompareResponse>({ queryKey: [...compareKey(projectId), "diff"] }, (data) => data && {
      ...data,
      summary: { ...data.summary, by_decision: byDecision },
      items: data.items.map((item) => {
        const mark = next.get(item.change_id);
        if (!mark) return item;
        const origin = item.origin === "ai" && mark.edited_value !== null ? "ai_edited"
          : item.origin === "ai_edited" && mark.edited_value === null && item.edited_value !== null ? "ai"
          : item.origin;
        return { ...item, decision: mark.decision, edited_value: mark.edited_value, origin };
      }),
    });
    void queryClient.invalidateQueries({ queryKey: [...compareKey(projectId), "diff"] });
  };
}
