import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getEntityGraph } from "@/lib/api/graph";

const focus = "https://example.test/classes?lang=en#Focus";
const parent = "https://example.test/Parent";
const body = {
  focus_iri: focus,
  focus_label: "Focus",
  nodes: [
    { id: focus, iri: focus, label: "Focus", node_type: "focus", child_count: null },
    { id: parent, iri: parent, label: "Parent", node_type: "secondary_root", child_count: 1 },
  ],
  edges: [{ id: "edge", source: parent, target: focus, edge_type: "subClassOf" }],
  truncated: false,
  total_concept_count: 2,
};
const fetcher = vi.fn<typeof fetch>();

beforeEach(() => {
  fetcher.mockReset();
  vi.stubGlobal("fetch", fetcher);
});
afterEach(() => vi.unstubAllGlobals());

describe("getEntityGraph", () => {
  it("uses the current route and maps the response for the web graph layout", async () => {
    fetcher.mockResolvedValueOnce(Response.json(body));

    await expect(getEntityGraph("project", focus, { branch: "draft/my branch", token: "fixture" }))
      .resolves.toEqual({
        nodes: [
          { id: focus, label: "Focus", nodeType: "focus" },
          { id: parent, label: "Parent", nodeType: "root", childCount: 1 },
        ],
        edges: [{ id: "edge", source: focus, target: parent, edgeType: "subClassOf" }],
      });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [request, init] = fetcher.mock.calls[0];
    const url = new URL(String(request));
    expect(url.pathname).toBe("/api/v1/projects/project/ontology/classes/graph");
    expect(url.searchParams.get("class_iri")).toBe(focus);
    expect(url.searchParams.get("branch")).toBe("draft/my branch");
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer fixture");
  });

  it("keeps an object-property edge as a relation named by its label", async () => {
    const other = "https://example.test/Vet";
    fetcher.mockResolvedValueOnce(Response.json({
      ...body,
      nodes: [...body.nodes, { id: other, iri: other, label: "Vet", node_type: "class" }],
      edges: [
        { id: "labelled", source: focus, target: other, edge_type: "objectProperty", label: "treated by" },
        { id: "bare", source: focus, target: other, edge_type: "https://example.test/props#housedIn" },
        { id: "see", source: focus, target: other, edge_type: "seeAlso", label: "rdfs:seeAlso" },
      ],
    }));

    const graph = await getEntityGraph("project", focus);
    expect(graph?.edges).toEqual([
      { id: "labelled", source: focus, target: other, edgeType: "relation", label: "treated by" },
      { id: "bare", source: focus, target: other, edgeType: "relation", label: "housed in" },
      { id: "see", source: focus, target: other, edgeType: "seeAlso" },
    ]);
  });

  it("tries the legacy route once when the current route returns 404", async () => {
    fetcher
      .mockResolvedValueOnce(Response.json({ detail: "Not Found" }, { status: 404 }))
      .mockResolvedValueOnce(Response.json(body));

    await expect(getEntityGraph("project", focus, { branch: "draft/one", token: "fixture" }))
      .resolves.toMatchObject({ nodes: [{ id: focus }, { id: parent }] });

    expect(fetcher).toHaveBeenCalledTimes(2);
    const [request, init] = fetcher.mock.calls[1];
    const url = new URL(String(request));
    expect(url.pathname).toBe(`/api/v1/projects/project/ontology/graph/${encodeURIComponent(focus)}`);
    expect(url.searchParams.has("class_iri")).toBe(false);
    expect(url.searchParams.get("branch")).toBe("draft/one");
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer fixture");
  });

  it("resolves null when neither route serves a graph, so the caller can build one from class lookups", async () => {
    fetcher.mockImplementation(async () => Response.json({ detail: "Not Found" }, { status: 404 }));
    await expect(getEntityGraph("project", focus)).resolves.toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("surfaces a legacy-route 500 after the current route returns 404", async () => {
    fetcher
      .mockResolvedValueOnce(Response.json({ detail: "Not Found" }, { status: 404 }))
      .mockResolvedValueOnce(Response.json({ detail: "Server error" }, { status: 500 }));
    await expect(getEntityGraph("project", focus)).rejects.toMatchObject({ status: 500 });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("surfaces 500 without requesting the legacy route", async () => {
    fetcher.mockResolvedValueOnce(Response.json({ detail: "Server error" }, { status: 500 }));
    await expect(getEntityGraph("project", focus)).rejects.toMatchObject({ status: 500 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each([
    () => new Response("invalid JSON"),
    () => Response.json({ ...body, edges: null }),
    () => Response.json({ ...body, nodes: [{ id: focus, label: "Focus", node_type: "unknown" }] }),
  ])("rejects a malformed success response without falling back (case %#)", async makeResponse => {
    fetcher.mockResolvedValueOnce(makeResponse());
    await expect(getEntityGraph("project", focus)).rejects.toThrow("Invalid graph response");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
