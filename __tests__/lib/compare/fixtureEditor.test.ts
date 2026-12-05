import { describe, expect, it } from "vitest";
import { createDemoEditor } from "@/lib/compare/fixtureEditor";
import { PROPERTY } from "@/lib/compare/fixtures";

const ns = "https://folio.example/";
const demo = createDemoEditor();
const values = (detail: Record<string, unknown> | null, property: string) =>
  (detail?.annotations as Array<{ property_iri: string; values: Array<{ value: string; lang: string }> }>)
    .find((annotation) => annotation.property_iri === property)?.values.map(({ value }) => value) ?? [];

describe("demo editor reads", () => {
  it("gives each side of a changed class its own values", () => {
    const base = demo.classDetail(`${ns}Statute`, "base");
    const head = demo.classDetail(`${ns}Statute`, "head");
    expect(values(base, PROPERTY.definition)).toEqual(["A law."]);
    expect(values(head, PROPERTY.definition)).toEqual(["A written law enacted by a legislature."]);
    expect((base?.labels as unknown[]).length).toBe(1);
    expect((head?.labels as Array<{ lang: string }>).map(({ lang }) => lang).sort()).toEqual(["de", "en", "es", "fr"]);
  });

  it("holds an added class only on the head and a removed class only on the base", () => {
    expect(demo.classDetail(`${ns}RentEscalationClause`, "base")).toBeNull();
    expect(demo.classDetail(`${ns}RentEscalationClause`, "head")?.parent_iris).toEqual([`${ns}Lease`]);
    expect(demo.classDetail(`${ns}LatePaymentFee`, "head")).toBeNull();
    expect(demo.classDetail(`${ns}LatePaymentFee`, "base")?.parent_iris).toEqual([`${ns}Payment`]);
  });

  it("lists a moved class under its parent on each side", () => {
    const names = (parent: string, side: "base" | "head") => demo.children(`${ns}${parent}`, side).map(({ label }) => label);
    expect(names("Payment", "base")).toEqual(["Late payment fee", "Security deposit"]);
    expect(names("Payment", "head")).toEqual([]);
    expect(names("Contract", "head")).toEqual(["Lease", "Security deposit"]);
  });
});
