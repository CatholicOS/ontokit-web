import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const getClassChildren = vi.fn();
vi.mock("@/lib/api/client", () => ({
  projectOntologyApi: { getClassChildren: (...args: unknown[]) => getClassChildren(...args) },
}));

import { useGraphSiblings } from "@/lib/hooks/useGraphSiblings";

const tree = (...names: string[]) => ({ nodes: names.map(name => ({ iri: name, label: name, child_count: 1, deprecated: false })), total_classes: names.length });

describe("useGraphSiblings", () => {
  beforeEach(() => { getClassChildren.mockReset(); });

  it("asks nothing when the focus has no parents", () => {
    const { result } = renderHook(() => useGraphSiblings({ projectId: "p", parentIris: [] }));
    expect(result.current).toEqual([]);
    expect(getClassChildren).not.toHaveBeenCalled();
  });

  it("lists each parent's children with the parent they came from", async () => {
    getClassChildren.mockImplementation(async (_project: string, parent: string) => parent === "Mammal" ? tree("Dog", "Cat") : tree("Dog", "Hamster"));
    const { result } = renderHook(() => useGraphSiblings({ projectId: "p", parentIris: ["Mammal", "Pet"], accessToken: "t", branch: "b" }));
    await waitFor(() => expect(result.current).toHaveLength(4));
    expect(result.current).toContainEqual({ id: "Cat", label: "Cat", parentId: "Mammal", childCount: 1, deprecated: false });
    expect(result.current).toContainEqual(expect.objectContaining({ id: "Hamster", parentId: "Pet" }));
    expect(getClassChildren).toHaveBeenCalledWith("p", "Mammal", "t", "b");
  });

  it("keeps the siblings it could load when one parent's request fails", async () => {
    getClassChildren.mockImplementation(async (_project: string, parent: string) => {
      if (parent === "Pet") throw new Error("down");
      return tree("Cat");
    });
    const { result } = renderHook(() => useGraphSiblings({ projectId: "p", parentIris: ["Mammal", "Pet"] }));
    await waitFor(() => expect(result.current).toHaveLength(1));
  });

  it("drops the previous focus's siblings as soon as the parents change", async () => {
    getClassChildren.mockResolvedValue(tree("Cat"));
    const { result, rerender } = renderHook(({ parents }) => useGraphSiblings({ projectId: "p", parentIris: parents }), { initialProps: { parents: ["Mammal"] } });
    await waitFor(() => expect(result.current).toHaveLength(1));
    getClassChildren.mockReturnValue(new Promise(() => {}));
    rerender({ parents: ["Pet"] });
    expect(result.current).toEqual([]);
  });
});
