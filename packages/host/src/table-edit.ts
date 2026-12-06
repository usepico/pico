import { parse, parseDocument, patch, stringify } from "@decimalturn/toml-patch";
import * as Toml from "effect/encoding/Toml";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import type { PluginId } from "@pico/plugin-api";
import { aligned, mostChanges } from "./line-diff.ts";
import {
  anchorsOf,
  blanksIn,
  endingLike,
  mergedLines,
  newLineOf,
  respacedIn,
  spacing,
  terminated,
} from "./line-merge.ts";
import { multilineLike } from "./multiline-string.ts";
import { isTable } from "./api/pico-toml.ts";
import { textOf } from "./thrown.ts";
import { canonical } from "./toml-value.ts";

type Table = Readonly<Record<string, unknown>>;
type Path = ReadonlyArray<string | number>;

const tableIn = (document: unknown, id: PluginId): unknown =>
  isTable(document) && isTable(document.plugins) ? document.plugins[id] : undefined;

const withTable = (document: Table, id: PluginId, table: Table): Table => ({
  ...document,
  plugins: { ...(isTable(document.plugins) ? document.plugins : {}), [id]: table },
});

const readsAs = (lines: ReadonlyArray<string>, expected: string): boolean => {
  const parsed = Toml.parse(lines.join("\n"));
  return Result.isSuccess(parsed) && canonical(parsed.success) === expected;
};

const kept = (written: unknown, before: unknown, after: unknown): unknown => {
  if (before !== undefined && canonical(before) === canonical(after)) return written;
  if (isTable(written) && isTable(before) && isTable(after))
    return Object.fromEntries(
      Object.entries(after).map(([key, value]) => [key, kept(written[key], before[key], value)]),
    );
  if (Array.isArray(written) && Array.isArray(before) && Array.isArray(after))
    return after.map((value, index) => kept(written[index], before[index], value));
  return after;
};

const appended = (text: string, id: PluginId, table: Table): string => {
  const newLine = newLineOf(text);
  const section = `[plugins."${id}"]${newLine}${stringify(table, { inlineTableStart: 0, newLine })}`;
  return text === "" ? section : `${text}${newLine}${section}`;
};

const patched = (text: string, before: Table, id: PluginId, table: Table): string => {
  const written: unknown = parse(text);
  const document = isTable(written) ? written : {};
  const plugins = isTable(document.plugins) ? document.plugins : {};
  return patch(text, {
    ...document,
    plugins: { ...plugins, [id]: kept(plugins[id], tableIn(before, id), table) },
  });
};

interface Spot {
  readonly path: Path;
  readonly raw: string;
  readonly line: number;
  readonly column: number;
}

const at = (node: unknown, name: string): unknown =>
  Predicate.hasProperty(node, name) ? node[name] : undefined;

const listAt = (node: unknown, name: string): ReadonlyArray<unknown> => {
  const value = at(node, name);
  return Array.isArray(value) ? value : [];
};

const kindOf = (node: unknown) => String(at(node, "type"));

const keysOf = (key: unknown) => listAt(key, "value").filter(Predicate.isString);

const lineOf = (node: unknown) => Number(at(at(at(node, "loc"), "start"), "line"));

const stringsIn = (node: unknown, path: Path): ReadonlyArray<Spot> => {
  const raw = at(node, "raw");
  if (kindOf(node) === "String" && typeof raw === "string") {
    const column = Number(at(at(at(node, "loc"), "start"), "column"));
    return [{ path, raw, line: lineOf(node), column }];
  }
  if (kindOf(node) === "InlineArray")
    return listAt(node, "items").flatMap((item, index) =>
      stringsIn(at(item, "item"), [...path, index]),
    );
  if (kindOf(node) === "InlineTable")
    return listAt(node, "items").flatMap((item) => pairStrings(at(item, "item"), path));
  return [];
};

const pairStrings = (node: unknown, table: Path) =>
  stringsIn(at(node, "value"), [...table, ...keysOf(at(node, "key"))]);

// toml-patch does not export the node types of its syntax tree, so the tree is read as unknown.
const layoutOf = (text: string) => {
  const arrays = new Map<string, number>();
  const resolved = (keys: ReadonlyArray<string>) => {
    const path: Array<string | number> = [];
    for (const key of keys) {
      path.push(key);
      const count = arrays.get(JSON.stringify(path));
      if (count !== undefined) path.push(count - 1);
    }
    return path;
  };
  const element = (keys: ReadonlyArray<string>) => {
    const array = [...resolved(keys.slice(0, -1)), ...keys.slice(-1)];
    const count = (arrays.get(JSON.stringify(array)) ?? 0) + 1;
    arrays.set(JSON.stringify(array), count);
    return [...array, count - 1];
  };
  const headers = new Set<number>();
  const strings = parseDocument(text).cst.flatMap((block): ReadonlyArray<Spot> => {
    const kind = kindOf(block);
    if (kind === "KeyValue") return pairStrings(block, []);
    if (kind !== "Table" && kind !== "TableArray") return [];
    headers.add(lineOf(block) - 1);
    const keys = keysOf(at(at(block, "key"), "item"));
    const table = kind === "Table" ? resolved(keys) : element(keys);
    return listAt(block, "items").flatMap((item) =>
      kindOf(item) === "KeyValue" ? pairStrings(item, table) : [],
    );
  });
  return { headers, strings };
};

const childOf = (value: unknown, key: string | number): unknown => {
  if (Array.isArray(value)) return typeof key === "number" ? value[key] : undefined;
  return isTable(value) && typeof key === "string" ? value[key] : undefined;
};

const valueAt = (value: unknown, path: Path) => path.reduce(childOf, value);

// toml-patch 3.3.5 writes a changed multi-line string as a one-line basic string.
const multilineKept = (
  text: string,
  old: ReadonlyArray<string>,
  strings: ReadonlyArray<Spot>,
  id: PluginId,
  before: unknown,
  table: Table,
) => {
  const starts = [0];
  for (const line of old) starts.push((starts.at(-1) ?? 0) + line.length + 1);
  const newLine = newLineOf(text);
  return strings
    .flatMap((spot) => {
      const [root, plugin, ...path] = spot.path;
      if (root !== "plugins" || plugin !== id || !/^(?:'''|""")/u.test(spot.raw)) return [];
      const was = valueAt(before, path);
      const now = valueAt(table, path);
      if (typeof was !== "string" || typeof now !== "string" || was === now) return [];
      const start = (starts[spot.line - 1] ?? 0) + spot.column;
      return [{ start, end: start + spot.raw.length, text: multilineLike(spot.raw, now, newLine) }];
    })
    .toSorted((first, second) => second.start - first.start)
    .reduce(
      (edited, { start, end, text: written }) =>
        `${edited.slice(0, start)}${written}${edited.slice(end)}`,
      text,
    );
};

// Each item passes or fails on its own, so a group that fails splits until each failing item stands alone.
const passing = <A>(items: ReadonlyArray<A>, passes: (group: ReadonlyArray<A>) => boolean): A[] => {
  if (items.length === 0) return [];
  if (passes(items)) return [...items];
  if (items.length === 1) return [];
  const half = Math.ceil(items.length / 2);
  return [...passing(items.slice(0, half), passes), ...passing(items.slice(half), passes)];
};

const commentsIn = (lines: ReadonlyArray<string>, document: string): ReadonlySet<number> => {
  const hashed = lines.flatMap((line, index) => (line.trimStart().startsWith("#") ? [index] : []));
  return new Set(
    passing(hashed, (group) => {
      const dropped = new Set(group);
      return readsAs(
        lines.filter((_, index) => !dropped.has(index)),
        document,
      );
    }),
  );
};

const keepsEvery = (comments: ReadonlyArray<string>, lines: ReadonlyArray<string>): boolean => {
  const left = new Map<string, number>();
  for (const line of lines) left.set(line, (left.get(line) ?? 0) + 1);
  return comments.every((comment) => {
    const count = left.get(comment) ?? 0;
    left.set(comment, count - 1);
    return count > 0;
  });
};

const tooMany = `it would remove and add more than ${mostChanges} lines in all`;

const unreadable = "it would not read back as this table with the rest of the file unchanged";

export const tableEdited = (
  text: string,
  id: PluginId,
  table: Table,
): Result.Result<string, string> => {
  const before = Toml.parse(text);
  if (Result.isFailure(before)) return Result.fail(before.failure.message);
  const whole = terminated(text);
  const old = whole.split("\n");
  const comments = commentsIn(old, canonical(before.success));
  const commentLines = [...comments].map((index) => old[index] ?? "");
  const intended = canonical(withTable(before.success, id, table));
  const checked = (lines: ReadonlyArray<string>) => {
    if (aligned(old, lines, []) === undefined) return Result.fail(tooMany);
    const edited = endingLike(text, lines.join("\n"));
    if (!readsAs(edited.split("\n"), intended)) return Result.fail(unreadable);
    if (!keepsEvery(commentLines, lines)) return Result.fail("it would lose a comment");
    return Result.succeed(edited);
  };
  try {
    if (tableIn(before.success, id) === undefined) {
      const added = checked(appended(whole, id, table).split("\n"));
      if (Result.isSuccess(added) || added.failure !== unreadable) return added;
    }
    const { headers, strings } = layoutOf(whole);
    const withStrings = multilineKept(whole, old, strings, id, tableIn(before.success, id), table);
    const edited = patched(withStrings, before.success, id, table).split("\n");
    const [from, to] = [old.map(spacing), edited.map(spacing)];
    const pairs = aligned(from, to, anchorsOf(from, to, headers));
    if (pairs === undefined) return Result.fail(tooMany);
    const { lines, respaced } = mergedLines(
      { lines: old, comments, blanks: blanksIn(old, strings), headers },
      edited,
      pairs,
    );
    return checked(
      respacedIn(
        lines,
        passing(respaced, (group) => readsAs(respacedIn(lines, group), intended)),
      ),
    );
  } catch (error) {
    return Result.fail(`toml-patch failed: ${textOf(error)}`);
  }
};
