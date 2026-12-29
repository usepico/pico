import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Component from "effect/ui/Component";
import * as Subscription from "effect/ui/Subscription";
import * as Html from "effect/ui/html/Html";
import * as Autocomplete from "effect/ui/kit/Autocomplete";
import { KeyHint, KeysNotice } from "@usepico/keys-ui/api";
import { Layout } from "@usepico/ui/client";
import { commandsType, openId, PaletteBox, Source } from "../api.ts";
import { Holding } from "./holding.ts";
import { listing } from "./listing.ts";
import { Answered, Message } from "./message.ts";
import { opens } from "./open.ts";
import { Run, runs } from "./run.ts";
import { type Row, searching } from "./search.ts";
import styles from "./palette.module.css";

const waitFor = "200 millis";
const noticeFor = "3 seconds";
const batchFor = "8 millis";

type Shown =
  | { readonly _tag: "Nothing" }
  | { readonly _tag: "Line"; readonly text: string }
  | { readonly _tag: "Rows"; readonly rows: ReadonlyArray<Row>; readonly live: boolean };

const valueOf = (type: string, id: string) => `${type}\u0000${id}`;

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
    answers: Schema.Record(
      Schema.String,
      Schema.Struct({ query: Schema.String, answer: Answered }),
    ),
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
      Typed: ($, { query }) => $.evolve({ query: () => query, waited: () => false }),
      Answered: ($, { query, answers }) =>
        query === $.model.query
          ? $.evolve({
              answers: (all) => ({
                ...all,
                ...Object.fromEntries(answers.map(({ type, answer }) => [type, { query, answer }])),
              }),
            })
          : $.model,
      NoticeEnded: ($) => $.evolve({ notice: () => null }),
      Waited: ($) => $.evolve({ waited: () => true }),
      Picked: ($, { type, id }) =>
        $.evolve({ open: () => false, picked: () => ({ type, id, query: $.model.query }) }),
      Ran: ($, { opened, problem }) =>
        problem !== null
          ? $.evolve({ notice: () => problem, notices: (n) => n + 1 })
          : opened === null
            ? $.model
            : $.run(Layout.make(opened)),
    },
    subscriptions: ({ model }) => [
      Subscription.make("sources", listing),
      Subscription.make("opens", opens.pipe(Stream.map(() => Message.Opened()))),
      model.open
        ? Subscription.make(
            "search",
            [model.query, model.sources.map(({ type }) => type).join(" ")],
            () =>
              Stream.unwrap(
                Effect.gen(function* () {
                  const held = yield* Holding;
                  held.runs.clear();
                  return searching(model.sources, model.query, held).pipe(
                    Stream.groupedWithin(Math.max(1, model.sources.length), batchFor),
                    Stream.map((answers) => Message.Answered({ query: model.query, answers })),
                  );
                }),
              ),
          )
        : null,
      model.open
        ? Subscription.make("waiting", model.query, () =>
            Stream.fromEffect(Effect.sleep(waitFor).pipe(Effect.as(Message.Waited()))),
          )
        : null,
      model.notice === null
        ? null
        : Subscription.make("notice", model.notices, () =>
            Stream.fromEffect(Effect.sleep(noticeFor).pipe(Effect.as(Message.NoticeEnded()))),
          ),
    ],
    view: (h, model) => {
      const groups = model.sources.map((source) => {
        const held = model.answers[source.type];
        const fresh = held?.query === model.query;
        const answer = held?.answer;
        const rows = answer?._tag === "Rows" ? answer.rows : [];
        const shown: Shown =
          fresh || (held !== undefined && !model.waited)
            ? answer?._tag === "Failed"
              ? { _tag: "Line", text: answer.text }
              : rows.length === 0
                ? { _tag: "Nothing" }
                : { _tag: "Rows", rows, live: fresh }
            : model.waited
              ? { _tag: "Line", text: "Loading…" }
              : { _tag: "Nothing" };
        return { source, shown, fresh };
      });
      const items = groups.flatMap(({ source, shown }) =>
        shown._tag === "Rows" && shown.live
          ? shown.rows.map(({ id }) => {
              const value = valueOf(source.type, id);
              return { value, label: value, group: source.type };
            })
          : [],
      );
      const lit =
        items.length === 0
          ? groups.find(({ shown }) => shown._tag === "Rows")?.source.type
          : undefined;
      const noMatch =
        groups.every(({ fresh }) => fresh) && items.length === 0 && model.query.trim() !== "";
      const content = (source: Source, row: Row) => [
        h.span.class(styles.label).children(...pieces(h, row)),
        row.detail !== undefined && h.span.class(styles.detail).children(row.detail),
        source.type === commandsType &&
          KeyHint.render(h, {
            key: `hint-${row.id}`,
            props: { command: row.id },
            fallback: () => h.span.attr("hidden", ""),
          }),
      ];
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
                    ...groups.map(({ source, shown }) => {
                      if (shown._tag === "Nothing") return false;
                      if (shown._tag === "Line")
                        return h.div
                          .key(source.type)
                          .class(styles.group)
                          .children(
                            h.div.class(styles.heading).children(source.title),
                            h.p.class(styles.line).attr("role", "status").children(shown.text),
                          );
                      if (!shown.live)
                        return h.div
                          .key(source.type)
                          .class(styles.group)
                          .attr("aria-hidden", "true")
                          .children(
                            h.div.class(styles.heading).children(source.title),
                            ...shown.rows.map((row, at) =>
                              h.div
                                .key(row.id)
                                .class(styles.row)
                                .attr(
                                  "data-highlighted",
                                  lit === source.type && at === 0 ? "" : undefined,
                                )
                                .children(...content(source, row)),
                            ),
                          );
                      return ac
                        .group({
                          element: h.div.key(source.type).class(styles.group),
                          group: source.type,
                        })
                        .children(
                          ac
                            .groupLabel({ element: h.div, group: source.type })
                            .class(styles.heading)
                            .children(source.title),
                          ...shown.rows.map((row) =>
                            ac
                              .item({
                                element: h.div.key(row.id).class(styles.row),
                                value: valueOf(source.type, row.id),
                              })
                              .children(...content(source, row)),
                          ),
                        );
                    }),
                  ),
                  noMatch &&
                    h.p
                      .class(styles.line, styles.none)
                      .attr("role", "status")
                      .children("No matching results."),
                ),
            }),
          ),
        KeysNotice.render(h, {
          key: "notice",
          props: { text: model.notice },
          fallback: () =>
            h.p
              .class(styles.notice, model.notice === null && styles.hidden)
              .attr("role", "status")
              .children(model.notice ?? ""),
        }),
      );
    },
  })
  .pipe(Component.provide(runs));
