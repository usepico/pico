import type * as Schema from "effect/Schema";

export type Json = Schema.Json;
type Node = { readonly [key: string]: Json };

// A value a pick offers. Its key is its JSON text, so that "1" and 1 are two choices.
interface Choice {
  readonly key: string;
  readonly label: string;
  readonly value: string | number | boolean;
}

export type Scalar =
  | { readonly kind: "flag" }
  | { readonly kind: "pick"; readonly options: ReadonlyArray<Choice>; readonly nullable: boolean }
  | { readonly kind: "text"; readonly nullable: boolean }
  | { readonly kind: "number"; readonly integer: boolean; readonly nullable: boolean }
  // feature is the name of the Feature a plugin supplies for the type, or null for the JSON field.
  | {
      readonly kind: "json";
      readonly nullable: boolean;
      readonly feature: string | null;
      readonly schema: Json;
    };

export type Control =
  | Scalar
  | { readonly kind: "list"; readonly item: Scalar }
  | { readonly kind: "dict"; readonly item: Scalar };

const isNode = (value: Json | undefined): value is Node =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const unescape = (part: string) => part.replaceAll("~1", "/").replaceAll("~0", "~");

const refName = (node: Node): string | null => {
  const ref = node["$ref"];
  return typeof ref === "string" && ref.startsWith("#/$defs/") ? unescape(ref.slice(8)) : null;
};

const resolve = (node: Node, root: Node, depth = 0): Node => {
  const name = refName(node);
  if (name === null || depth > 20) return node;
  const defs = root["$defs"];
  const found = isNode(defs) ? defs[name] : undefined;
  return isNode(found) ? resolve(found, root, depth + 1) : node;
};

const isNull = (member: Json) =>
  isNode(member) &&
  (member["type"] === "null" ||
    member["const"] === null ||
    (Array.isArray(member["enum"]) && member["enum"].length === 1 && member["enum"][0] === null));

// A type a plugin names like its actions, scope/plugin/Name. Effect's own identifiers have no such name.
const actionNamed = /^[^/\s]+\/[^/\s]+\/[^/\s]+$/u;

const isPluginType = (name: string | null) => name !== null && actionNamed.test(name);

const nonFinite = new Set(["Infinity", "-Infinity", "NaN"]);

const isNonFinite = (member: Json) =>
  isNode(member) &&
  member["type"] === "string" &&
  Array.isArray(member["enum"]) &&
  member["enum"].every((each) => typeof each === "string" && nonFinite.has(each));

// The node without a null member of its anyOf, and whether it had one.
const withoutNull = (node: Node): { readonly node: Node; readonly nullable: boolean } => {
  const { anyOf } = node;
  if (!Array.isArray(anyOf) || !anyOf.some(isNull)) return { node, nullable: false };
  const others = anyOf.filter((member) => !isNull(member));
  const [only] = others;
  return { node: others.length === 1 && isNode(only) ? only : { anyOf: others }, nullable: true };
};

type Listed = string | number | boolean;

const isListed = (value: Json | undefined): value is Listed =>
  typeof value === "string" ||
  typeof value === "boolean" ||
  (typeof value === "number" && Number.isFinite(value));

// The values an enum, a const or a union of them lists, or null when the node lists none.
const listed = (node: Node, root: Node): ReadonlyArray<Json | undefined> | null => {
  const resolved = resolve(node, root);
  if (Array.isArray(resolved["enum"])) return resolved["enum"];
  if (resolved["const"] !== undefined) return [resolved["const"]];
  const { anyOf } = resolved;
  if (!Array.isArray(anyOf)) return null;
  const members = anyOf.map((member) => (isNode(member) ? listed(member, root) : null));
  return members.every((member) => member !== null) ? members.flat() : null;
};

const choiceOf = (value: Listed): Choice => ({
  key: JSON.stringify(value),
  label: typeof value === "boolean" ? (value ? "On" : "Off") : String(value),
  value,
});

// A schema with the definitions it points into, for a Feature that draws it.
const standalone = (node: Node, root: Node): Json =>
  root["$defs"] === undefined || node["$defs"] !== undefined
    ? node
    : { ...node, $defs: root["$defs"] };

const scalarOf = (given: Node, root: Node, supplied: Readonly<Record<string, string>>): Scalar => {
  const { node: inner, nullable } = withoutNull(given);
  const name = refName(inner);
  const feature = name === null ? undefined : supplied[name];
  const node = resolve(inner, root);
  if (feature !== undefined)
    return { kind: "json", nullable, feature, schema: standalone(node, root) };
  if (isPluginType(name))
    return { kind: "json", nullable, feature: null, schema: standalone(node, root) };
  const { node: resolved, nullable: innerNullable } = withoutNull(node);
  const optional = nullable || innerNullable;
  const all = listed(resolved, root);
  const values = all?.filter((value) => value !== null) ?? null;
  if (values !== null && values.length > 0 && values.every(isListed))
    return {
      kind: "pick",
      options: values.map(choiceOf),
      nullable: optional || values.length !== all?.length,
    };
  const { type, anyOf } = resolved;
  if (type === "boolean")
    return optional
      ? { kind: "pick", options: [true, false].map(choiceOf), nullable: true }
      : { kind: "flag" };
  if (type === "string") return { kind: "text", nullable: optional };
  if (type === "integer") return { kind: "number", integer: true, nullable: optional };
  if (type === "number") return { kind: "number", integer: false, nullable: optional };
  if (Array.isArray(anyOf) && anyOf.length === 2 && anyOf.some(isNonFinite)) {
    const [number] = anyOf.filter((member) => !isNonFinite(member));
    if (isNode(number) && number["type"] === "number")
      return { kind: "number", integer: false, nullable: optional };
  }
  return { kind: "json", nullable: optional, feature: null, schema: standalone(resolved, root) };
};

const isPlain = (scalar: Scalar) => scalar.kind !== "json" || scalar.feature !== null;

const hasNoProperties = (node: Node) =>
  node["properties"] === undefined ||
  (isNode(node["properties"]) && Object.keys(node["properties"]).length === 0);

// The control a setting's JSON Schema asks for. supplied maps the name of a type to the Feature a plugin
// gives for it. A list or a dict is of scalars, and anything else is the JSON field.
export const controlOf = (
  schema: Json,
  supplied: Readonly<Record<string, string>> = {},
): Control => {
  const root: Node = isNode(schema) ? schema : {};
  const whole = scalarOf(root, root, supplied);
  if (whole.kind !== "json" || whole.feature !== null || whole.nullable) return whole;
  if (isPluginType(refName(root))) return whole;
  const node = resolve(root, root);
  const { items, additionalProperties } = node;
  if (node["type"] === "array" && isNode(items)) {
    const item = scalarOf(items, root, supplied);
    if (isPlain(item)) return { kind: "list", item };
  }
  if (
    node["type"] === "object" &&
    isNode(additionalProperties) &&
    hasNoProperties(node) &&
    node["patternProperties"] === undefined
  ) {
    const item = scalarOf(additionalProperties, root, supplied);
    if (isPlain(item)) return { kind: "dict", item };
  }
  return whole;
};
