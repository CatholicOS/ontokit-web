import { useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  compareApi,
  type CompareBackend,
  type CompareQuery,
} from "@/lib/api/compare";
import { ApiError } from "@/lib/api/client";
import { projectApi } from "@/lib/api/projects";
import { isClientAuthDisabled } from "@/lib/auth-mode";
import { demoBackend, isCompareDemoProject } from "@/lib/compare/fixtureBackend";

export const compareKey = (projectId: string, viewer: string | null) => ["compare", projectId, viewer] as const;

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

export function useCompareRefs(projectId: string, backend: CompareBackend, viewer: string | null) {
  return useQuery({
    queryKey: [...compareKey(projectId, viewer), "refs"],
    queryFn: () => backend.listRefs(),
    enabled: !!projectId && viewer !== null,
    staleTime: 60_000,
  });
}

export function useComparePermission(projectId: string, viewer: string | null, accessToken?: string) {
  return useQuery({
    queryKey: [...compareKey(projectId, viewer), "permission"],
    queryFn: async () => {
      const { user_role } = await projectApi.get(projectId, accessToken);
      return user_role === "owner" || user_role === "admin" || user_role === "editor";
    },
    enabled: !!projectId && !!accessToken && viewer !== null && viewer !== "demo" && !isClientAuthDisabled(),
    staleTime: 30_000,
    retry: false,
  });
}

export function useCompare(projectId: string, backend: CompareBackend, query: CompareQuery | undefined, viewer: string | null) {
  const retry = useQueryClient().getDefaultOptions().queries?.retry ?? 3;
  return useQuery({
    queryKey: [...compareKey(projectId, viewer), "diff", query],
    queryFn: () => backend.compare(query!),
    enabled: !!projectId && !!query && viewer !== null,
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === projectId && previousQuery.queryKey[2] === viewer ? previous : undefined,
    staleTime: 30_000,
    // Client errors (bad refs, bad cursor, stale head) will not fix themselves.
    retry: (failureCount, error) => {
      if (error instanceof ApiError && error.status < 500) return false;
      if (typeof retry === "function") return retry(failureCount, error);
      return typeof retry === "number" ? failureCount < retry : retry;
    },
  });
}
