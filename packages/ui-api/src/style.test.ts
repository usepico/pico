import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { Color, Node } from "@usepico/ui-api";

const decodesColor = (color: string) => Exit.isSuccess(Schema.decodeExit(Color)(color));
const textWith = (style: object) => ({ t: "Text", p: { style }, c: ["x"] });
const decodesText = (style: object) =>
  Exit.isSuccess(Schema.decodeUnknownExit(Node)(textWith(style)));

describe("colors", () => {
  it("takes a token reference, base or namespaced", () => {
    for (const color of ["$card", "$syntax.keyword", "$acme/notes.highlight", "$pico/ui.sidebar"])
      expect(decodesColor(color)).toBe(true);
  });

  it("fails a reference that is not a token name", () => {
    for (const color of ["$", "$Card", "$card!", "$acme/notes", "$acme/notes."])
      expect(decodesColor(color)).toBe(false);
  });

  it("takes hex with 3, 4, 6 or 8 digits in either case", () => {
    for (const color of ["#fff", "#FFFA", "#ff0000", "#FF0000", "#ff000080"])
      expect(decodesColor(color)).toBe(true);
    for (const color of ["#ff", "#fffff", "#fffffff", "#ff00000000", "#ggg", "ff0000"])
      expect(decodesColor(color)).toBe(false);
  });

  it("takes rgb() and rgba() in the three forms React Native parses", () => {
    for (const color of [
      "rgb(255, 0, 0)",
      "rgb(255 0 0)",
      "rgba(0,0,0,0.1)",
      "rgba(0, 0, 0, .5)",
      "rgb(0 0 0 / 0.5)",
      "rgba(255,255,255 / 1)",
      "transparent",
    ])
      expect(decodesColor(color)).toBe(true);
  });

  it("fails colors outside the grammar: percentages, oklch, names, wrong case, text around the color", () => {
    for (const color of [
      "rgb(100%, 0%, 0%)",
      "rgba(0 0 0 / 50%)",
      "rgb(0, 0)",
      "rgb(0 0 0 0)",
      "RGB(0, 0, 0)",
      "oklch(0.5 0.1 200)",
      "red",
      "Transparent",
      "rgb(0, 0, 0) ",
      "x rgb(0, 0, 0)",
      "#fff;",
    ])
      expect(decodesColor(color)).toBe(false);
  });

  it("fails numbers with no separator between them", () => {
    for (const color of ["rgb(123)", "rgb(1.5.5)", "rgba(1 2 3.4.5)"])
      expect(decodesColor(color)).toBe(false);
  });

  it("fails a long malformed rgb() quickly", () => {
    const started = performance.now();
    expect(decodesColor(`rgb(${"1".repeat(20_000)}x)`)).toBe(false);
    expect(performance.now() - started).toBeLessThan(100);
  });
});

describe("styles", () => {
  it("checks a Text color", () => {
    for (const color of ["#ff0000", "#fff", "rgba(0,0,0,0.1)", "transparent", "$card"])
      expect(decodesText({ color })).toBe(true);
    expect(decodesText({ color: "$acme/notes.highlight" })).toBe(true);
    expect(decodesText({ color: "oklch(0.5 0.1 200)" })).toBe(false);
  });

  it("takes font weights 400, 500, 600 and 700 only", () => {
    for (const fontWeight of ["400", "500", "600", "700"])
      expect(decodesText({ fontWeight })).toBe(true);
    for (const fontWeight of ["900", "bold", 600]) expect(decodesText({ fontWeight })).toBe(false);
  });

  it("takes the two font tokens only", () => {
    expect(decodesText({ fontFamily: "$font-sans" })).toBe(true);
    expect(decodesText({ fontFamily: "$font-mono" })).toBe(true);
    expect(decodesText({ fontFamily: "Helvetica" })).toBe(false);
  });

  it("takes a border radius that is a number or $radius", () => {
    const view = (borderRadius: unknown) =>
      Exit.isSuccess(Schema.decodeUnknownExit(Node)({ t: "View", p: { style: { borderRadius } } }));
    expect(view(8)).toBe(true);
    expect(view("$radius")).toBe(true);
    expect(view("$card")).toBe(false);
  });

  it("takes a whole-number zIndex", () => {
    const view = (zIndex: unknown) =>
      Exit.isSuccess(Schema.decodeUnknownExit(Node)({ t: "View", p: { style: { zIndex } } }));
    expect(view(10)).toBe(true);
    expect(view(-1)).toBe(true);
    expect(view(1.5)).toBe(false);
    expect(view("10")).toBe(false);
  });

  it("takes a cursor from its closed set, and fails any other", () => {
    const view = (cursor: unknown) =>
      Exit.isSuccess(Schema.decodeUnknownExit(Node)({ t: "View", p: { style: { cursor } } }));
    for (const cursor of ["default", "pointer", "grab", "grabbing", "col-resize", "row-resize"])
      expect(view(cursor)).toBe(true);
    for (const cursor of ["wait", "ew-resize", "Pointer", 1]) expect(view(cursor)).toBe(false);
  });

  it("drops a style key it does not know", () => {
    expect(
      Schema.decodeUnknownSync(Node)({
        t: "View",
        p: { style: { padding: 4, boxShadow: "0 1px 2px black" } },
      }),
    ).toEqual({ t: "View", p: { style: { padding: 4 } } });
  });
});
