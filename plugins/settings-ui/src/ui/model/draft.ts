import * as Schema from "effect/Schema";
import type { Control, Json, Scalar } from "./control.ts";

// What the user has made of one setting's value, in the shape of its control. It holds only Json, so that
// sessionStorage can keep it.
export const ScalarDraft = Schema.Union([
  Schema.Struct({ t: Schema.Literal("text"), text: Schema.String }),
  // The JSON text of a value the JSON field or a plugin's control gives, which a text field cannot read.
  Schema.Struct({ t: Schema.Literal("json"), text: Schema.String }),
  Schema.Struct({ t: Schema.Literal("flag"), on: Schema.Boolean }),
  Schema.Struct({ t: Schema.Literal("pick"), key: Schema.NullOr(Schema.String) }),
]);
export type ScalarDraft = typeof ScalarDraft.Type;

const ListItem = Schema.Struct({ id: Schema.Int, draft: ScalarDraft });
const DictItem = Schema.Struct({ id: Schema.Int, name: Schema.String, draft: ScalarDraft });
type ListItem = typeof ListItem.Type;
type DictItem = typeof DictItem.Type;

export const Draft = Schema.Union([
  ScalarDraft,
  Schema.Struct({ t: Schema.Literal("list"), items: Schema.Array(ListItem) }),
  Schema.Struct({ t: Schema.Literal("dict"), items: Schema.Array(DictItem) }),
]);
export type Draft = typeof Draft.Type;

// A problem with the whole value, or with the item of a list or dict that has this id.
export const Problem = Schema.Struct({
  item: Schema.NullOr(Schema.Int),
  // The part of a dict's item the problem is with; a problem with a whole value or a list item says value.
  field: Schema.Literals(["name", "value"]),
  message: Schema.String,
});
export type Problem = typeof Problem.Type;

export type Read =
  | { readonly ok: true; readonly value: Json }
  | { readonly ok: false; readonly problems: ReadonlyArray<Problem> };

const prettyJson = (value: Json) => JSON.stringify(value, null, 2);

const scalarDraft = (control: Scalar, value: Json): ScalarDraft => {
  switch (control.kind) {
    case "flag":
      return { t: "flag", on: value === true };
    case "pick":
      return { t: "pick", key: value === null ? null : JSON.stringify(value) };
    case "text":
      return { t: "text", text: typeof value === "string" ? value : "" };
    case "number":
      return { t: "text", text: typeof value === "number" ? String(value) : "" };
    case "json":
      return { t: "json", text: value === null && control.nullable ? "" : prettyJson(value) };
  }
};

export const draftOf = (control: Control, value: Json): Draft => {
  if (control.kind === "list")
    return {
      t: "list",
      items: (Array.isArray(value) ? value : []).map((each, id) => ({
        id,
        draft: scalarDraft(control.item, each),
      })),
    };
  if (control.kind === "dict")
    return {
      t: "dict",
      items: (typeof value === "object" && value !== null && !Array.isArray(value)
        ? Object.entries(value)
        : []
      ).map(([name, each], id) => ({ id, name, draft: scalarDraft(control.item, each) })),
    };
  return scalarDraft(control, value);
};

const blankOf = (control: Scalar): ScalarDraft => {
  switch (control.kind) {
    case "flag":
      return { t: "flag", on: false };
    case "pick":
      return { t: "pick", key: control.nullable ? null : (control.options[0]?.key ?? null) };
    case "json":
      return { t: "json", text: "" };
    default:
      return { t: "text", text: "" };
  }
};

const integerText = /^[+-]?\d+$/u;
const numberText = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/iu;

const readScalar = (control: Scalar, draft: ScalarDraft): Read => {
  const wrong = (message: string): Read => ({
    ok: false,
    problems: [{ item: null, field: "value", message }],
  });
  switch (control.kind) {
    case "flag":
      return draft.t === "flag" ? { ok: true, value: draft.on } : wrong("Choose on or off.");
    case "pick": {
      if (draft.t !== "pick") return wrong("Choose one of the options.");
      if (draft.key === null)
        return control.nullable ? { ok: true, value: null } : wrong("Choose one of the options.");
      const chosen = control.options.find(({ key }) => key === draft.key);
      return chosen === undefined
        ? wrong("Choose one of the options.")
        : { ok: true, value: chosen.value };
    }
    case "text": {
      const text = draft.t === "text" ? draft.text : "";
      return { ok: true, value: control.nullable && text === "" ? null : text };
    }
    case "number": {
      const text = draft.t === "text" ? draft.text.trim() : "";
      if (text === "")
        return control.nullable
          ? { ok: true, value: null }
          : wrong(control.integer ? "Enter a whole number." : "Enter a number.");
      const matches = control.integer ? integerText.test(text) : numberText.test(text);
      if (!matches) return wrong(control.integer ? "Enter a whole number." : "Enter a number.");
      const value = Number(text);
      if (!Number.isFinite(value)) return wrong("That number is too large.");
      if (control.integer && !Number.isSafeInteger(value))
        return wrong("That number is too large.");
      // A -0 reads as 0, which is what the number is once it is saved.
      return { ok: true, value: value + 0 };
    }
    case "json": {
      const text = draft.t === "json" ? draft.text.trim() : "";
      if (text === "")
        return control.nullable ? { ok: true, value: null } : wrong("Enter valid JSON.");
      try {
        return { ok: true, value: JSON.parse(text) as Json };
      } catch {
        return wrong("Enter valid JSON.");
      }
    }
  }
};

// The Json a draft makes, or every problem at once. A dict's names come out as own properties, also __proto__.
export const read = (control: Control, draft: Draft): Read => {
  if (control.kind === "list") {
    if (draft.t !== "list")
      return {
        ok: false,
        problems: [{ item: null, field: "value", message: "Add the items again." }],
      };
    const results = draft.items.map((each) => ({
      id: each.id,
      got: readScalar(control.item, each.draft),
    }));
    const problems = results.flatMap(({ id, got }) =>
      got.ok
        ? []
        : got.problems.map(({ message }) => ({ item: id, field: "value" as const, message })),
    );
    return problems.length > 0
      ? { ok: false, problems }
      : { ok: true, value: results.map(({ got }) => (got.ok ? got.value : null)) };
  }
  if (control.kind === "dict") {
    if (draft.t !== "dict")
      return {
        ok: false,
        problems: [{ item: null, field: "value", message: "Add the entries again." }],
      };
    const counts = new Map<string, number>();
    for (const each of draft.items) counts.set(each.name, (counts.get(each.name) ?? 0) + 1);
    const problems = draft.items.flatMap((each): ReadonlyArray<Problem> => {
      const name = each.name;
      const got = readScalar(control.item, each.draft);
      return [
        ...(name.trim() === ""
          ? [{ item: each.id, field: "name" as const, message: "Name this entry." }]
          : []),
        ...((counts.get(name) ?? 0) > 1 && name.trim() !== ""
          ? [{ item: each.id, field: "name" as const, message: `Two entries are named ${name}.` }]
          : []),
        ...(got.ok
          ? []
          : got.problems.map(({ message }) => ({
              item: each.id,
              field: "value" as const,
              message,
            }))),
      ];
    });
    if (problems.length > 0) return { ok: false, problems };
    const entries = draft.items.map((each): [string, Json] => {
      const got = readScalar(control.item, each.draft);
      return [each.name, got.ok ? got.value : null];
    });
    return { ok: true, value: Object.fromEntries(entries) };
  }
  if (draft.t === "list" || draft.t === "dict")
    return {
      ok: false,
      problems: [{ item: null, field: "value", message: "Enter the value again." }],
    };
  return readScalar(control, draft);
};

type Object = { readonly [key: string]: Json };

const isObject = (value: Json): value is Object =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const equal = (a: Json, b: Json): boolean => {
  if (a === b) return true;
  if (Array.isArray(a))
    return (
      Array.isArray(b) && a.length === b.length && a.every((each, at) => equal(each, b[at] ?? null))
    );
  if (!isObject(a) || !isObject(b)) return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && equal(a[key] ?? null, b[key] ?? null))
  );
};

// Whether the draft is a change from the saved value: a draft that reads as something else, or cannot be read.
export const isChanged = (control: Control, draft: Draft, saved: Json): boolean => {
  const got = read(control, draft);
  return !got.ok || !equal(got.value, saved);
};

// Whether a draft has the shape its control gives, which one kept on the device may not have any more.
export const fits = (control: Control, draft: Draft): boolean => {
  if (control.kind === "list")
    return draft.t === "list" && draft.items.every((each) => fitsScalar(control.item, each.draft));
  if (control.kind === "dict")
    return draft.t === "dict" && draft.items.every((each) => fitsScalar(control.item, each.draft));
  return draft.t !== "list" && draft.t !== "dict" && fitsScalar(control, draft);
};

const fitsScalar = (control: Scalar, draft: ScalarDraft): boolean => {
  switch (control.kind) {
    case "flag":
      return draft.t === "flag";
    case "pick":
      return (
        draft.t === "pick" &&
        (draft.key === null || control.options.some(({ key }) => key === draft.key))
      );
    case "json":
      return draft.t === "json";
    default:
      return draft.t === "text";
  }
};

// The id of the item that a problem's path from pico/settings/save names, or null for the whole value.
export const itemAt = (draft: Draft, path: ReadonlyArray<string | number>): number | null => {
  const [first] = path;
  if (first === undefined) return null;
  if (draft.t === "list") return draft.items[Number(first)]?.id ?? null;
  if (draft.t === "dict")
    return draft.items.find(({ name }) => name === String(first))?.id ?? null;
  return null;
};

const nextId = (items: ReadonlyArray<ListItem>) =>
  items.reduce((most, { id }) => Math.max(most, id + 1), 0);

export const added = (control: Control, draft: Draft): Draft => {
  if (control.kind === "list" && draft.t === "list")
    return {
      t: "list",
      items: [...draft.items, { id: nextId(draft.items), draft: blankOf(control.item) }],
    };
  if (control.kind === "dict" && draft.t === "dict")
    return {
      t: "dict",
      items: [...draft.items, { id: nextId(draft.items), name: "", draft: blankOf(control.item) }],
    };
  return draft;
};

export const removed = (draft: Draft, id: number): Draft =>
  draft.t === "list"
    ? { t: "list", items: draft.items.filter((each) => each.id !== id) }
    : draft.t === "dict"
      ? { t: "dict", items: draft.items.filter((each) => each.id !== id) }
      : draft;

export const renamed = (draft: Draft, id: number, name: string): Draft =>
  draft.t === "dict"
    ? { t: "dict", items: draft.items.map((each) => (each.id === id ? { ...each, name } : each)) }
    : draft;

// The draft with one item's own draft replaced.
export const itemEdited = (draft: Draft, id: number, next: ScalarDraft): Draft => {
  if (draft.t === "list")
    return {
      t: "list",
      items: draft.items.map((each) => (each.id === id ? { ...each, draft: next } : each)),
    };
  if (draft.t === "dict")
    return {
      t: "dict",
      items: draft.items.map((each) => (each.id === id ? { ...each, draft: next } : each)),
    };
  return draft;
};

// What an edit of one item leaves of the problems the row has: those of other items stay.
export const afterEdit = (
  problems: ReadonlyArray<Problem>,
  id: number | null,
): ReadonlyArray<Problem> =>
  problems.filter((problem) => problem.item !== null && id !== null && problem.item !== id);
