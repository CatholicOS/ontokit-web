export type GraphNodeType = "focus" | "class" | "root" | "individual" | "property" | "external" | "unexplored";
/**
 * "relation" carries any other class-to-class link (an object property, for
 * example); its `label` names the property.
 */
export type GraphEdgeType = "subClassOf" | "equivalentClass" | "disjointWith" | "seeAlso" | "relation";

/** What a draft under review does to a class. A moved class changed parents. */
export type GraphChange = "added" | "removed" | "changed" | "moved";

export interface GraphNodeReview {
  change: GraphChange;
  /** Changes on the class, and how many still wait for a decision. */
  total: number;
  undecided: number;
  /** The class has no parent that will reach the pull request. */
  needsParent?: boolean;
  /**
   * Set only while review filters are on: how many of those changes the filters match.
   * A class with `matching.total === 0` sits outside the filters and draws dimmed.
   */
  matching?: { total: number; undecided: number };
}

export interface OntologyGraphNode {
  id: string;
  label: string;
  nodeType: GraphNodeType;
  deprecated?: boolean;
  childCount?: number;
  isExpanded?: boolean;
  /** Set only in review mode, for a class the draft touches. */
  review?: GraphNodeReview;
}

export interface OntologyGraphEdge {
  id: string;
  source: string;
  target: string;
  edgeType: GraphEdgeType;
  /** Display name for a "relation" edge; other types have fixed names. */
  label?: string;
  /** Set only in review mode: the draft adds or removes this link. */
  change?: "added" | "removed";
  /** Review filters are on and match none of the changes behind this link; it draws dimmed. */
  outsideFilters?: boolean;
}

export interface GraphData {
  nodes: OntologyGraphNode[];
  edges: OntologyGraphEdge[];
}
