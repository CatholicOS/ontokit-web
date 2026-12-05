import { TooltipProvider } from "@radix-ui/react-tooltip";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ChangeRow, changeAuthorLabel } from "@/components/changes/ChangeRow";
import type { EntityChange } from "@/lib/api/changes";
import { lease } from "@/__tests__/components/changes/changeFixtures";

function renderRow(item: EntityChange) {
  return render(
    <TooltipProvider>
      <ul>
        <ChangeRow item={item} projectId="project-1" branch="review" referenceTime={Date.parse("2026-11-20T00:00:00Z")} />
      </ul>
    </TooltipProvider>,
  );
}

describe("changeAuthorLabel", () => {
  it("names people, falls back to the ID and keeps System for system work", () => {
    expect(changeAuthorLabel({ user_id: "ada", user_name: "Ada" })).toBe("Ada");
    expect(changeAuthorLabel({ user_id: "ada", user_name: null })).toBe("ada");
    expect(changeAuthorLabel({ user_id: "system", user_name: null })).toBe("System");
  });

  it("returns null when the API withholds the identity", () => {
    expect(changeAuthorLabel({ user_id: null, user_name: null })).toBeNull();
    expect(changeAuthorLabel({ user_id: null })).toBeNull();
    expect(changeAuthorLabel({ user_id: "", user_name: "" })).toBeNull();
  });
});

describe("ChangeRow for a redacted reader", () => {
  it.each([
    { name: "a person's change", origins: ["human" as const], origin: "human" as const },
    { name: "system work", origins: ["system" as const], origin: "system" as const },
  ])("omits author fragments for $name with null identities and no authors", ({ origins, origin }) => {
    const redacted: EntityChange = {
      ...lease,
      origins,
      authors: [],
      event_count: 2,
      events: [
        { ...lease.events[0], id: "e1", user_id: null, user_name: null, origin },
        { ...lease.events[0], id: "e2", user_id: null, user_name: null, origin },
      ],
    };
    const { container } = renderRow(redacted);
    const row = screen.getByRole("link", { name: "Lease" }).closest("li")!;
    fireEvent.click(within(row).getByRole("button", { name: "Details for Lease" }));

    const text = container.textContent ?? "";
    expect(text).not.toMatch(/undefined|null|Unknown author|Run by|Participants/);
    expect(text).not.toMatch(/\bby\s*(,|$)/);
    expect(within(row).getAllByText("Updated")).toHaveLength(2);
  });

  it("drops only the withheld names from a mixed authors list", () => {
    renderRow({
      ...lease,
      authors: [{ user_id: null, user_name: null }, { user_id: "ada", user_name: "Ada" }],
    });
    const row = screen.getByRole("link", { name: "Lease" }).closest("li")!;
    expect(within(row).getByText("Ada")).toBeDefined();
    expect(row.textContent).not.toMatch(/,\s*Ada|Ada\s*,/);
  });
});
