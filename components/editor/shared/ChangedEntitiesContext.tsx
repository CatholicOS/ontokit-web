"use client";

import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import type { ChangedEntity } from "@/lib/hooks/useChangedEntities";
import type { EntityTreeNode, ReviewRowInfo } from "@/lib/ontology/types";

type Entries = ReadonlyMap<string, ChangedEntity>;
const emptyEntries: Entries = new Map();

function createChangedEntitiesStore<Entry>(entries: ReadonlyMap<string, Entry>) {
  const listeners = new Map<string, Set<() => void>>();

  return {
    get: (iri: string) => entries.get(iri),
    subscribe(iri: string, notify: () => void) {
      const subscribers = listeners.get(iri) ?? new Set();
      subscribers.add(notify);
      listeners.set(iri, subscribers);
      return () => {
        subscribers.delete(notify);
        if (subscribers.size === 0) listeners.delete(iri);
      };
    },
    replace(next: ReadonlyMap<string, Entry>) {
      const previous = entries;
      entries = next;
      for (const [iri, subscribers] of listeners) {
        if (previous.get(iri) !== next.get(iri)) {
          for (const notify of subscribers) notify();
        }
      }
    },
  };
}

const ChangedEntitiesContext = createContext<ReturnType<typeof createChangedEntitiesStore<ChangedEntity>> | null>(null);
const noServerEntry = () => undefined;
const noSubscription = () => {};

export function ChangedEntitiesProvider({ entries = emptyEntries, children }: { entries?: Entries; children: ReactNode }) {
  const [store] = useState(() => createChangedEntitiesStore(entries));
  useLayoutEffect(() => store.replace(entries), [store, entries]);

  return <ChangedEntitiesContext.Provider value={store}>{children}</ChangedEntitiesContext.Provider>;
}

export function useHasChangedEntitiesProvider() {
  return useContext(ChangedEntitiesContext) !== null;
}

export function useChangedEntity(iri: string) {
  const store = useContext(ChangedEntitiesContext);
  const subscribe = useCallback((notify: () => void) => store?.subscribe(iri, notify) ?? noSubscription, [store, iri]);
  const getSnapshot = useCallback(() => store?.get(iri), [store, iri]);

  return useSyncExternalStore(subscribe, getSnapshot, noServerEntry);
}

// ---- Review mode (KTD11): the same per-row subscription, fed by the review tree ----

/** What a tree row may do in review. The provider supplies it, so rows stay unaware of the session. */
export interface ReviewRowActions {
  /** Editors decide; everyone else reads the marks. */
  canDecide: boolean;
  /** Decide every matching undecided change on this entity and beneath it; opens the confirmation. */
  bulk: (decision: "accepted" | "rejected", iri: string) => void;
  /** Load a row's children again after a failure. */
  retry: (rowId: string) => void;
}

interface ReviewRows {
  store: ReturnType<typeof createChangedEntitiesStore<ReviewRowInfo>>;
  actions: ReviewRowActions;
}

const ReviewRowsContext = createContext<ReviewRows | null>(null);
const emptyMarks: ReadonlyMap<string, ReviewRowInfo> = new Map();

/**
 * Review marks for a tree. A pruned tree carries each row's mark on the node;
 * `marks` covers a tree that is not pruned, by entity. While this provider is
 * mounted the 7-day recent-changes marks stand down.
 */
export function ReviewRowsProvider({ marks = emptyMarks, actions, children }: {
  marks?: ReadonlyMap<string, ReviewRowInfo>;
  actions: ReviewRowActions;
  children: ReactNode;
}) {
  const [store] = useState(() => createChangedEntitiesStore(marks));
  useLayoutEffect(() => store.replace(marks), [store, marks]);
  const value = useMemo(() => ({ store, actions }), [store, actions]);
  return (
    <ReviewRowsContext.Provider value={value}>
      <ChangedEntitiesContext.Provider value={null}>{children}</ChangedEntitiesContext.Provider>
    </ReviewRowsContext.Provider>
  );
}

/** A row's review mark and actions; both `undefined` outside review. */
export function useReviewRow(node: Pick<EntityTreeNode, "iri" | "review">) {
  const context = useContext(ReviewRowsContext);
  const store = context?.store;
  const subscribe = useCallback((notify: () => void) => store?.subscribe(node.iri, notify) ?? noSubscription, [store, node.iri]);
  const getSnapshot = useCallback(() => store?.get(node.iri), [store, node.iri]);
  const byEntity = useSyncExternalStore(subscribe, getSnapshot, noServerEntry);
  return { info: context ? node.review ?? byEntity : undefined, actions: context?.actions };
}
