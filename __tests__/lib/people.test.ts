import { describe, expect, it } from "vitest";
import { isSamePerson, peopleWithheld, personName } from "@/lib/people";

describe("reader privacy helpers", () => {
  it("names a person from the display name, then the ID", () => {
    expect(personName({ name: "Ada Lovelace" }, "u1")).toBe("Ada Lovelace");
    expect(personName({ name: "  " }, "u1")).toBe("u1");
    expect(personName(undefined, "u1")).toBe("u1");
  });

  it("returns null, never a placeholder, when the API withheld the person", () => {
    expect(personName(null, null)).toBeNull();
    expect(personName(undefined, undefined)).toBeNull();
    expect(personName({}, "")).toBeNull();
  });

  it("detects a people list withheld behind a non-zero count", () => {
    expect(peopleWithheld(0, 8)).toBe(true);
    expect(peopleWithheld(0, 0)).toBe(false);
    expect(peopleWithheld(0, undefined)).toBe(false);
    expect(peopleWithheld(2, 8)).toBe(false);
  });

  it("never matches a withheld author to the current user", () => {
    expect(isSamePerson("u1", "u1")).toBe(true);
    expect(isSamePerson(null, null)).toBe(false);
    expect(isSamePerson(null, "")).toBe(false);
    expect(isSamePerson("u1", undefined)).toBe(false);
  });
});
