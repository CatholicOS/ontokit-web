import { Provider as TooltipProvider } from "@radix-ui/react-tooltip";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ReviewChangeRow } from "@/components/review/ReviewChangeRow";
import type { CompareItem } from "@/lib/api/compare";
import { buildDemoItems } from "@/lib/compare/fixtures";

const review = vi.hoisted(() => ({
  session: { blocked: false, busy: false, decide: vi.fn() },
  state: { change: null },
  current: undefined as CompareItem | undefined,
  focusRequest: 0,
  canReview: true,
  selectChange: vi.fn(),
  guard: (action: () => void) => action(),
}));
vi.mock("@/components/review/ReviewModeProvider", () => ({
  useReviewMode: () => review,
}));

describe("inline change row", () => {
  it("moves focus for each navigation request even when the change id stays the same", () => {
    const item = buildDemoItems()[0];
    review.current = item;
    const view = render(<ReviewChangeRow item={item} />, { wrapper: TooltipProvider });
    const row = screen.getByRole("group", { name: /Label added, Spanish/ });
    expect(document.activeElement).not.toBe(row);
    review.focusRequest++;
    view.rerender(<ReviewChangeRow item={item} />);
    expect(document.activeElement).toBe(row);
    within(row).getByRole("button", { name: /^Accept/ }).focus();
    review.focusRequest++;
    view.rerender(<ReviewChangeRow item={item} />);
    expect(document.activeElement).toBe(row);
  });

  it("leaves focus where a pointer put it on a row that mounted after an earlier Next", () => {
    const [first, second] = buildDemoItems();
    review.current = first;
    review.focusRequest = 5;
    const view = render(<ReviewChangeRow item={second} />, { wrapper: TooltipProvider });
    const row = screen.getByRole("group");
    const accept = within(row).getByRole("button", { name: /^Accept/ });
    accept.focus();
    review.current = second;
    view.rerender(<ReviewChangeRow item={second} />);
    expect(document.activeElement).toBe(accept);
    view.unmount();
    review.focusRequest = 0;
  });

  it("does not take focus again when it mounts after its step was already answered", () => {
    const item = buildDemoItems()[0];
    const shared = review as typeof review & { focusServed?: { current: number } };
    shared.focusServed = { current: 0 };
    review.current = item;
    review.focusRequest = 1;
    // Next landed here: the row that mounts takes focus once.
    const first = render(<ReviewChangeRow item={item} />, { wrapper: TooltipProvider });
    expect(document.activeElement).toBe(screen.getByRole("group"));
    first.unmount();
    // The reviewer went to the tree and came back to this class: focus stays where they are.
    const elsewhere = document.body.appendChild(document.createElement("button"));
    elsewhere.focus();
    const again = render(<ReviewChangeRow item={item} />, { wrapper: TooltipProvider });
    expect(document.activeElement).toBe(elsewhere);
    again.unmount();
    elsewhere.remove();
    delete shared.focusServed;
    review.focusRequest = 0;
    review.current = undefined;
  });

  it("offers only decision actions on a literal removal, even with AI origin", () => {
    const proposal = buildDemoItems()[0];
    const item: CompareItem = { ...proposal, change_type: "label_removed", before: proposal.after, after: null };
    render(<ReviewChangeRow item={item} />, { wrapper: TooltipProvider });
    const row = screen.getByRole("group", { name: /Label removed, Spanish/ });
    expect(within(row).getByText("Contrato")).toBeTruthy();
    expect(within(row).getByText("Removed")).toBeTruthy();
    expect(within(row).getByText("After: None")).toBeTruthy();
    expect(within(row).getAllByRole("button").map((button) => button.textContent)).toEqual(["Accept", "Reject"]);
    fireEvent.click(within(row).getByRole("button", { name: /^Reject/ }));
    expect(review.session.decide).toHaveBeenCalledWith(item, "rejected");
  });
});
