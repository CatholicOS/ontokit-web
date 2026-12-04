"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import { getEntityGraph } from "@/lib/api/graph";
import { projectOntologyApi, type OWLClassDetail } from "@/lib/api/client";
import {
  buildGraphFromClassDetail,
  getSeeAlsoIris,
  isLanguageBuiltinIri,
  isWellKnownIri,
} from "@/lib/graph/buildGraphData";
import { getLocalName } from "@/lib/utils";
import type { GraphData, OntologyGraphEdge } from "@/lib/graph/types";

const MAX_RESOLVED_NODES = 100;

// IRIs the class API answered 404 for, per "project|branch". Module-level so
// the answer survives the graph closing and reopening (the hook remounts),
// and a web-page seeAlso is looked up once per session, not once per graph.
const notFoundByScope = new Map<string, Set<string>>();
function notFoundFor(scope: string): Set<string> {
  let set = notFoundByScope.get(scope);
  if (!set) {
    set = new Set();
    notFoundByScope.set(scope, set);
  }
  return set;
}

/** Forget every cached 404 (tests; a sign-in change could also call it). */
export function clearGraphLookupCache(): void {
  notFoundByScope.clear();
}

function edgeKey({ edgeType, source, target, label }: OntologyGraphEdge): string {
  const ends = [source, target];
  if (edgeType === "equivalentClass" || edgeType === "disjointWith") ends.sort();
  return JSON.stringify([edgeType, ...ends, edgeType === "relation" ? label : undefined]);
}

function mergeGraphData(server: GraphData, details: GraphData): GraphData {
  const nodes = new Map(server.nodes.map(node => [node.id, node]));
  for (const node of details.nodes) {
    const serverNode = nodes.get(node.id);
    nodes.set(node.id, serverNode && node.nodeType !== "external"
      ? { ...node, ...serverNode }
      : node);
  }
  const edges = new Map(details.edges.map(edge => [edgeKey(edge), edge]));
  for (const edge of server.edges) edges.set(edgeKey(edge), edge);
  return { nodes: [...nodes.values()], edges: [...edges.values()] };
}

interface UseGraphDataOptions {
  focusIri: string | null;
  projectId: string;
  accessToken?: string;
  branch?: string;
  initialDepth?: number;
  labelHints?: Map<string, string>;
}

interface UseGraphDataReturn {
  graphData: GraphData | null;
  isLoading: boolean;
  error: string | null;
  expandNode: (iri: string) => void;
  resetGraph: () => void;
  resolvedCount: number;
}

export function useGraphData({
  focusIri,
  projectId,
  accessToken,
  branch,
  initialDepth = 2,
  labelHints,
}: UseGraphDataOptions): UseGraphDataReturn {
  const [graphData, setGraphData] = useState<GraphData | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const serverGraphRef = useRef<GraphData | null>(null);
  const resolvedNodesRef = useRef<Map<string, OWLClassDetail>>(new Map());
  const generationRef = useRef(0);
  const pendingRef = useRef(new Map<string, Promise<OWLClassDetail | null>>());
  const [resetRevision, setResetRevision] = useState(0);
  // Failed lookups are cached until an explicit expansion or reset.
  const failedIrisRef = useRef<Set<string>>(new Set());
  // Labels + entity types discovered for non-class entities via search API
  const nonClassLabelsRef = useRef<Map<string, { label: string; entityType: string }>>(new Map());
  const [resolvedCount, setResolvedCount] = useState(0);
  // seeAlso/isDefinedBy targets in well-known vocabularies: external links,
  // never fetched. Every other target is fetched once like any IRI.
  const wellKnownTargetsRef = useRef<Set<string>>(new Set());
  // This project + branch's cached 404s (see notFoundByScope); an explicit
  // reset clears them, and expanding a node retries it.
  const notFoundIrisRef = useRef<Set<string>>(new Set());
  const notFoundScopeRef = useRef("");
  // External nodes in the graph last built, so expanding one does not refetch.
  const externalIrisRef = useRef<Set<string>>(new Set());

  /** A detail's seeAlso/isDefinedBy targets worth fetching; well-known vocabulary targets are set aside. */
  const referenceTargets = useCallback((detail: OWLClassDetail): string[] => {
    const targets: string[] = [];
    for (const target of getSeeAlsoIris(detail)) {
      if (isWellKnownIri(target)) wellKnownTargetsRef.current.add(target);
      else targets.push(target);
    }
    return targets;
  }, []);

  const fetchDetail = useCallback(
    async (iri: string): Promise<OWLClassDetail | null> => {
      const generation = generationRef.current;
      const resolved = resolvedNodesRef.current;
      const failed = failedIrisRef.current;
      const pending = pendingRef.current;
      if (resolved.has(iri)) return resolved.get(iri)!;
      if (pending.has(iri)) return pending.get(iri)!;
      if (failed.has(iri) || resolved.size + pending.size >= MAX_RESOLVED_NODES) return null;
      if (notFoundIrisRef.current.has(iri)) {
        failed.add(iri);
        return null;
      }
      const scope = notFoundScopeRef.current;
      if (isLanguageBuiltinIri(iri)) return null;
      const request = (async () => {
        try {
          const detail = await projectOntologyApi.getClassDetail(projectId, iri, accessToken, branch);
          if (generation !== generationRef.current) return null;
          resolved.set(iri, detail);
          return detail;
        } catch (error) {
          if (generation === generationRef.current) failed.add(iri);
          // A 404 holds for the whole project + branch, even if this graph moved on.
          if ((error as { status?: unknown } | null)?.status === 404 && scope === notFoundScopeRef.current) {
            notFoundIrisRef.current.add(iri);
          }
          return null;
        } finally {
          pending.delete(iri);
        }
      })();
      pending.set(iri, request);
      return request;
    },
    [projectId, accessToken, branch],
  );

  const fetchNeighbors = useCallback(
    async (iris: string[]): Promise<string[]> => {
      const generation = generationRef.current;
      const unresolved = iris.filter(
        (iri) =>
          !resolvedNodesRef.current.has(iri) &&
          !failedIrisRef.current.has(iri) &&
          resolvedNodesRef.current.size < MAX_RESOLVED_NODES,
      );
      if (unresolved.length === 0) return [];

      const results = await Promise.allSettled(
        unresolved.map((iri) => fetchDetail(iri)),
      );

      if (generation !== generationRef.current) return [];
      const newNeighborIris: string[] = [];
      for (const result of results) {
        if (result.status === "fulfilled" && result.value) {
          const detail = result.value;
          for (const parentIri of detail.parent_iris) {
            if (!resolvedNodesRef.current.has(parentIri)) {
              newNeighborIris.push(parentIri);
            }
          }
          for (const eqIri of detail.equivalent_iris ?? []) {
            if (!resolvedNodesRef.current.has(eqIri)) {
              newNeighborIris.push(eqIri);
            }
          }
          for (const djIri of detail.disjoint_iris ?? []) {
            if (!resolvedNodesRef.current.has(djIri)) {
              newNeighborIris.push(djIri);
            }
          }
          for (const seeAlsoIri of referenceTargets(detail)) {
            if (!resolvedNodesRef.current.has(seeAlsoIri)) {
              newNeighborIris.push(seeAlsoIri);
            }
          }
        }
      }
      return [...new Set(newNeighborIris)];
    },
    [fetchDetail, referenceTargets],
  );

  /**
   * Resolve full ancestry for all currently resolved class nodes.
   * Calls the ancestors endpoint for each class, adds missing ancestor nodes.
   */
  const resolveAncestry = useCallback(async () => {
    const generation = generationRef.current;
    const classIris = [...resolvedNodesRef.current.keys()];
    const MAX_ANCESTOR_CALLS = 50;
    let callCount = 0;

    // Collect all ancestor IRIs we need to resolve
    const ancestorIrisToResolve = new Set<string>();

    await Promise.allSettled(
      classIris.map(async (iri) => {
        if (callCount >= MAX_ANCESTOR_CALLS) return;
        callCount++;
        try {
          const response = await projectOntologyApi.getClassAncestors(
            projectId,
            iri,
            accessToken,
            branch,
          );
          if (generation !== generationRef.current) return;
          for (const node of response.nodes) {
            if (!resolvedNodesRef.current.has(node.iri) && !failedIrisRef.current.has(node.iri)) {
              ancestorIrisToResolve.add(node.iri);
            }
          }
        } catch {
          // Ancestors endpoint failed — skip this node
        }
      }),
    );

    // Fetch full details for discovered ancestors
    if (generation === generationRef.current && ancestorIrisToResolve.size > 0) {
      await Promise.allSettled(
        [...ancestorIrisToResolve].map((iri) => fetchDetail(iri)),
      );
    }
  }, [projectId, accessToken, branch, fetchDetail]);

  /** Collect all IRIs referenced by resolved nodes that are still unresolved. */
  const getUnresolvedReferenced = useCallback((): string[] => {
    const referenced = new Set<string>();
    for (const detail of resolvedNodesRef.current.values()) {
      for (const iri of detail.parent_iris) referenced.add(iri);
      for (const iri of detail.equivalent_iris ?? []) referenced.add(iri);
      for (const iri of detail.disjoint_iris ?? []) referenced.add(iri);
      for (const iri of referenceTargets(detail)) referenced.add(iri);
    }
    return [...referenced].filter(
      (iri) => !resolvedNodesRef.current.has(iri) && !failedIrisRef.current.has(iri),
    );
  }, [referenceTargets]);

  /**
   * Resolve labels for non-class entities (individuals, properties) via search API.
   * Searches by each IRI's local name and matches by exact IRI in results.
   */
  const resolveNonClassLabels = useCallback(async () => {
    const generation = generationRef.current;
    const needLabels = [...failedIrisRef.current].filter(
      (iri) => !nonClassLabelsRef.current.has(iri),
    );
    if (needLabels.length === 0) return;

    await Promise.allSettled(
      needLabels.map(async (iri) => {
        try {
          const localName = getLocalName(iri);
          const response = await projectOntologyApi.searchEntities(
            projectId,
            localName,
            accessToken,
            branch,
          );
          if (generation !== generationRef.current) return;
          const match = response.results.find((r) => r.iri === iri);
          if (match) {
            nonClassLabelsRef.current.set(iri, {
              label: match.label || getLocalName(iri),
              entityType: match.entity_type,
            });
          }
        } catch {
          // Search failed for this IRI — label will fall back to getLocalName
        }
      }),
    );
  }, [projectId, accessToken, branch]);

  const buildGraph = useCallback(
    (focus: string) => {
      // Merge all label sources: caller hints + non-class entity labels
      let mergedHints = labelHints;
      let entityTypes: Map<string, string> | undefined;
      if (nonClassLabelsRef.current.size > 0) {
        mergedHints = new Map(labelHints);
        entityTypes = new Map();
        for (const [iri, info] of nonClassLabelsRef.current) {
          if (!mergedHints.has(iri)) mergedHints.set(iri, info.label);
          entityTypes.set(iri, info.entityType);
        }
      }
      // External = a seeAlso/isDefinedBy target that is a well-known vocabulary
      // IRI or that the class API does not know (404) and the search did not
      // identify as another entity. The builder never marks structure external.
      const external = new Set<string>();
      for (const detail of resolvedNodesRef.current.values()) {
        for (const target of getSeeAlsoIris(detail)) {
          if (resolvedNodesRef.current.has(target) || nonClassLabelsRef.current.has(target)) continue;
          if (wellKnownTargetsRef.current.has(target) || notFoundIrisRef.current.has(target)) external.add(target);
        }
      }
      externalIrisRef.current = external;
      const details = buildGraphFromClassDetail(focus, resolvedNodesRef.current, mergedHints, entityTypes, external);
      const server = serverGraphRef.current;
      const data = server ? mergeGraphData(server, details) : details;
      setGraphData(data);
      const serverOnly = server?.nodes.filter(node => !resolvedNodesRef.current.has(node.id)) ?? [];
      setResolvedCount(resolvedNodesRef.current.size + serverOnly.length);
    },
    [labelHints],
  );

  // Initial load when focus changes
  useEffect(() => {
    const generation = ++generationRef.current;
    resolvedNodesRef.current = new Map();
    failedIrisRef.current = new Set();
    externalIrisRef.current = new Set();
    wellKnownTargetsRef.current = new Set();
    const scope = `${projectId}|${branch ?? ""}`;
    if (notFoundScopeRef.current !== scope) {
      notFoundScopeRef.current = scope;
      notFoundIrisRef.current = notFoundFor(scope);
    }
    nonClassLabelsRef.current = new Map();
    pendingRef.current = new Map();
    setResolvedCount(0);
    setGraphData(null);
    serverGraphRef.current = null;
    setError(null);
    if (!focusIri) {
      setIsLoading(false);
      return;
    }

    const focus = focusIri;
    const controller = new AbortController();
    const { signal } = controller;

    async function loadGraph() {
      setIsLoading(true);

      try {
        const server = await getEntityGraph(projectId, focus, { branch, token: accessToken, signal });
        if (signal.aborted) return;
        serverGraphRef.current = server;

        // Class details add relationships outside the server traversal and
        // preserve expandable nodes, external links, and deprecation metadata.
        // They also build the whole graph when the API serves no graph route.
        const focusDetail = await fetchDetail(focus);
        if (signal.aborted) return;
        if (!focusDetail) {
          if (!server) throw new Error("No graph source answered for the selected class");
          buildGraph(focus);
          return;
        }

        // Depth 1: immediate neighbors (including seeAlso/isDefinedBy targets)
        const depth1Iris = [
          ...focusDetail.parent_iris,
          ...(focusDetail.equivalent_iris ?? []),
          ...(focusDetail.disjoint_iris ?? []),
          ...referenceTargets(focusDetail),
        ];
        const depth2Candidates = await fetchNeighbors(depth1Iris);
        if (signal.aborted) return;

        // Depth 2: neighbors of neighbors (if initialDepth >= 2)
        if (initialDepth >= 2 && depth2Candidates.length > 0) {
          await fetchNeighbors(depth2Candidates);
          if (signal.aborted) return;
        }

        // Label resolution pass: fetch details for any remaining unresolved
        // relationship targets so graph nodes show labels instead of opaque IDs
        const unresolved = getUnresolvedReferenced();
        if (unresolved.length > 0) {
          await Promise.allSettled(unresolved.map((iri) => fetchDetail(iri)));
          if (signal.aborted) return;
        }

        // Ancestry resolution: trace all displayed classes back to root
        await resolveAncestry();
        if (signal.aborted) return;

        // Resolve labels for non-class entities (individuals/properties)
        if (failedIrisRef.current.size > 0) {
          await resolveNonClassLabels();
          if (signal.aborted) return;
        }

        buildGraph(focus);
      } catch {
        if (!signal.aborted) setError("Could not load the relationship graph.");
      } finally {
        if (!signal.aborted) setIsLoading(false);
      }
    }

    loadGraph();
    return () => {
      controller.abort();
      generationRef.current = generation + 1;
    };
  }, [focusIri, accessToken, branch, fetchDetail, fetchNeighbors, getUnresolvedReferenced, referenceTargets, resolveAncestry, resolveNonClassLabels, buildGraph, initialDepth, projectId, resetRevision]);

  const expandNode = useCallback(
    async (iri: string) => {
      if (!focusIri) return;
      // An external link node has nothing to expand; its 404 stays cached.
      if (externalIrisRef.current.has(iri)) return;
      const generation = generationRef.current;
      failedIrisRef.current.delete(iri);
      notFoundIrisRef.current.delete(iri);
      setIsLoading(true);

      try {
        const detail = await fetchDetail(iri);
        if (generation !== generationRef.current) return;
        if (detail) {
          const neighborIris = [
            ...detail.parent_iris,
            ...(detail.equivalent_iris ?? []),
            ...(detail.disjoint_iris ?? []),
            ...referenceTargets(detail),
          ];
          await fetchNeighbors(neighborIris);
          if (generation !== generationRef.current) return;

          // Label resolution pass for newly discovered relationship targets
          const unresolved = getUnresolvedReferenced();
          if (unresolved.length > 0) {
            await Promise.allSettled(unresolved.map((i) => fetchDetail(i)));
            if (generation !== generationRef.current) return;
          }

          // Ancestry resolution for newly discovered nodes
          await resolveAncestry();
          if (generation !== generationRef.current) return;

          // Resolve labels for non-class entities
          if (failedIrisRef.current.size > 0) {
            await resolveNonClassLabels();
            if (generation !== generationRef.current) return;
          }
        }

        buildGraph(focusIri);
      } finally {
        if (generation === generationRef.current) setIsLoading(false);
      }
    },
    [focusIri, fetchDetail, fetchNeighbors, getUnresolvedReferenced, referenceTargets, resolveAncestry, resolveNonClassLabels, buildGraph],
  );

  const resetGraph = useCallback(() => {
    generationRef.current++;
    pendingRef.current = new Map();
    setResetRevision((revision) => revision + 1);
    resolvedNodesRef.current = new Map();
    failedIrisRef.current = new Set();
    externalIrisRef.current = new Set();
    wellKnownTargetsRef.current = new Set();
    notFoundIrisRef.current.clear();
    nonClassLabelsRef.current = new Map();
    setGraphData(null);
    setError(null);
    setResolvedCount(0);
  }, []);

  return { graphData, isLoading, error, expandNode, resetGraph, resolvedCount };
}
