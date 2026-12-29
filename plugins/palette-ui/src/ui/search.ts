import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { UiPlugin } from "@usepico/ui/client";
import { type Item, PaletteSource, type Source } from "../api.ts";

// What a row shows. The row's run stays in the box's hands, since a Model holds only data.
export const Row = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  detail: Schema.optionalKey(Schema.String),
  marks: Schema.Array(Schema.Tuple([Schema.Int, Schema.Int])),
});
export type Row = typeof Row.Type;

export type Held = ReadonlyMap<string, { readonly label: string; readonly item: Item }>;

export const heldKey = (query: string, type: string, id: string) =>
  `${query}\u0000${type}\u0000${id}`;

// The plugin a source type belongs to: its name is the type without the last segment.
export const pluginOf = (type: string) => type.slice(0, Math.max(0, type.lastIndexOf("/")));

const isMark = (label: string) => (mark: readonly [number, number]) =>
  Number.isInteger(mark[0]) &&
  Number.isInteger(mark[1]) &&
  mark[0] >= 0 &&
  mark[0] < mark[1] &&
  mark[1] <= label.length;

// One answer of a source, checked at the boundary: why it cannot be shown, or its rows, with those whose
// id an earlier row has left out.
export const rowsOf = (
  items: ReadonlyArray<Item>,
):
  | { readonly problem: string }
  | {
      readonly rows: ReadonlyArray<{ row: Row; item: Item }>;
      readonly repeated: ReadonlyArray<string>;
    } => {
  const seen = new Set<string>();
  const repeated: Array<string> = [];
  const rows: Array<{ row: Row; item: Item }> = [];
  for (const item of items) {
    const { id, label, detail, marks, run } = item as Partial<Item>;
    if (
      typeof id !== "string" ||
      id === "" ||
      typeof label !== "string" ||
      (detail !== undefined && typeof detail !== "string") ||
      !Effect.isEffect(run) ||
      (marks !== undefined && !(Array.isArray(marks) && marks.every(isMark(label))))
    )
      return { problem: "an item is not { id, label, detail?, marks?, run }" };
    if (seen.has(id)) repeated.push(id);
    else {
      seen.add(id);
      rows.push({
        row: { id, label, ...(detail === undefined ? {} : { detail }), marks: marks ?? [] },
        item,
      });
    }
  }
  return { rows, repeated };
};

export type Answer =
  | { readonly _tag: "Rows"; readonly rows: ReadonlyArray<Row> }
  | { readonly _tag: "Failed"; readonly text: string };

const warn = (plugin: string, message: string) =>
  Effect.logWarning(`${plugin}: ${message}`).pipe(Effect.annotateLogs({ plugin }));

// The answers of one source to a query, each replacing the one before: the rows of each list it sends, or
// the line that says why it cannot. A source that throws, fails or sends a malformed item has a group that
// says so and no other group is touched. Each row it shows is put in held.
export const answers = (
  source: Source,
  service: {
    readonly search: (query: string) => Stream.Stream<ReadonlyArray<Item>, UiPlugin.CommandFailed>;
  },
  query: string,
  held: Map<string, { readonly label: string; readonly item: Item }>,
): Stream.Stream<Answer> =>
  Stream.suspend(() => {
    const plugin = pluginOf(source.type);
    const failed = (text: string): Answer => ({ _tag: "Failed", text });
    let answered = false;
    return service.search(query).pipe(
      Stream.mapEffect((items) => {
        const checked = rowsOf(items);
        if ("problem" in checked) {
          answered = true;
          return Effect.as(
            warn(plugin, `${source.type} sent ${checked.problem}`),
            failed(`${source.title} could not be searched.`),
          );
        }
        for (const { row, item } of checked.rows)
          held.set(heldKey(query, source.type, row.id), { label: row.label, item });
        answered = true;
        return Effect.as(
          Effect.forEach(
            checked.repeated,
            (id) =>
              warn(
                plugin,
                `${source.type} sent the id ${id} more than once, and only its first item shows`,
              ),
            { discard: true },
          ),
          { _tag: "Rows", rows: checked.rows.map(({ row }) => row) } as Answer,
        );
      }),
      Stream.catchCause((cause) => {
        answered = true;
        const text = Option.match(Cause.findErrorOption(cause), {
          onSome: (error) => (error instanceof UiPlugin.CommandFailed ? error.message : undefined),
          onNone: () => undefined,
        });
        return Stream.fromEffect(
          Effect.as(
            text === undefined
              ? warn(plugin, `${source.type} could not search: ${Cause.pretty(cause)}`)
              : Effect.void,
            failed(text ?? `${source.title} could not be searched.`),
          ),
        );
      }),
      Stream.concat(
        Stream.suspend(() =>
          answered
            ? Stream.empty
            : Stream.fromEffect(
                Effect.as(warn(plugin, `${source.type} ended without an answer`), {
                  _tag: "Rows",
                  rows: [],
                } as Answer),
              ),
        ),
      ),
    );
  });

// Each source's answers to a query, as they come, tagged with the source's type. A listed type no plugin
// provides has none.
export const searching = (
  sources: ReadonlyArray<Source>,
  query: string,
  held: Map<string, { readonly label: string; readonly item: Item }>,
) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const context = yield* Effect.context<never>();
      return Stream.mergeAll(
        sources.flatMap((source) =>
          Option.match(Context.getOption(context, PaletteSource(source.type)), {
            onNone: () => [],
            onSome: (service) => [
              Stream.map(answers(source, service, query, held), (answer) => ({
                type: source.type,
                answer,
              })),
            ],
          }),
        ),
        { concurrency: "unbounded" },
      );
    }),
  );

// The types of the listed sources that no plugin provides.
export const missing = (sources: ReadonlyArray<Source>) =>
  Effect.map(Effect.context<never>(), (context) =>
    sources.filter(({ type }) => Option.isNone(Context.getOption(context, PaletteSource(type)))),
  );
