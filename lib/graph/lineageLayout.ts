import { edgeLabel, type GraphView, type GraphViewNode } from "./lineage";
import type { OntologyGraphEdge } from "./types";

export type GraphDirection = "TB" | "LR";

export interface Rect { x: number; y: number; width: number; height: number }
export interface Point { x: number; y: number }

export interface EdgeGeometry {
  /** SVG path from the edge's source to its target. */
  path: string;
  /** The points the path passes through, source first. */
  points: Point[];
  label: Rect & { text: string };
  /** Arrowhead tip and heading (degrees, 0 = pointing right); absent for symmetric relations. */
  arrow?: Point & { angle: number };
}

export interface LineageLayout {
  direction: GraphDirection;
  focusId: string;
  nodes: Map<string, Rect>;
  edges: Map<string, EdgeGeometry>;
  bounds: Rect;
  /** The focus row: siblings to one side, related classes to the other. */
  band: Rect;
}

export const NODE_SIZE = { width: 216, height: 60 };
export const FOCUS_SIZE = { width: 256, height: 76 };
const LABEL_HEIGHT = 22;
const VIRTUAL_CROSS = 28;
const PAIR_SPREAD = 26;

/** Estimated width of a 12px medium label pill. */
export function labelWidth(text: string): number {
  return Math.ceil(text.length * 6.9) + 18;
}

// The layout works in abstract coordinates: `c` runs across a layer, `l` runs
// from ancestors to descendants. Top-down maps (c, l) to (x, y); left-right
// maps it to (y, x).
interface Item { id: string; c: number; l: number; cs: number; ls: number; label: string; virtual?: boolean }
interface CL { c: number; l: number }

const overlaps = (a: Rect, b: Rect, pad = 0) =>
  a.x < b.x + b.width + pad && b.x < a.x + a.width + pad && a.y < b.y + b.height + pad && b.y < a.y + a.height + pad;

function cubicAt(p0: CL, p1: CL, p2: CL, p3: CL, t: number): CL {
  const u = 1 - t;
  const f = (a: number, b: number, c: number, d: number) => u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
  return { c: f(p0.c, p1.c, p2.c, p3.c), l: f(p0.l, p1.l, p2.l, p3.l) };
}

export function layoutLineage(view: GraphView, direction: GraphDirection = "TB"): LineageLayout {
  const tb = direction === "TB";
  const crossGap = tb ? 32 : 24;
  const layerGap = tb ? 76 : 150;
  const relatedGap = tb ? 168 : 64;
  const size = (node: GraphViewNode) => (node.role === "focus" ? FOCUS_SIZE : NODE_SIZE);
  const cs = (node: GraphViewNode) => (tb ? size(node).width : size(node).height);
  const ls = (node: GraphViewNode) => (tb ? size(node).height : size(node).width);
  const focusLs = tb ? FOCUS_SIZE.height : FOCUS_SIZE.width;
  const nodeLs = tb ? NODE_SIZE.height : NODE_SIZE.width;
  const pitch = focusLs + layerGap;

  const viewNodes = new Map(view.nodes.map(n => [n.id, n]));
  const items = new Map<string, Item>();
  const place = (node: GraphViewNode, c: number, l = node.layer * pitch) =>
    items.set(node.id, { id: node.id, c, l, cs: cs(node), ls: ls(node), label: node.label });

  const focus = viewNodes.get(view.focusId);
  const emptyRect = { x: 0, y: 0, width: 0, height: 0 };
  if (!focus) {
    return { direction, focusId: view.focusId, nodes: new Map(), edges: new Map(), bounds: emptyRect, band: emptyRect };
  }
  place(focus, 0);

  const linked = new Set<string>();
  for (const edge of view.edges) {
    if (edge.edgeType === "subClassOf") continue;
    linked.add(edge.source === view.focusId ? edge.target : edge.source);
  }

  // Focus row: siblings step away to the low side, nearest first.
  let cursor = -cs(focus) / 2;
  for (const node of view.nodes.filter(n => n.role === "sibling")) {
    const centre = cursor - (linked.has(node.id) ? relatedGap : crossGap) - cs(node) / 2;
    place(node, centre);
    cursor = centre - cs(node) / 2;
  }

  // Lineage layers, with a virtual slot wherever a hierarchy edge skips one.
  const layers = new Map<number, Item[]>();
  const nearer = new Map<string, string[]>();
  const chains = new Map<string, string[]>();
  const inLayer = (layer: number, item: Item) => {
    if (!layers.has(layer)) layers.set(layer, []);
    layers.get(layer)!.push(item);
  };
  const pending = new Map<string, Item>();
  for (const node of view.nodes) {
    if (node.role !== "ancestor" && node.role !== "descendant") continue;
    const item: Item = { id: node.id, c: 0, l: node.layer * pitch, cs: cs(node), ls: ls(node), label: node.label };
    pending.set(node.id, item);
    inLayer(node.layer, item);
  }
  const link = (a: string, layerA: number, b: string, layerB: number) => {
    // Record, for the item farther from the focus row, its neighbour nearer to it.
    const [far, near] = Math.abs(layerA) > Math.abs(layerB) ? [a, b] : [b, a];
    if (!nearer.has(far)) nearer.set(far, []);
    nearer.get(far)!.push(near);
  };
  for (const edge of view.edges) {
    if (edge.edgeType !== "subClassOf") continue;
    const source = viewNodes.get(edge.source), target = viewNodes.get(edge.target);
    if (!source || !target || target.layer >= source.layer) continue;
    const chain = [source.id];
    let previous = source.id, previousLayer = source.layer;
    for (let layer = source.layer - 1; layer > target.layer; layer--) {
      const id = `${edge.id}@${layer}`;
      const item: Item = { id, c: 0, l: layer * pitch, cs: VIRTUAL_CROSS, ls: layer === 0 ? focusLs : nodeLs, label: source.label, virtual: true };
      pending.set(id, item);
      inLayer(layer, item);
      link(previous, previousLayer, id, layer);
      chain.push(id);
      previous = id;
      previousLayer = layer;
    }
    // A sibling's edge follows its parent; it must not pull the parent off the focus's axis.
    if (source.role !== "sibling") link(previous, previousLayer, target.id, target.layer);
    chain.push(target.id);
    chains.set(edge.id, chain);
  }

  const order = [...layers.keys()].sort((a, b) => Math.abs(a) - Math.abs(b) || a - b);
  for (const layer of order) {
    const row = layers.get(layer)!;
    if (layer === 0) {
      // Only virtual slots land here: park them on the sibling side, past the last sibling.
      let c = Math.min(...[...items.values()].map(i => i.c - i.cs / 2)) - crossGap;
      for (const item of row) {
        item.c = c - item.cs / 2;
        c = item.c - item.cs / 2 - crossGap;
        items.set(item.id, item);
      }
      continue;
    }
    const desired = new Map(row.map(item => {
      const anchors = (nearer.get(item.id) ?? []).map(id => items.get(id)).filter((i): i is Item => !!i);
      return [item.id, anchors.length ? anchors.reduce((sum, a) => sum + a.c, 0) / anchors.length : 0];
    }));
    row.sort((a, b) => desired.get(a.id)! - desired.get(b.id)! || Number(!!a.virtual) - Number(!!b.virtual) || a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
    let edge = -Infinity;
    for (const item of row) {
      item.c = Math.max(desired.get(item.id)!, edge + crossGap + item.cs / 2);
      edge = item.c + item.cs / 2;
    }
    const shift = row.reduce((sum, item) => sum + desired.get(item.id)! - item.c, 0) / row.length;
    for (const item of row) {
      item.c += shift;
      items.set(item.id, item);
    }
  }

  // Related neighbours stack in one column beside the focus on the high side.
  // A stack taller than the focus band moves out past every lineage row it overlaps.
  const related = view.nodes.filter(n => n.role === "related")
    .sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
  if (related.length > 0) {
    const step = ls(related[0]) + 14;
    const reach = ((related.length - 1) * step + ls(related[0])) / 2;
    let clear = cs(focus) / 2;
    for (const item of items.values()) {
      if (item.id !== focus.id && Math.abs(item.l) - item.ls / 2 < reach && item.c + item.cs / 2 > clear) clear = item.c + item.cs / 2;
    }
    related.forEach((node, index) => {
      place(node, clear + relatedGap + cs(node) / 2, (index - (related.length - 1) / 2) * step);
    });
  }

  const toPoint = ({ c, l }: CL): Point => (tb ? { x: c, y: l } : { x: l, y: c });
  const toRect = (c: number, l: number, cSize: number, lSize: number): Rect => {
    const centre = toPoint({ c, l });
    const width = tb ? cSize : lSize, height = tb ? lSize : cSize;
    return { x: centre.x - width / 2, y: centre.y - height / 2, width, height };
  };

  const nodes = new Map<string, Rect>();
  for (const node of view.nodes) {
    const item = items.get(node.id)!;
    nodes.set(node.id, toRect(item.c, item.l, item.cs, item.ls));
  }

  // Edges: cubic segments through each chain, labels placed clear of cards and of each other.
  const taken: Rect[] = [];
  const edges = new Map<string, EdgeGeometry>();
  const fmt = (n: number) => Math.round(n * 10) / 10;
  type Segment = [CL, CL, CL, CL];
  const MID_FIRST = [0.5, 0.38, 0.62, 0.26, 0.74, 0.16, 0.84];
  // Edges that share a run along the focus row only part ways near their cards.
  const END_FIRST = [0.8, 0.88, 0.7, 0.5, 0.38, 0.26];
  const build = (edge: OntologyGraphEdge, segments: Segment[], arrow: boolean, labelSegments: Segment[], stops = MID_FIRST) => {
    const text = edgeLabel(edge);
    const width = labelWidth(text);
    const candidates: CL[] = [];
    for (const segment of labelSegments) for (const t of stops) candidates.push(cubicAt(...segment, t));
    const boxAt = (at: CL): Rect => {
      const p = toPoint(at);
      return { x: p.x - width / 2, y: p.y - LABEL_HEIGHT / 2, width, height: LABEL_HEIGHT };
    };
    const free = (box: Rect) => ![...nodes.values()].some(r => overlaps(box, r)) && !taken.some(r => overlaps(box, r, 2));
    const box = candidates.map(boxAt).find(free) ?? boxAt(candidates[0]);
    taken.push(box);
    const start = toPoint(segments[0][0]);
    let path = `M ${fmt(start.x)} ${fmt(start.y)}`;
    const points = [start];
    for (const [, c1, c2, end] of segments) {
      const a = toPoint(c1), b = toPoint(c2), e = toPoint(end);
      path += ` C ${fmt(a.x)} ${fmt(a.y)}, ${fmt(b.x)} ${fmt(b.y)}, ${fmt(e.x)} ${fmt(e.y)}`;
      points.push(e);
    }
    const last = segments[segments.length - 1];
    const tip = toPoint(last[3]), from = toPoint(last[2]);
    edges.set(edge.id, {
      path,
      points,
      label: { ...box, text },
      ...(arrow && { arrow: { ...tip, angle: fmt((Math.atan2(tip.y - from.y, tip.x - from.x) * 180) / Math.PI) } }),
    });
  };

  // Parallel relationships between one pair of nodes fan out along the layer axis.
  const pairs = new Map<string, OntologyGraphEdge[]>();
  for (const edge of view.edges) {
    if (edge.edgeType === "subClassOf") continue;
    const key = [edge.source, edge.target].sort().join("|");
    if (!pairs.has(key)) pairs.set(key, []);
    pairs.get(key)!.push(edge);
  }

  for (const edge of view.edges) {
    if (edge.edgeType === "subClassOf") {
      const chain = chains.get(edge.id);
      if (!chain) continue;
      const stops: CL[] = [];
      chain.forEach((id, index) => {
        const item = items.get(id)!;
        // Leave by the side facing the ancestors, arrive on the side facing the descendants.
        if (index > 0) stops.push({ c: item.c, l: item.l + item.ls / 2 });
        if (index < chain.length - 1) stops.push({ c: item.c, l: item.l - item.ls / 2 });
      });
      const segments: Segment[] = [];
      for (let i = 0; i + 1 < stops.length; i++) {
        const a = stops[i], b = stops[i + 1], mid = (a.l + b.l) / 2;
        segments.push([a, { c: a.c, l: mid }, { c: b.c, l: mid }, b]);
      }
      // Labels sit in the gaps between layers (the even segments), nearest the child first.
      build(edge, segments, true, segments.filter((_, i) => i % 2 === 0));
      continue;
    }

    const otherId = edge.source === view.focusId ? edge.target : edge.source;
    const other = items.get(otherId)!, me = items.get(view.focusId)!;
    const group = pairs.get([edge.source, edge.target].sort().join("|"))!;
    const spread = (group.indexOf(edge) - (group.length - 1) / 2) * PAIR_SPREAD;
    const role = viewNodes.get(otherId)!.role;
    const sideways = role === "related" || role === "sibling";
    const sign = other.c >= me.c ? 1 : -1;
    const focusEnd: CL = { c: me.c + (sideways ? sign : 1) * me.cs / 2, l: me.l + spread };
    const otherEnd: CL = sideways
      ? { c: other.c - sign * other.cs / 2, l: other.l + spread }
      : { c: other.c + other.cs / 2, l: other.l + spread };
    let segment: Segment;
    if (sideways) {
      // A distant card: run along the focus row first, then turn in beside the card.
      const far = Math.abs(otherEnd.c - focusEnd.c) > relatedGap + 1;
      const bend = far ? otherEnd.c - sign * relatedGap * 0.78 : (focusEnd.c + otherEnd.c) / 2;
      segment = [focusEnd, { c: bend, l: focusEnd.l }, { c: bend, l: otherEnd.l }, otherEnd];
    } else {
      // A lineage node the focus also cross-references: bow out past both cards.
      const bow = Math.max(focusEnd.c, otherEnd.c) + 96;
      segment = [focusEnd, { c: bow, l: focusEnd.l }, { c: bow, l: otherEnd.l }, otherEnd];
    }
    const labelOn = segment;
    const far = sideways && Math.abs(otherEnd.c - focusEnd.c) > relatedGap + 1;
    if (edge.source !== view.focusId) segment = [segment[3], segment[2], segment[1], segment[0]];
    build(edge, [segment], edge.edgeType === "seeAlso" || edge.edgeType === "relation", [labelOn], far ? END_FIRST : MID_FIRST);
  }

  const boxes = [...nodes.values(), ...[...edges.values()].map(e => e.label)];
  const minX = Math.min(...boxes.map(b => b.x)), minY = Math.min(...boxes.map(b => b.y));
  const maxX = Math.max(...boxes.map(b => b.x + b.width)), maxY = Math.max(...boxes.map(b => b.y + b.height));
  const bounds = { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  const bandHalf = focusLs / 2 + (tb ? 28 : 36);
  const band = tb
    ? { x: bounds.x - 24, y: -bandHalf, width: bounds.width + 48, height: bandHalf * 2 }
    : { x: -bandHalf, y: bounds.y - 24, width: bandHalf * 2, height: bounds.height + 48 };

  return { direction, focusId: view.focusId, nodes, edges, bounds, band };
}

export interface Viewport { x: number; y: number; zoom: number }

/**
 * The default view: the focus node dead centre, zoomed out just far enough to
 * show the whole graph, but never so far that card text stops being legible.
 */
export function focusViewport(
  layout: Pick<LineageLayout, "nodes" | "bounds" | "focusId">,
  container: { width: number; height: number },
  { padding = 28, minZoom = 0.8, maxZoom = 1 } = {},
): Viewport {
  const focus = layout.nodes.get(layout.focusId);
  if (!focus) return { x: 0, y: 0, zoom: 1 };
  const fx = focus.x + focus.width / 2, fy = focus.y + focus.height / 2;
  const { bounds } = layout;
  const halfWidth = Math.max(fx - bounds.x, bounds.x + bounds.width - fx, 1);
  const halfHeight = Math.max(fy - bounds.y, bounds.y + bounds.height - fy, 1);
  const fit = Math.min((container.width / 2 - padding) / halfWidth, (container.height / 2 - padding) / halfHeight);
  const zoom = Math.min(maxZoom, Math.max(minZoom, fit));
  return { x: container.width / 2 - fx * zoom, y: container.height / 2 - fy * zoom, zoom };
}

/**
 * Frame the whole graph: every node inside the container, the graph centred.
 * Review uses this, where the reviewer must see each mark around the class at
 * once. A graph too large to stay legible falls back to the focus-centred view.
 */
export function fitViewport(
  layout: Pick<LineageLayout, "nodes" | "bounds" | "focusId">,
  container: { width: number; height: number },
  { padding = 24, minZoom = 0.25, maxZoom = 1 } = {},
): Viewport {
  const { bounds } = layout;
  if (!layout.nodes.size || bounds.width <= 0 || bounds.height <= 0) return focusViewport(layout, container, { padding, maxZoom });
  const fit = Math.min(
    (container.width - padding * 2) / bounds.width,
    (container.height - padding * 2) / bounds.height,
  );
  if (!(fit >= minZoom)) return focusViewport(layout, container, { padding, minZoom, maxZoom });
  const zoom = Math.min(maxZoom, fit);
  return {
    x: container.width / 2 - (bounds.x + bounds.width / 2) * zoom,
    y: container.height / 2 - (bounds.y + bounds.height / 2) * zoom,
    zoom,
  };
}
