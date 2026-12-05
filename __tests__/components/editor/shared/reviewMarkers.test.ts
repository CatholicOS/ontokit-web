import { describe, expect, it } from "vitest";
import { PASSAGE, reviewCountText, reviewRowLabel } from "@/components/editor/shared/reviewMarkers";
import type { ReviewRowInfo } from "@/lib/ontology/types";

const info = (patch: Partial<ReviewRowInfo>): ReviewRowInfo => ({
  status: "unchanged", ghost: false, movedFrom: [], movedTo: [], matching: 0, undecided: 0, selfMatching: 0, selfUndecided: 0, ai: false, ...patch,
});

describe("review row words", () => {
  it("explains a branch that is open only because a class moved out of it", () => {
    expect(reviewCountText(info({}), true)).toBe(PASSAGE);
    expect(reviewRowLabel("Payment", info({}), true)).toBe("Payment, no changes here; a class moved out of this branch");
  });

  it("names a property in the property tree", () => {
    expect(reviewRowLabel("has party", info({}), true, "property")).toBe("has party, no changes here; a property moved out of this branch");
  });

  it("leaves the old place of a moved class to its own words", () => {
    const ghost = info({ status: "moved_from", ghost: true, movedTo: ["Contract"] });
    expect(reviewCountText(ghost, false)).toBe("");
    expect(reviewRowLabel("Security deposit", ghost, false)).toBe("Security deposit, no longer here, moved to Contract");
  });

  it("still counts a branch with changes", () => {
    expect(reviewCountText(info({ matching: 4, undecided: 3 }), true)).toBe("3 changes undecided in this branch");
  });
});
