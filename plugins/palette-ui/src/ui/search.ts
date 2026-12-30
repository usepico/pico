import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { type ShownTab, UiPlugin } from "@usepico/ui/client";
import { type Asker, type Item, PaletteSource, type Source } from "../api.ts";
import { merged } from "../match.ts";
import type { Holding } from "./holding.ts";

export const Row = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  detail: Schema.optionalKey(Schema.String),
  marks: Schema.Array(Schema.Tuple([Schema.Int, Schema.Int])),
});
export type Row = typeof Row.Type;

const silentFor = "10 seconds";
const retryAfter = "1 second";

export const heldKey = (seq: number, id: string) => `${seq}\u0000${id}`;

const pluginOf = (type: string) => type.slice(0, Math.max(0, type.lastIndexOf("/")));

const isMark = (label: string) => (mark: readonly [number, number]) =>
  Number.isInteger(mark[0]) &&
  Number.isInteger(mark[1]) &&
  mark[0] >= 0 &&
  mark[0] < mark[1] &&
  mark[1] <= label.length;

export interface Ask {
  readonly asker: Asker;
  readonly isOpen: (tab: ShownTab) => boolean;
}

export const goToOpenTab = "Go to open tab";

const rowsOf = (
  items: ReadonlyArray<Item>,
  ask: Ask | null,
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
    const { id, label, detail, tab, marks, run } = (item ?? {}) as Partial<Item>;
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
      const shown = tab !== undefined && ask?.isOpen(tab) === true ? goToOpenTab : detail;
      rows.push({
        row: {
          id,
          label,
          ...(shown === undefined ? {} : { detail: shown }),
          marks: merged(marks ?? []),
        },
        item,
      });
    }
  }
  return { rows, repeated };
};

type Answer =
  | { readonly _tag: "Rows"; readonly rows: ReadonlyArray<Row> }
  | { readonly _tag: "Failed"; readonly text: string };

const warn = (plugin: string, message: string) =>
  Effect.logWarning(`${plugin}: ${message}`).pipe(Effect.annotateLogs({ plugin }));

export interface Numbered {
  readonly seq: number;
  readonly answer: Answer;
}

const answers = (
  source: Source,
  service: {
    readonly search: (
      query: string,
      asker?: Asker,
    ) => Stream.Stream<ReadonlyArray<Item>, UiPlugin.CommandFailed>;
  },
  query: string,
  ask: Ask | null,
  { runs: held, silent, answer: next }: Context.Service.Shape<typeof Holding>,
): Stream.Stream<Numbered> =>
  Stream.suspend(() => {
    const plugin = pluginOf(source.type);
    const failed = (text: string): Numbered => ({ seq: next(), answer: { _tag: "Failed", text } });
    let answered = false;
    const watchdog = Effect.sleep(silentFor).pipe(
      Effect.andThen(
        Effect.suspend(() => {
          if (answered || silent.has(source.type)) return Effect.void;
          silent.add(source.type);
          return warn(plugin, `${source.type} has not answered after ${silentFor}`);
        }),
      ),
      Stream.fromEffect,
      Stream.drain,
    );
    const attempt = (): Stream.Stream<Numbered> =>
      service.search(query, ask?.asker).pipe(
        Stream.mapEffect((items) => {
          const checked = rowsOf(items, ask);
          if ("problem" in checked) {
            answered = true;
            return Effect.as(
              warn(plugin, `${source.type} sent ${checked.problem}`),
              failed(`${source.title} could not be searched.`),
            );
          }
          const seq = next();
          for (const { row, item } of checked.rows)
            held.set(heldKey(seq, row.id), {
              type: source.type,
              seq,
              label: row.label,
              item,
            });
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
            { seq, answer: { _tag: "Rows", rows: checked.rows.map(({ row }) => row) } } as Numbered,
          );
        }),
        Stream.catchCause((cause) => {
          answered = true;
          const error = Option.getOrUndefined(Cause.findErrorOption(cause));
          if (error instanceof UiPlugin.CommandFailed)
            return Stream.concat(
              Stream.make(failed(error.message)),
              Stream.unwrap(Effect.as(Effect.sleep(retryAfter), attempt())),
            );
          return Stream.fromEffect(
            Effect.as(
              warn(plugin, `${source.type} could not search: ${Cause.pretty(cause)}`),
              failed(`${source.title} could not be searched.`),
            ),
          );
        }),
      );
    const main = attempt().pipe(
      Stream.concat(
        Stream.suspend(() =>
          answered
            ? Stream.empty
            : Stream.fromEffect(
                Effect.as(warn(plugin, `${source.type} ended without an answer`), {
                  seq: next(),
                  answer: { _tag: "Rows", rows: [] },
                } as Numbered),
              ),
        ),
      ),
    );
    return Stream.merge(main, watchdog, { haltStrategy: "left" });
  });

export const searching = (
  sources: ReadonlyArray<Source>,
  query: string,
  held: Context.Service.Shape<typeof Holding>,
  ask: Ask | null,
) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const context = yield* Effect.context<never>();
      return Stream.mergeAll(
        sources.flatMap((source) =>
          Option.match(Context.getOption(context, PaletteSource(source.type)), {
            onNone: () => [],
            onSome: (service) => [
              Stream.map(answers(source, service, query, ask, held), ({ seq, answer }) => ({
                type: source.type,
                seq,
                answer,
              })),
            ],
          }),
        ),
        { concurrency: "unbounded" },
      );
    }),
  );

export const missing = (sources: ReadonlyArray<Source>) =>
  Effect.map(Effect.context<never>(), (context) =>
    sources.filter(({ type }) => Option.isNone(Context.getOption(context, PaletteSource(type)))),
  );
