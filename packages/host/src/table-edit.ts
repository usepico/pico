import { patch, parse, stringify } from "@decimalturn/toml-patch";
import * as Toml from "effect/encoding/Toml";
import * as Result from "effect/Result";
import type { PluginId } from "@pico/plugin-api";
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

const checked = (before: Table, id: PluginId, table: Table, text: string) => {
  const after = Toml.parse(text);
  if (Result.isFailure(after)) return Result.fail(`it would not parse: ${after.failure.message}`);
  if (canonical(after.success) !== canonical(withTable(before, id, table)))
    return Result.fail("it would not read back as this table with the rest of the file unchanged");
  return Result.succeed(text);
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

const spacing = (line: string) => line.replace(/[ \t]+/gu, " ").trim();

// toml-patch 3.3.5 realigns the trailing comment of a line it did not change when the next line's comment sits elsewhere.
const respaced = (before: string, after: string): string => {
  const old = before.split("\n");
  const next = after.split("\n");
  const a = old.map(spacing);
  const b = next.map(spacing);
  const width = b.length + 1;
  const common = new Int32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      common[i * width + j] =
        a[i] === b[j]
          ? (common[(i + 1) * width + j + 1] ?? 0) + 1
          : Math.max(common[(i + 1) * width + j] ?? 0, common[i * width + j + 1] ?? 0);
  const kept = [...next];
  for (let i = 0, j = 0; i < a.length && j < b.length;)
    if (a[i] === b[j]) kept[j++] = old[i++] ?? "";
    else if ((common[(i + 1) * width + j] ?? 0) >= (common[i * width + j + 1] ?? 0)) i++;
    else j++;
  return kept.join("\n");
};

export const tableEdited = (
  text: string,
  id: PluginId,
  table: Table,
): Result.Result<string, string> => {
  const before = Toml.parse(text);
  if (Result.isFailure(before)) return Result.fail(before.failure.message);
  try {
    if (tableIn(before.success, id) === undefined) {
      const added = checked(before.success, id, table, appended(text, id, table));
      if (Result.isSuccess(added)) return added;
    }
    const edited = patched(text, before.success, id, table);
    const kept = checked(before.success, id, table, respaced(text, edited));
    return Result.isSuccess(kept) ? kept : checked(before.success, id, table, edited);
  } catch (error) {
    return Result.fail(`toml-patch failed: ${textOf(error)}`);
  }
};
