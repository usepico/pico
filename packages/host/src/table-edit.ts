import { patch, parse, stringify } from "@decimalturn/toml-patch";
import * as Toml from "effect/encoding/Toml";
import * as Result from "effect/Result";
import type { PluginId } from "@pico/plugin-api";
import { aligned, type Pair } from "./line-diff.ts";
import { isTable } from "./pico-toml.ts";
import { textOf } from "./thrown.ts";
import { canonical } from "./toml-value.ts";

type Table = Readonly<Record<string, unknown>>;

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
  const newLine = text.includes("\r\n") ? "\r\n" : "\n";
  const section = `[plugins."${id}"]${newLine}${stringify(table, { inlineTableStart: 0, newLine })}`;
  if (text === "") return section;
  return `${text}${text.endsWith(newLine) ? newLine : newLine + newLine}${section}`;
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

const spacing = (line: string) => line.replace(/[ \t]+/gu, " ").trim();

interface Respaced {
  readonly at: number;
  readonly line: string;
}

// toml-patch 3.3.5 realigns the comments of lines it does not change and drops the comment lines above a key it removes.
const merged = (
  old: ReadonlyArray<string>,
  edited: ReadonlyArray<string>,
  pairs: ReadonlyArray<Pair>,
  comments: ReadonlySet<number>,
) => {
  const lines: string[] = [];
  const respaced: Respaced[] = [];
  for (const [before, after] of pairs) {
    if (after === undefined) {
      if (comments.has(before)) lines.push(old[before] ?? "");
      continue;
    }
    const line = edited[after] ?? "";
    const was = before === undefined ? line : (old[before] ?? "");
    if (was !== line) respaced.push({ at: lines.length, line: was });
    lines.push(line);
  }
  return { lines, respaced };
};

const respacedIn = (lines: ReadonlyArray<string>, group: ReadonlyArray<Respaced>) => {
  const next = [...lines];
  for (const { at, line } of group) next[at] = line;
  return next;
};

export const tableEdited = (
  text: string,
  id: PluginId,
  table: Table,
): Result.Result<string, string> => {
  const before = Toml.parse(text);
  if (Result.isFailure(before)) return Result.fail(before.failure.message);
  const old = text.split("\n");
  const comments = commentsIn(old, canonical(before.success));
  const commentLines = [...comments].map((index) => old[index] ?? "");
  const intended = canonical(withTable(before.success, id, table));
  const checked = (lines: ReadonlyArray<string>) => {
    if (!readsAs(lines, intended))
      return Result.fail(
        "it would not read back as this table with the rest of the file unchanged",
      );
    if (!keepsEvery(commentLines, lines)) return Result.fail("it would lose a comment");
    return Result.succeed(lines.join("\n"));
  };
  try {
    if (tableIn(before.success, id) === undefined) {
      const added = checked(appended(text, id, table).split("\n"));
      if (Result.isSuccess(added)) return added;
    }
    const edited = patched(text, before.success, id, table).split("\n");
    const pairs = aligned(old.map(spacing), edited.map(spacing));
    if (pairs === undefined) return Result.fail("toml-patch would change too many of its lines");
    const { lines, respaced } = merged(old, edited, pairs, comments);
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
