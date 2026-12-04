import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ReviewGraphDetail } from "@/components/review/ReviewGraphDetail";

vi.mock("@/components/review/ReviewModeProvider", () => ({ useReviewMode: () => null }));

describe("ReviewGraphDetail", () => {
  it("renders the detail untouched when it is not docked beside the graph", () => {
    render(<ReviewGraphDetail docked={false} iri="urn:a" label="Court"><p>detail</p></ReviewGraphDetail>);
    expect(screen.getByText("detail")).toBeTruthy();
    expect(screen.queryByRole("region")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("names the region and opens and closes from one button", () => {
    render(<ReviewGraphDetail docked iri="urn:a" label="Court"><p>detail</p></ReviewGraphDetail>);
    const region = screen.getByRole("region", { name: "Changes on Court" });
    expect(region.getAttribute("data-testid")).toBe("review-graph-detail");
    const handle = screen.getByRole("button", { name: "Show changes on Court" });
    expect(handle.getAttribute("aria-expanded")).toBe("false");
    expect(document.getElementById(handle.getAttribute("aria-controls")!)?.textContent).toBe("detail");
    fireEvent.click(handle);
    expect(screen.getByRole("button", { name: "Hide changes on Court" }).getAttribute("aria-expanded")).toBe("true");
    expect(region.getAttribute("data-sheet")).toBe("open");
  });

  it("closes when the selection moves to another class", () => {
    const { rerender } = render(<ReviewGraphDetail docked iri="urn:a" label="Court"><p>detail</p></ReviewGraphDetail>);
    fireEvent.click(screen.getByRole("button", { name: "Show changes on Court" }));
    rerender(<ReviewGraphDetail docked iri="urn:b" label="Judge"><p>detail</p></ReviewGraphDetail>);
    expect(screen.getByRole("button", { name: "Show changes on Judge" }).getAttribute("aria-expanded")).toBe("false");
  });
});
