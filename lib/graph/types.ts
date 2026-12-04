export type GraphNodeType = "focus" | "class" | "root" | "individual" | "property" | "external" | "unexplored";
/**
 * "relation" carries any other class-to-class link (an object property, for
 * example); its `label` names the property.
 */
export type GraphEdgeType = "subClassOf" | "equivalentClass" | "disjointWith" | "seeAlso" | "relation";

export interface OntologyGraphNode {
  id: string;
  label: string;
  nodeType: GraphNodeType;
  deprecated?: boolean;
  childCount?: number;
  isExpanded?: boolean;
}

export interface OntologyGraphEdge {
  id: string;
  source: string;
  target: string;
  edgeType: GraphEdgeType;
  /** Display name for a "relation" edge; other types have fixed names. */
  label?: string;
}

export interface GraphData {
  nodes: OntologyGraphNode[];
  edges: OntologyGraphEdge[];
}
