"use client";

import { useEffect, useState } from "react";
import { projectOntologyApi } from "@/lib/api/client";
import type { SiblingEntry } from "@/lib/graph/lineage";

const MAX_PARENTS = 8;

interface UseGraphSiblingsOptions {
  projectId: string;
  /** The focus class's direct parents. */
  parentIris: string[];
  accessToken?: string;
  branch?: string;
}

/**
 * Children of the focus class's parents, one tree request per parent. The
 * list includes the focus itself; `buildGraphView` filters it out. A failed
 * request only costs that parent's siblings.
 */
export function useGraphSiblings({ projectId, parentIris, accessToken, branch }: UseGraphSiblingsOptions): SiblingEntry[] {
  const [loaded, setLoaded] = useState<{ key: string; entries: SiblingEntry[] }>({ key: "", entries: [] });
  const parentsKey = parentIris.slice(0, MAX_PARENTS).join("\n");
  const key = `${projectId}\n${branch ?? ""}\n${parentsKey}`;

  useEffect(() => {
    if (!parentsKey) return;
    let cancelled = false;
    const parents = parentsKey.split("\n");
    Promise.allSettled(parents.map(parent => projectOntologyApi.getClassChildren(projectId, parent, accessToken, branch)))
      .then(results => {
        if (cancelled) return;
        const entries: SiblingEntry[] = [];
        results.forEach((result, index) => {
          if (result.status !== "fulfilled") return;
          for (const node of result.value.nodes ?? []) {
            entries.push({ id: node.iri, label: node.label, parentId: parents[index], childCount: node.child_count, deprecated: node.deprecated });
          }
        });
        setLoaded({ key, entries });
      });
    return () => { cancelled = true; };
  }, [projectId, accessToken, branch, parentsKey, key]);

  return parentsKey && loaded.key === key ? loaded.entries : EMPTY;
}

const EMPTY: SiblingEntry[] = [];
