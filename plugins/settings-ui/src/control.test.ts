import { expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import { controlOf } from "@usepico/settings-ui/model";

const json = (schema: Schema.Top) => {
  const { schema: root, definitions } = Schema.toJsonSchemaDocument(
    schema as Schema.Codec<unknown, Schema.Json>,
  );
  return { ...root, $defs: definitions } as Schema.Json;
};

const ModelRef = Schema.Struct({ provider: Schema.String, model: Schema.String }).annotate({
  identifier: "pico/models/ModelRef",
});
const supplied = { "pico/models/ModelRef": "acme/models-ui/model" };

it("gives a boolean a switch, a string and a number a field, and a list of a Literals an enum", () => {
  expect(controlOf(json(Schema.Boolean))).toStrictEqual({ kind: "flag" });
  expect(controlOf(json(Schema.String))).toStrictEqual({ kind: "text", nullable: false });
  expect(controlOf(json(Schema.Int))).toStrictEqual({
    kind: "number",
    integer: true,
    nullable: false,
  });
  expect(controlOf(json(Schema.Finite))).toStrictEqual({
    kind: "number",
    integer: false,
    nullable: false,
  });
  expect(controlOf(json(Schema.Literals(["a", "b"])))).toStrictEqual({
    kind: "pick",
    nullable: false,
    options: [
      { key: '"a"', label: "a", value: "a" },
      { key: '"b"', label: "b", value: "b" },
    ],
  });
});

it("makes a nullable string, number, enum and boolean nullable, and a nullable boolean a pick of on and off", () => {
  expect(controlOf(json(Schema.NullOr(Schema.String)))).toStrictEqual({
    kind: "text",
    nullable: true,
  });
  expect(controlOf(json(Schema.NullOr(Schema.Int)))).toStrictEqual({
    kind: "number",
    integer: true,
    nullable: true,
  });
  expect(controlOf(json(Schema.NullOr(Schema.Literals(["a", "b"]))))).toMatchObject({
    kind: "pick",
    nullable: true,
  });
  expect(controlOf(json(Schema.NullOr(Schema.Boolean)))).toStrictEqual({
    kind: "pick",
    nullable: true,
    options: [
      { key: "true", label: "On", value: true },
      { key: "false", label: "Off", value: false },
    ],
  });
});

it("gives a list or a record of these a list or a dict, and anything else the JSON field", () => {
  expect(controlOf(json(Schema.Array(Schema.String)))).toStrictEqual({
    kind: "list",
    item: { kind: "text", nullable: false },
  });
  expect(controlOf(json(Schema.Record(Schema.String, Schema.Int)))).toStrictEqual({
    kind: "dict",
    item: { kind: "number", integer: true, nullable: false },
  });
  const field = { kind: "json", nullable: false, feature: null };
  expect(controlOf(json(Schema.Struct({ a: Schema.String })))).toMatchObject(field);
  expect(controlOf(json(Schema.Array(Schema.Struct({ a: Schema.String }))))).toMatchObject(field);
  expect(controlOf(json(Schema.Array(Schema.Array(Schema.String))))).toMatchObject(field);
  expect(controlOf(json(Schema.NullOr(Schema.Array(Schema.String))))).toMatchObject({
    kind: "json",
    nullable: true,
  });
  expect(controlOf(json(Schema.Json))).toMatchObject(field);
});

it("asks for a plugin's Feature for a named type, also nullable and in a list, and for the JSON field when none supplies it", () => {
  const feature = "acme/models-ui/model";
  expect(controlOf(json(ModelRef), supplied)).toMatchObject({
    kind: "json",
    feature,
    nullable: false,
  });
  expect(controlOf(json(Schema.NullOr(ModelRef)), supplied)).toMatchObject({
    kind: "json",
    feature,
    nullable: true,
  });
  expect(controlOf(json(Schema.Array(ModelRef)), supplied)).toMatchObject({
    kind: "list",
    item: { kind: "json", feature },
  });
  expect(controlOf(json(Schema.NullOr(ModelRef)))).toMatchObject({
    kind: "json",
    feature: null,
    nullable: true,
  });
  expect(controlOf(json(Schema.Array(ModelRef)))).toMatchObject({ kind: "json", feature: null });
});

it("hands a supplied control the schema of its type with the definitions it points into", () => {
  const control = controlOf(json(Schema.NullOr(ModelRef)), supplied);
  expect(control.kind === "json" && control.schema).toHaveProperty(["$defs"]);
  expect(control.kind === "json" && control.schema).toMatchObject({
    type: "object",
    properties: { provider: { type: "string" }, model: { type: "string" } },
  });
});

it("gives a type named like an action, such as acme/notes/Color, the JSON field when nothing supplies it, and any other identifier the control its schema gives", () => {
  const Color = Schema.String.annotate({ identifier: "acme/notes/Color" });
  const Palette = Schema.Record(Schema.String, Schema.Int).annotate({
    identifier: "acme/notes/Palette",
  });
  const Slug = Schema.String.annotate({ identifier: "Slug" });
  const Effects = Schema.Int.annotate({ identifier: "effect/Count" });
  expect(controlOf(json(Color))).toMatchObject({ kind: "json", feature: null, nullable: false });
  expect(controlOf(json(Schema.NullOr(Color)))).toMatchObject({ kind: "json", nullable: true });
  expect(controlOf(json(Palette))).toMatchObject({ kind: "json", feature: null });
  expect(controlOf(json(Schema.Array(Color)))).toMatchObject({ kind: "json", feature: null });
  expect(controlOf(json(Color), { "acme/notes/Color": "acme/color-ui/color" })).toMatchObject({
    kind: "json",
    feature: "acme/color-ui/color",
  });
  expect(controlOf(json(Slug))).toStrictEqual({ kind: "text", nullable: false });
  expect(controlOf(json(Effects))).toMatchObject({ kind: "number", integer: true });
});

it("makes an enum with null among its values a pick that offers None", () => {
  expect(controlOf(json(Schema.Literals(["red", "blue", null] as never)))).toStrictEqual({
    kind: "pick",
    nullable: true,
    options: [
      { key: '"red"', label: "red", value: "red" },
      { key: '"blue"', label: "blue", value: "blue" },
    ],
  });
});

it("reads null among the values of an enum, written as a member or as a const, as the option None", () => {
  expect(controlOf({ enum: ["a", null] })).toMatchObject({ kind: "pick", nullable: true });
  expect(controlOf({ anyOf: [{ const: "a" }, { const: null }] })).toMatchObject({
    kind: "pick",
    nullable: true,
  });
  expect(controlOf({ anyOf: [{ type: "string" }, { const: null }] })).toMatchObject({
    kind: "text",
    nullable: true,
  });
  expect(controlOf({ enum: ["a", "b"] })).toMatchObject({ kind: "pick", nullable: false });
});
