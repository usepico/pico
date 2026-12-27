import type * as Schema from "effect/Schema";

type Json = Schema.Json;
type Node = { readonly [key: string]: Json };

type Kind = "string" | "number" | "integer" | "boolean" | "enum" | "json";

// A value of an enum. Its key is its JSON text, which is what a draft holds, so that "1" and 1 are two choices.
interface Choice {
  readonly key: string;
  readonly label: string;
  readonly value: string | number;
}

export interface Field {
  readonly name: string;
  readonly kind: Kind;
  readonly required: boolean;
  readonly description: string | null;
  readonly options: ReadonlyArray<Choice>;
}

// What the user typed or chose: a string, the key of a choice, a boolean for a checkbox, or null where nothing is
// chosen yet.
export type Draft = string | boolean | null;

export const wholeName = "payload";

const isNode = (value: Json | undefined): value is Node =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const resolve = (schema: Json | undefined, root: Node, depth = 0): Node => {
  if (!isNode(schema)) return {};
  const ref = schema["$ref"];
  if (typeof ref !== "string" || !ref.startsWith("#/") || depth > 20) return schema;
  let found: Json | undefined = root;
  for (const part of ref.slice(2).split("/"))
    found = isNode(found) ? found[part.replaceAll("~1", "/").replaceAll("~0", "~")] : undefined;
  const target = resolve(found, root, depth + 1);
  return typeof schema["description"] === "string"
    ? { ...target, description: schema["description"] }
    : target;
};

// Effect writes a Number as a number or one of these strings.
const nonFinite = new Set(["Infinity", "-Infinity", "NaN"]);

const isNonFinite = (member: Json) =>
  isNode(member) &&
  member["type"] === "string" &&
  Array.isArray(member["enum"]) &&
  member["enum"].every((each) => typeof each === "string" && nonFinite.has(each));

const choiceOf = (value: string | number): Choice => ({
  key: JSON.stringify(value),
  label: String(value),
  value,
});

const isChoice = (value: Json | undefined): value is string | number =>
  typeof value === "string" || (typeof value === "number" && Number.isFinite(value));

// The values an enum, a const, or a union of them lists, or null when the schema lists none.
const listed = (given: Json | undefined, root: Node): ReadonlyArray<Json | undefined> | null => {
  if (!isNode(given)) return null;
  const schema = resolve(given, root);
  const { anyOf } = schema;
  if (Array.isArray(schema["enum"])) return schema["enum"];
  if (schema["const"] !== undefined) return [schema["const"]];
  if (!Array.isArray(anyOf)) return null;
  const members = anyOf.map((member) => listed(member, root));
  return members.every((member) => member !== null) ? members.flat() : null;
};

const kindOf = (schema: Node, root: Node): Pick<Field, "kind" | "options"> => {
  const { type, anyOf } = schema;
  const values = listed(schema, root);
  if (values !== null && values.length > 0 && values.every(isChoice))
    return { kind: "enum", options: values.map(choiceOf) };
  if (type === "string" || type === "boolean" || type === "integer" || type === "number")
    return { kind: type, options: [] };
  if (Array.isArray(anyOf) && anyOf.length === 2) {
    const [number] = anyOf.filter((member) => !isNonFinite(member));
    if (anyOf.some(isNonFinite) && isNode(number) && number["type"] === "number")
      return { kind: "number", options: [] };
  }
  return { kind: "json", options: [] };
};

const described = (schema: Node) =>
  typeof schema["description"] === "string" && schema["description"] !== ""
    ? schema["description"]
    : null;

// The field of each property of the payload's JSON Schema, or the one field for the whole payload when the
// schema has no properties to give one each.
export const fieldsOf = (
  payload: Node,
): { readonly whole: boolean; readonly fields: ReadonlyArray<Field> } => {
  const root = resolve(payload, payload);
  const { properties } = root;
  if (!isNode(properties))
    return {
      whole: true,
      fields: [
        {
          name: wholeName,
          kind: "json",
          required: true,
          description: described(root),
          options: [],
        },
      ],
    };
  const required = Array.isArray(root["required"]) ? root["required"] : [];
  return {
    whole: false,
    fields: Object.entries(properties).map(([name, property]) => {
      const schema = resolve(property, payload);
      return {
        name,
        required: required.includes(name),
        description: described(schema),
        ...kindOf(schema, payload),
      };
    }),
  };
};

const json = (value: Json) => JSON.stringify(value, null, 2);

const draftOf = (field: Field, value: Json | undefined): Draft => {
  if (value === undefined) return field.kind === "boolean" || field.kind === "enum" ? null : "";
  if (field.kind === "boolean") return typeof value === "boolean" ? value : null;
  if (field.kind === "json") return json(value);
  if (field.kind === "enum") {
    const key = JSON.stringify(value);
    return field.options.some((choice) => choice.key === key) ? key : null;
  }
  return typeof value === "string" ? value : json(value);
};

export const draftsOf = (
  { whole, fields }: ReturnType<typeof fieldsOf>,
  payload: Json | null,
): Record<string, Draft> =>
  Object.fromEntries(
    fields.map((field) => [
      field.name,
      draftOf(
        field,
        whole ? (payload ?? undefined) : isNode(payload) ? payload[field.name] : undefined,
      ),
    ]),
  );

// What pico/automation's own check would find as the first error, which are the only ones that need no
// schema: a required value left empty, and a text that is no number, no integer or no JSON.
const words = {
  required: "Please fill out this field.",
  choose: "Please select one of these options.",
  number: "Please enter a number.",
  integer: "Please enter a whole number.",
  json: "Please enter valid JSON.",
} as const;

const numberText = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/iu;
const integerText = /^[+-]?\d+$/u;

type Read = { readonly value: Json | undefined } | { readonly problem: string };

const read = (field: Field, draft: Draft): Read => {
  const empty = { value: undefined };
  const missing = field.required ? { problem: words.required } : empty;
  switch (field.kind) {
    case "boolean":
      return typeof draft === "boolean"
        ? { value: draft }
        : field.required
          ? { value: false }
          : empty;
    case "enum": {
      const chosen = field.options.find(({ key }) => key === draft);
      return chosen !== undefined
        ? { value: chosen.value }
        : field.required
          ? { problem: words.choose }
          : empty;
    }
    case "string":
      return typeof draft === "string" && draft !== "" ? { value: draft } : missing;
    case "number":
    case "integer": {
      const text = typeof draft === "string" ? draft.trim() : "";
      if (text === "") return missing;
      const value = Number(text);
      if (field.kind === "integer")
        return integerText.test(text) && Number.isSafeInteger(value)
          ? { value }
          : { problem: words.integer };
      return numberText.test(text) && Number.isFinite(value)
        ? { value }
        : { problem: words.number };
    }
    case "json": {
      const text = typeof draft === "string" ? draft.trim() : "";
      if (text === "") return missing;
      try {
        return { value: JSON.parse(text) as Json };
      } catch {
        return { problem: words.json };
      }
    }
  }
};

export type Checked =
  | { readonly _tag: "Valid"; readonly payload: Json }
  | { readonly _tag: "Invalid"; readonly problems: Readonly<Record<string, string>> };

// The payload the drafts make, or each problem at once. A value the user left as the payload brought back by
// Start again had it stays as that payload had it, and so does a property the form has no field for.
export const check = (
  shape: ReturnType<typeof fieldsOf>,
  drafts: Readonly<Record<string, Draft>>,
  base: Json | null,
): Checked => {
  const { whole, fields } = shape;
  const before = draftsOf(shape, base);
  const problems: Record<string, string> = {};
  const payload: Record<string, Json> = {};
  const baseProps = isNode(base) ? base : {};
  const bases = whole ? new Map([[wholeName, base]]) : new Map(Object.entries(baseProps));
  const made = new Map<string, Json | undefined>();
  for (const field of fields) {
    const draft = drafts[field.name] ?? null;
    const kept = bases.get(field.name);
    if (kept !== undefined && draft === before[field.name]) {
      made.set(field.name, kept);
      continue;
    }
    const got = read(field, draft);
    if ("problem" in got) problems[field.name] = got.problem;
    else made.set(field.name, got.value);
  }
  if (Object.keys(problems).length > 0) return { _tag: "Invalid", problems };
  if (whole) return { _tag: "Valid", payload: made.get(wholeName) ?? null };
  for (const [name, value] of Object.entries(baseProps))
    if (!fields.some((field) => field.name === name)) payload[name] = value;
  for (const [name, value] of made) if (value !== undefined) payload[name] = value;
  return { _tag: "Valid", payload };
};

// pico/automation answers InvalidPayload with the first error of its check: its text, and then the path to the
// value in the payload as `at ["extra"]["n"]`.
const path = /\n {2}at ((?:\[(?:"(?:[^"\\]|\\.)*"|\d+)\])+)$/u;

export const problemOf = (
  message: string,
): { readonly field: string | null; readonly text: string } => {
  const found = path.exec(message);
  if (found === null) return { field: null, text: message };
  const [first] = found[1]?.match(/^\[("(?:[^"\\]|\\.)*"|\d+)\]/u) ?? [];
  const key = first?.slice(1, -1);
  return {
    field: key === undefined ? null : key.startsWith('"') ? (JSON.parse(key) as string) : key,
    text: message.slice(0, found.index),
  };
};
