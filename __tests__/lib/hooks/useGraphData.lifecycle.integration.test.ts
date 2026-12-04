import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearGraphLookupCache, useGraphData } from '@/lib/hooks/useGraphData';

const iri = (value: string) => `https://example.invalid/${value}`;
const detail = (name: string, parent_iris: string[] = []) => ({ iri: iri(name), labels: [{ value: name, lang: 'en' }], comments: [], annotations: [], parent_iris, equivalent_iris: null, disjoint_iris: null, deprecated: false });
const graph = (url: URL) => Response.json({
  focus_iri: url.searchParams.get('class_iri'), focus_label: '', nodes: [], edges: [],
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); clearGraphLookupCache(); });

describe('graph lifecycle through HTTP, neighbor resolution and graph construction', () => {
  it.each(['focus', 'neighbor', 'depth-two', 'label-resolution', 'ancestry', 'search'])('does not publish the old graph after changing focus during %s resolution', async phase => {
    let release!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { release = resolve; });
    let paused = false;
    const deepNeighbor = phase === 'depth-two' || phase === 'label-resolution';
    const delayedName = phase === 'focus' ? 'Old' : deepNeighbor ? 'Grandparent' : 'Parent';
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      const path = decodeURIComponent(url.pathname);
      if (path.endsWith('/classes/graph')) return graph(url);
      if (path.includes('/classes/')) {
        const name = path.split('/').at(-1)!;
        if ((phase === 'focus' && name === 'Old') || (phase === 'neighbor' && name === 'Parent') || (deepNeighbor && name === 'Grandparent')) { paused = true; return pending; }
        if (phase === 'search' && name === 'Parent') return Response.json({ detail: 'Not a class' }, { status: 404 });
        return Response.json(detail(name, name === 'Old' ? [iri('Parent')] : name === 'Parent' && deepNeighbor ? [iri('Grandparent')] : []));
      }
      if (path.endsWith('/ancestors')) {
        if (phase === 'ancestry' && path.includes(iri('Old'))) { paused = true; return pending; }
        return Response.json({ nodes: [] });
      }
      if (path.endsWith('/search')) { paused = true; return pending; }
      throw new Error(`Unexpected request: ${path}`);
    }));
    const { result, rerender } = renderHook(({ focus }) => useGraphData({ focusIri: iri(focus), projectId: 'project', initialDepth: phase === 'depth-two' ? 2 : 1 }), { initialProps: { focus: 'Old' } });
    await waitFor(() => expect(paused).toBe(true));
    rerender({ focus: 'Current' });
    await waitFor(() => expect(result.current.graphData?.nodes.some(node => node.id === iri('Current'))).toBe(true));
    await act(async () => { release(Response.json(phase === 'ancestry' ? { nodes: [] } : phase === 'search' ? { results: [] } : detail(delayedName))); });
    expect(result.current.graphData?.nodes.map(node => node.id)).toEqual([iri('Current')]);
    expect(result.current.isLoading).toBe(false);
  });

  it('reports an error when neither graph endpoint serves the selected class', async () => {
    const fetcher = vi.fn(async () => Response.json({ detail: 'Missing' }, { status: 404 })); vi.stubGlobal('fetch', fetcher);
    const { result } = renderHook(() => useGraphData({ focusIri: iri('Missing'), projectId: 'project' }));
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.graphData).toBeNull();
    expect(result.current.error).toBe('Could not load the relationship graph.');
    expect(result.current.resolvedCount).toBe(0);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('builds the graph from class lookups when the API serves no graph route', async () => {
    const graphRequests: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      const path = decodeURIComponent(new URL(String(input)).pathname);
      if (path.endsWith('/classes/graph') || path.includes('/ontology/graph/')) {
        graphRequests.push(path);
        return Response.json({ detail: 'Not Found' }, { status: 404 });
      }
      if (path.endsWith('/ancestors')) return Response.json({ nodes: [] });
      if (path.endsWith('/search')) return Response.json({ results: [] });
      const name = path.split('/').at(-1)!;
      return Response.json(detail(name, name === 'Focus' ? [iri('Parent')] : []));
    }));
    const { result } = renderHook(() => useGraphData({ focusIri: iri('Focus'), projectId: 'project' }));
    await waitFor(() => expect(result.current.graphData).not.toBeNull());
    expect(result.current.error).toBeNull();
    expect(graphRequests).toHaveLength(2);
    expect(result.current.graphData?.nodes.map(node => node.id).sort()).toEqual([iri('Focus'), iri('Parent')]);
    expect(result.current.graphData?.edges).toEqual([
      expect.objectContaining({ source: iri('Focus'), target: iri('Parent'), edgeType: 'subClassOf' }),
    ]);
  });

  it('aborts a pending graph request on unmount without starting class lookups', async () => {
    let release!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { release = resolve; });
    const fetcher = vi.fn<typeof fetch>(() => pending); vi.stubGlobal('fetch', fetcher);
    const { unmount } = renderHook(() => useGraphData({ focusIri: iri('Old'), projectId: 'project' }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledOnce()); unmount();
    expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true);
    await act(async () => { release(graph(new URL(String(fetcher.mock.calls[0][0])))); });
    expect(fetcher).toHaveBeenCalledOnce();
  });
});


describe('graph recovery and request capacity', () => {
  it('retries an explicitly expanded failed node and reloads after reset', async () => {
    let available = false;
    let focusCalls = 0;
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      const path = decodeURIComponent(url.pathname);
      if (path.endsWith('/classes/graph')) return graph(url);
      if (path.endsWith('/ancestors')) return Response.json({ nodes: [] });
      if (path.endsWith('/search')) return Response.json({ results: [] });
      const name = path.split('/').at(-1)!;
      if (name === 'Focus') { focusCalls++; return Response.json(detail(name, [iri('Parent')])); }
      return available ? Response.json(detail(name)) : Response.json({ detail: 'Missing' }, { status: 404 });
    }));
    const { result } = renderHook(() => useGraphData({ focusIri: iri('Focus'), projectId: 'project' }));
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.resolvedCount).toBe(1);
    available = true;
    await act(async () => { await result.current.expandNode(iri('Parent')); });
    expect(result.current.resolvedCount).toBe(2);
    act(() => result.current.resetGraph());
    await waitFor(() => expect(focusCalls).toBe(2));
    await waitFor(() => expect(result.current.resolvedCount).toBe(2));
  });

  it('reserves capacity for parallel requests and deduplicates repeated references', async () => {
    let detailCalls = 0;
    const parents = Array.from({ length: 150 }, (_, index) => iri(`Parent${index}`));
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      const path = decodeURIComponent(url.pathname);
      if (path.endsWith('/classes/graph')) return graph(url);
      if (path.endsWith('/ancestors')) return Response.json({ nodes: [] });
      const name = path.split('/').at(-1)!;
      detailCalls++;
      return Response.json(detail(name, name === 'Focus' ? [...parents, ...parents] : []));
    }));
    const { result } = renderHook(() => useGraphData({ focusIri: iri('Focus'), projectId: 'project' }));
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.resolvedCount).toBe(100);
    expect(detailCalls).toBe(100);
  });

  it('does not allow an old expansion to contaminate the new focus cache', async () => {
    let release!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { release = resolve; });
    let paused = false;
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      const path = decodeURIComponent(url.pathname);
      if (path.endsWith('/classes/graph')) return graph(url);
      if (path.endsWith('/ancestors')) return Response.json({ nodes: [] });
      const name = path.split('/').at(-1)!;
      if (name === 'Expansion') { paused = true; return pending; }
      return Response.json(detail(name));
    }));
    const { result, rerender } = renderHook(({ focus }) => useGraphData({ focusIri: iri(focus), projectId: 'project' }), { initialProps: { focus: 'Old' } });
    await waitFor(() => expect(result.current.resolvedCount).toBe(1));
    let expansion!: Promise<void>;
    act(() => { expansion = result.current.expandNode(iri('Expansion')) as unknown as Promise<void>; });
    await waitFor(() => expect(paused).toBe(true));
    rerender({ focus: 'Current' });
    await waitFor(() => expect(result.current.graphData?.nodes[0]?.id).toBe(iri('Current')));
    await act(async () => { release(Response.json(detail('Expansion'))); await expansion; });
    await act(async () => { await result.current.expandNode(iri('Current')); });
    expect(result.current.graphData?.nodes.map(node => node.id)).toEqual([iri('Current')]);
    expect(result.current.resolvedCount).toBe(1);
  });
});
