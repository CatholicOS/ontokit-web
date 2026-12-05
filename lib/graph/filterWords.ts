import type { GraphNodeReview } from "./types";

/** The words the graph uses for a change the review filters exclude. */
export const OUTSIDE_FILTERS = "outside filters";

/** Whether the review filters are on and match none of the changes on a class. */
export const isOutsideFilters = (review: GraphNodeReview | undefined) => review?.matching?.total === 0;

/** "1 of 3 changes match the filters, 1 to decide" — what the filters leave of a class's changes; "" when they leave all of it. */
export function filterWords(review: GraphNodeReview | undefined): string {
  const matching = review?.matching;
  if (!review || !matching || matching.total >= review.total) return "";
  if (matching.total === 0) {
    return `filtered out: ${review.total === 1 ? "its 1 change sits" : `all ${review.total} of its changes sit`} ${OUTSIDE_FILTERS}`;
  }
  return `${matching.total} of ${review.total} changes match the filters, ${matching.undecided} to decide`;
}
