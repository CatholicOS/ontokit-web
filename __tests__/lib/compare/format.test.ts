import { describe, expect, it } from "vitest";
import { entityTypeLabel } from "@/lib/compare/format";

describe("entityTypeLabel", () => {
  it("renders API entity types as sentence-case words", () => {
    expect(entityTypeLabel("object_property")).toBe("Object property");
    expect(entityTypeLabel("class")).toBe("Class");
  });

  it("renders nothing for an untyped entity", () => {
    expect(entityTypeLabel(null)).toBe("");
  });
});
