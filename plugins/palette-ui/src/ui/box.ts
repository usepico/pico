import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as Subscription from "effect/ui/Subscription";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as Autocomplete from "effect/ui/kit/Autocomplete";
import { KeyHint, KeysNotice } from "@usepico/keys-ui/api";
import { Layout, UiPlugin, Where } from "@usepico/ui/client";
import {
  baseSources,
  commandsType,
  type Item,
  openId,
  PaletteBox,
  PaletteUi,
  Source,
} from "../api.ts";
import { opens } from "./open.ts";
import { type Answer, heldKey, missing, Row, searching } from "./search.ts";
import styles from "./palette.module.css";

const waitFor = "200 millis";

const Opened = Schema.Struct({
  feature: Schema.String,
  props: Schema.Unknown,
  where: Where,
  from: Schema.optionalKey(Schema.Struct({ feature: Schema.String, props: Schema.Unknown })),
});

const Answered = Schema.Union([
  Schema.Struct({ _tag: Schema.Literal("Rows"), rows: Schema.Array(Row) }),
  Schema.Struct({ _tag: Schema.Literal("Failed"), text: Schema.String }),
]);

const Message = UiSchema.TaggedEnum({
  Synced: { sources: Schema.Array(Source) },
  Opened: {},
  Cancelled: {},
  Closed: {},
  Typed: { query: Schema.String },
  Answered: { query: Schema.String, type: Schema.String, answer: Answered },
  Waited: { query: Schema.String },
  Picked: { type: Schema.String, id: Schema.String },
  Ran: { opened: Schema.NullOr(Opened), problem: Schema.NullOr(Schema.String) },
});

class Holding extends Context.Service<
  Holding,
  Map<string, { readonly label: string; readonly item: Item }>
>()("pico/palette-ui/Holding") {}

class Run extends Command.Service<Run>()("pico/palette-ui/Run", {
  args: { query: Schema.String, type: Schema.String, id: Schema.String },
  success: Message,
}) {}

const runs = Layer.mergeAll(
  Run.toLayer(
    Effect.gen(function* () {
      const held = yield* Holding;
      return ({ query, type, id }) => {
        const found = held.get(heldKey(query, type, id));
        if (found === undefined)
          return Effect.succeed(Message.Ran({ opened: null, problem: null }));
        return found.item.run.pipe(
          Effect.match({
            onSuccess: (opened) => Message.Ran({ opened, problem: null }),
            onFailure: ({ message }) => Message.Ran({ opened: null, problem: message }),
          }),
          Effect.catchDefect((defect) =>
            Effect.as(
              Effect.logWarning(`could not run "${found.label}"`, defect),
              Message.Ran({ opened: null, problem: `Could not run "${found.label}".` }),
            ),
          ),
        );
      };
    }),
  ),
).pipe(Layer.provideMerge(Layer.sync(Holding, () => new Map())));

const sources = Stream.unwrap(
  Effect.gen(function* () {
    const resolve = yield* PaletteUi.hooks.sources.runner;
    const warned = new Set<string>();
    return resolve(Stream.succeed(baseSources)).pipe(
      Stream.mapEffect((listed) =>
        Effect.gen(function* () {
          const absent = yield* missing(listed);
          for (const { type } of absent)
            if (!warned.has(type)) {
              warned.add(type);
              yield* Effect.logWarning(
                `${type} is listed as a search group, but no plugin provides it`,
              );
            }
          const gone = new Set(absent.map(({ type }) => type));
          return Message.Synced({ sources: listed.filter(({ type }) => !gone.has(type)) });
        }),
      ),
    );
  }),
);

type Model = {
  readonly open: boolean;
  readonly query: string;
  readonly sources: ReadonlyArray<Source>;
  readonly answers: Readonly<Record<string, Answer>>;
  readonly waited: boolean;
  readonly picked: { readonly type: string; readonly id: string; readonly query: string } | null;
  readonly notice: string | null;
  readonly notices: number;
};

const valueOf = (type: string, id: string) => `${type}\u0000${id}`;

// The label as text, with each marked range in a mark element.
const pieces = <Msg>(h: Html.H<Msg>, { label, marks }: Row) => {
  const cuts = marks.flatMap(([start, end]) => [start, end]);
  const bounds = [0, ...cuts, label.length];
  return bounds.slice(0, -1).flatMap((start, at) => {
    const text = label.slice(start, bounds[at + 1]);
    return text === "" ? [] : [at % 2 === 1 ? h.mark.children(text) : text];
  });
};

export const BoxView = Html.component({
  name: "PaletteBox",
  props: PaletteBox.props,
  model: Schema.Struct({
    open: Schema.Boolean,
    query: Schema.String,
    sources: Schema.Array(Source),
    answers: Schema.Record(Schema.String, Answered),
    waited: Schema.Boolean,
    picked: Schema.NullOr(
      Schema.Struct({ type: Schema.String, id: Schema.String, query: Schema.String }),
    ),
    notice: Schema.NullOr(Schema.String),
    notices: Schema.Int,
  }),
  message: Message,
})
  .make({
    init: () => ({
      open: false,
      query: "",
      sources: [],
      answers: {},
      waited: false,
      picked: null,
      notice: null,
      notices: 0,
    }),
    update: {
      Synced: ($, { sources }) => $.evolve({ sources: () => sources }),
      Opened: ($) =>
        $.model.open
          ? $.evolve({ open: () => false })
          : $.evolve({
              open: () => true,
              query: () => "",
              answers: () => ({}),
              waited: () => false,
              picked: () => null,
            }),
      Cancelled: ($) => $.evolve({ open: () => false }),
      Closed: ($) => {
        const { picked } = $.model;
        const closed = $.evolve({ open: () => false, picked: () => null });
        return picked === null ? closed : closed.run(Run.make(picked));
      },
      Typed: ($, { query }) =>
        $.evolve({ query: () => query, answers: () => ({}), waited: () => false }),
      Answered: ($, { query, type, answer }) =>
        query === $.model.query
          ? $.evolve({ answers: (all) => ({ ...all, [type]: answer }) })
          : $.model,
      Waited: ($, { query }) =>
        query === $.model.query ? $.evolve({ waited: () => true }) : $.model,
      Picked: ($, { type, id }) =>
        $.model.answers[type]?._tag === "Rows" &&
        $.model.answers[type].rows.some((row) => row.id === id)
          ? $.evolve({
              open: () => false,
              picked: () => ({ type, id, query: $.model.query }),
            })
          : $.model,
      Ran: ($, { opened, problem }) =>
        problem !== null
          ? $.evolve({ notice: () => problem, notices: (n) => n + 1 })
          : opened === null
            ? $.model
            : $.run(Layout.make(opened)),
    },
    subscriptions: ({ model }) => [
      Subscription.make("sources", sources),
      Subscription.make("opens", opens.pipe(Stream.map(() => Message.Opened()))),
      model.open
        ? Subscription.make(
            "search",
            [model.query, model.sources.map(({ type }) => type).join(" ")],
            () =>
              Stream.unwrap(
                Effect.gen(function* () {
                  const held = yield* Holding;
                  held.clear();
                  return searching(model.sources, model.query, held).pipe(
                    Stream.map(({ type, answer }) =>
                      Message.Answered({ query: model.query, type, answer }),
                    ),
                  );
                }),
              ),
          )
        : null,
      model.open
        ? Subscription.make("waiting", model.query, () =>
            Stream.fromEffect(
              Effect.sleep(waitFor).pipe(Effect.as(Message.Waited({ query: model.query }))),
            ),
          )
        : null,
    ],
    view: (h, model) => {
      const groups = model.sources.map((source) => ({
        source,
        answer: model.answers[source.type],
      }));
      const rowsOf = (answer: Answer | undefined) => (answer?._tag === "Rows" ? answer.rows : []);
      const items = groups.flatMap(({ source, answer }) =>
        rowsOf(answer).map(({ id }) => {
          const value = valueOf(source.type, id);
          return { value, label: value, group: source.type };
        }),
      );
      const waiting = groups.some(({ answer }) => answer === undefined);
      const noMatch = !waiting && items.length === 0 && model.query.trim() !== "";
      return h.div.class(styles.root).children(
        h.dialog
          .modal(model.open)
          .class(styles.sheet)
          .attrs({ "aria-label": "Search", "data-command": openId })
          .on("cancel", Message.Cancelled())
          .on("close", Message.Closed())
          .children(
            Autocomplete.Autocomplete(h, {
              props: {
                open: false,
                value: model.query,
                items,
                filter: "none",
                mode: "none",
                inline: true,
                autoHighlight: "always",
              },
              onEmit: {
                RequestedOpen: () => undefined,
                RequestedClose: () => undefined,
                Updated: ({ value, reason }) => {
                  if (reason === "input-change" || reason === "input-clear")
                    return Message.Typed({ query: value });
                  if (reason !== "item-press") return undefined;
                  const at = value.indexOf("\u0000");
                  return Message.Picked({ type: value.slice(0, at), id: value.slice(at + 1) });
                },
                Highlighted: () => undefined,
                Settled: () => undefined,
              },
              view: (ac) =>
                h.div.class(styles.box).children(
                  ac.inputGroup(h.div.class(styles.field)).children(
                    ac.input(
                      h.input.class(styles.input).attrs({
                        type: "text",
                        placeholder: "Search sessions and commands",
                        "aria-label": "Search",
                        spellcheck: "false",
                        autocomplete: "off",
                      }),
                    ),
                  ),
                  ac.list(h.div.class(styles.list)).children(
                    ...groups.map(({ source, answer }) => {
                      const rows = rowsOf(answer);
                      if (answer?._tag === "Rows" && rows.length === 0) return false;
                      if (rows.length === 0 && answer?._tag !== "Failed" && !model.waited)
                        return false;
                      const heading = (element: typeof h.div) =>
                        element.class(styles.heading).children(source.title);
                      return rows.length > 0
                        ? ac
                            .group({
                              element: h.div.key(source.type).class(styles.group),
                              group: source.type,
                            })
                            .children(
                              ac
                                .groupLabel({ element: h.div, group: source.type })
                                .class(styles.heading)
                                .children(source.title),
                              ...rows.map((row) =>
                                ac
                                  .item({
                                    element: h.div.class(styles.row),
                                    value: valueOf(source.type, row.id),
                                  })
                                  .children(
                                    h.span.class(styles.label).children(...pieces(h, row)),
                                    row.detail !== undefined &&
                                      h.span.class(styles.detail).children(row.detail),
                                    source.type === commandsType &&
                                      KeyHint.render(h, {
                                        key: `hint-${row.id}`,
                                        props: { command: row.id },
                                        fallback: () => h.span.attr("hidden", ""),
                                      }),
                                  ),
                              ),
                            )
                        : h.div
                            .key(source.type)
                            .class(styles.group)
                            .children(
                              heading(h.div),
                              h.p
                                .class(styles.line)
                                .attr("role", "status")
                                .children(answer?._tag === "Failed" ? answer.text : "Loading…"),
                            );
                    }),
                  ),
                  noMatch &&
                    h.p
                      .class(styles.line, styles.none)
                      .attr("role", "status")
                      .children(`No results for "${model.query.trim()}"`),
                ),
            }),
          ),
        KeysNotice.render(h, {
          key: "notice",
          props: { text: model.notice, count: model.notices },
          fallback: () => h.p.attr("role", "status").children(model.notice ?? ""),
        }),
      );
    },
  })
  .pipe(Component.provide(runs));
