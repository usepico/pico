import { expect, it } from "@effect/vitest";
import type { Control } from "@usepico/settings-ui/model";
import {
  added,
  afterEdit,
  draftOf,
  itemEdited,
  type Problem,
  equal,
  fits,
  isChanged,
  itemAt,
  read,
  removed,
  renamed,
} from "@usepico/settings-ui/model";

const int: Control = { kind: "number", integer: true, nullable: false };
const finite: Control = { kind: "number", integer: false, nullable: false };
const text: Control = { kind: "text", nullable: false };
const dict: Control = { kind: "dict", item: int };
const list: Control = { kind: "list", item: text };

const valueOf = (control: Control, draft: Parameters<typeof read>[1]) => {
  const got = read(control, draft);
  return got.ok ? got.value : got.problems;
};

it("reads the text of a number as a number, and an empty or broken text as a problem at the row", () => {
  expect(valueOf(int, { t: "text", text: " 30 " })).toBe(30);
  expect(valueOf(int, { t: "text", text: "" })).toStrictEqual([
    { item: null, field: "value", message: "Enter a whole number." },
  ]);
  expect(valueOf(int, { t: "text", text: "1.5" })).toStrictEqual([
    { item: null, field: "value", message: "Enter a whole number." },
  ]);
  expect(valueOf(finite, { t: "text", text: "1.5e3" })).toBe(1500);
  expect(valueOf(finite, { t: "text", text: "abc" })).toStrictEqual([
    { item: null, field: "value", message: "Enter a number." },
  ]);
});

it("refuses a number too large for JSON, and reads -0 as 0", () => {
  expect(valueOf(finite, { t: "text", text: "1e400" })).toStrictEqual([
    { item: null, field: "value", message: "That number is too large." },
  ]);
  expect(valueOf(int, { t: "text", text: "9007199254740993" })).toStrictEqual([
    { item: null, field: "value", message: "That number is too large." },
  ]);
  const zero = valueOf(finite, { t: "text", text: "-0" });
  expect(Object.is(zero, 0)).toBe(true);
});

it("reads an empty nullable text and number as null, and an empty text that is not nullable as the empty string", () => {
  expect(valueOf({ kind: "text", nullable: true }, { t: "text", text: "" })).toBeNull();
  expect(
    valueOf({ kind: "number", integer: true, nullable: true }, { t: "text", text: " " }),
  ).toBeNull();
  expect(valueOf(text, { t: "text", text: "" })).toBe("");
});

it("reads a nullable boolean and enum as null while none is chosen", () => {
  const pick: Control = {
    kind: "pick",
    nullable: true,
    options: [
      { key: "true", label: "On", value: true },
      { key: "false", label: "Off", value: false },
    ],
  };
  expect(valueOf(pick, { t: "pick", key: null })).toBeNull();
  expect(valueOf(pick, { t: "pick", key: "false" })).toBe(false);
  expect(valueOf({ ...pick, nullable: false }, { t: "pick", key: null })).toHaveLength(1);
});

it("reads the JSON field as JSON, and broken JSON as a problem at the row", () => {
  const field: Control = { kind: "json", nullable: false, feature: null, schema: {} };
  expect(valueOf(field, { t: "json", text: '{"a": [1]}' })).toStrictEqual({ a: [1] });
  expect(valueOf(field, { t: "json", text: "{" })).toStrictEqual([
    { item: null, field: "value", message: "Enter valid JSON." },
  ]);
  expect(valueOf(field, { t: "json", text: "" })).toStrictEqual([
    { item: null, field: "value", message: "Enter valid JSON." },
  ]);
  expect(valueOf({ ...field, nullable: true }, { t: "json", text: "" })).toBeNull();
  expect(fits(field, { t: "text", text: "red" })).toBe(false);
  expect(fits(text, { t: "json", text: '"red"' })).toBe(false);
  expect(fits(field, { t: "json", text: '"red"' })).toBe(true);
});

it("reads a dict with the names it has, also __proto__, and names the items of two equal names and of an empty name", () => {
  const ok = valueOf(dict, {
    t: "dict",
    items: [
      { id: 0, name: "ci", draft: { t: "text", text: "2" } },
      { id: 1, name: "__proto__", draft: { t: "text", text: "3" } },
    ],
  });
  expect(Object.keys(ok as object)).toStrictEqual(["ci", "__proto__"]);
  expect(JSON.stringify(ok)).toBe('{"ci":2,"__proto__":3}');
  expect(Object.getPrototypeOf(ok)).toBe(Object.prototype);
  expect(
    valueOf(dict, {
      t: "dict",
      items: [
        { id: 4, name: "ci", draft: { t: "text", text: "2" } },
        { id: 7, name: "ci", draft: { t: "text", text: "x" } },
        { id: 9, name: "  ", draft: { t: "text", text: "1" } },
      ],
    }),
  ).toStrictEqual([
    { item: 4, field: "name", message: "Two entries are named ci." },
    { item: 7, field: "name", message: "Two entries are named ci." },
    { item: 7, field: "value", message: "Enter a whole number." },
    { item: 9, field: "name", message: "Name this entry." },
  ]);
});

it("sends the names of a dict as they are, so that saving a value does not rename a key", () => {
  const saved = { " ci ": 2, "a b": 1 };
  const same = draftOf(dict, saved);
  expect(isChanged(dict, same, saved)).toBe(false);
  const next = itemEdited(same, 0, { t: "text", text: "3" });
  expect(valueOf(dict, next)).toStrictEqual({ " ci ": 3, "a b": 1 });
  expect(itemAt(next, [" ci "])).toBe(0);
  expect(
    valueOf(dict, {
      t: "dict",
      items: [
        ...(same as { items: ReadonlyArray<never> }).items,
        { id: 5, name: "ci", draft: { t: "text", text: "1" } },
      ],
    } as never),
  ).toStrictEqual({ " ci ": 2, "a b": 1, ci: 1 });
});

it("compares a saved value with the one a draft reads as, so that a change someone saved to the typed value is no change", () => {
  const saved = { ci: 2 };
  const same = draftOf(dict, saved);
  expect(isChanged(dict, same, saved)).toBe(false);
  expect(isChanged(dict, added(dict, same), saved)).toBe(true);
  expect(isChanged(dict, same, { ci: 3 })).toBe(true);
  expect(isChanged(finite, { t: "text", text: "1.0" }, 1)).toBe(false);
  expect(isChanged(finite, { t: "text", text: "" }, 1)).toBe(true);
  expect(isChanged(finite, { t: "text", text: "-0" }, 0)).toBe(false);
  expect(isChanged(list, draftOf(list, ["a", "b"]), ["a", "b"])).toBe(false);
  expect(isChanged(list, draftOf(list, ["b", "a"]), ["a", "b"])).toBe(true);
});

it("tells equal Json by its own keys, also the key __proto__", () => {
  const proto = JSON.parse('{"__proto__": 1}');
  expect(equal(proto, JSON.parse('{"__proto__": 1}'))).toBe(true);
  expect(equal(proto, {})).toBe(false);
  expect(equal({ a: 1, b: [1, { c: null }] }, { b: [1, { c: null }], a: 1 })).toBe(true);
  expect(equal({ a: 1 }, { a: 1, b: 2 })).toBe(false);
  expect(equal([1], { 0: 1 })).toBe(false);
});

it("adds an item with a new id, removes one by id, and edits and renames by id so that ids outlive the removal of an item above", () => {
  const start = draftOf(dict, { a: 1, b: 2, c: 3 });
  const without = removed(start, 0);
  expect(without).toMatchObject({
    items: [
      { id: 1, name: "b" },
      { id: 2, name: "c" },
    ],
  });
  const more = added(dict, without);
  expect(more).toMatchObject({ items: [{ id: 1 }, { id: 2 }, { id: 3, name: "" }] });
  expect(itemEdited(more, 2, { t: "text", text: "9" })).toMatchObject({
    items: [{ id: 1 }, { id: 2, draft: { text: "9" } }, { id: 3 }],
  });
  const ids = (draft: unknown) =>
    (draft as { items: ReadonlyArray<{ id: number; name: string }> }).items.map(
      ({ id, name }) => `${id}${name}`,
    );
  expect(ids(renamed(more, 2, "z"))).toStrictEqual(["1b", "2z", "3"]);
});

it("keeps the problems of the items that an edit does not touch", () => {
  const problems: ReadonlyArray<Problem> = [
    { item: 1, field: "value", message: "x" },
    { item: 2, field: "value", message: "y" },
    { item: null, field: "value", message: "z" },
  ];
  expect(afterEdit(problems, 1)).toStrictEqual([{ item: 2, field: "value", message: "y" }]);
  expect(afterEdit(problems, null)).toStrictEqual([]);
});

it("finds the item a problem's path names in a list and in a dict", () => {
  const items = draftOf(dict, { a: 1, b: 2 });
  const removedFirst = removed(items, 0);
  expect(itemAt(removedFirst, ["b"])).toBe(1);
  expect(itemAt(removedFirst, ["a"])).toBeNull();
  expect(itemAt(draftOf(list, ["x", "y"]), [1])).toBe(1);
  expect(itemAt(draftOf(list, ["x", "y"]), [])).toBeNull();
  expect(itemAt(draftOf(list, ["x", "y"]), [5])).toBeNull();
  expect(itemAt({ t: "text", text: "" }, ["a"])).toBeNull();
});

it("tells a draft that fits its control from one kept before the control changed", () => {
  expect(fits(int, { t: "text", text: "" })).toBe(true);
  expect(fits(int, { t: "flag", on: true })).toBe(false);
  expect(fits(dict, draftOf(dict, { a: 1 }))).toBe(true);
  expect(fits(dict, draftOf(list, ["a"]))).toBe(false);
  const pick: Control = {
    kind: "pick",
    nullable: false,
    options: [{ key: '"a"', label: "a", value: "a" }],
  };
  expect(fits(pick, { t: "pick", key: '"b"' })).toBe(false);
});
