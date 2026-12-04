import { z } from "zod";
import { api, ApiError } from "@/lib/api/client";
import type { GraphData } from "@/lib/graph/types";

const graphResponse = z.object({
  focus_iri: z.string(),
  focus_label: z.string(),
  nodes: z.array(z.object({
    id: z.string(),
    iri: z.string(),
    label: z.string(),
    node_type: z.enum(["focus", "root", "secondary_root", "class", "individual", "property", "external"]),
    child_count: z.number().int().nonnegative().nullish(),
  })),
  edges: z.array(z.object({
    id: z.string(),
    source: z.string(),
    target: z.string(),
    edge_type: z.enum(["subClassOf", "equivalentClass", "disjointWith", "seeAlso"]),
  })),
});

interface GraphRequestOptions {
  branch?: string;
  token?: string;
  signal?: AbortSignal;
}

/**
 * Fetch the server-built graph around a class. Resolves null when neither the
 * current nor the legacy route answers (an API release without a graph route,
 * or an unknown class), so the caller can fall back to class lookups.
 */
export async function getEntityGraph(
  projectId: string,
  classIri: string,
  { branch, token, signal }: GraphRequestOptions = {},
): Promise<GraphData | null> {
  const base = `/api/v1/projects/${projectId}/ontology`;
  const options = {
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    signal,
    retryOn5xx: false,
  };

  async function requestGraph() {
    try {
      return await api.get<unknown>(`${base}/classes/graph`, {
        ...options,
        params: { branch, class_iri: classIri },
      });
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 404 || signal?.aborted) throw error;
      return api.get<unknown>(`${base}/graph/${encodeURIComponent(classIri)}`, {
        ...options,
        params: { branch },
      });
    }
  }

  let body: unknown;
  try {
    body = await requestGraph();
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error("Invalid graph response", { cause: error });
    if (error instanceof ApiError && error.status === 404 && !signal?.aborted) return null;
    throw error;
  }

  const parsed = graphResponse.safeParse(body);
  if (!parsed.success || parsed.data.focus_iri !== classIri) {
    throw new Error("Invalid graph response");
  }

  const { nodes, edges } = parsed.data;
  return {
    nodes: nodes.map(node => ({
      id: node.id,
      label: node.label,
      nodeType: node.node_type === "secondary_root" ? "root" : node.node_type,
      ...(node.child_count != null && { childCount: node.child_count }),
    })),
    // ELK expects subclass edges to point from child to parent.
    edges: edges.map(({ id, source, target, edge_type: edgeType }) =>
      edgeType === "subClassOf"
        ? { id, source: target, target: source, edgeType }
        : { id, source, target, edgeType },
    ),
  };
}
