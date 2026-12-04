import { useMemo } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  compareApi,
  type CompareBackend,
  type CompareQuery,
} from "@/lib/api/compare";
import { ApiError } from "@/lib/api/client";
import { demoBackend, isCompareDemoProject } from "@/lib/compare/fixtureBackend";

export const compareKey = (projectId: string) => ["compare", projectId] as const;

export function isHeadMovedError(error: unknown) {
  if (!(error instanceof ApiError) || error.status !== 409 || !error.detail || typeof error.detail !== "object") return false;
  const detail = error.detail as Record<string, unknown>;
  return typeof detail.base_sha === "string" && typeof detail.head_sha === "string";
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
