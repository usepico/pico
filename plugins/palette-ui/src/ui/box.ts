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
import { type Answer, type Row, searching } from "./search.ts";
import styles from "./palette.module.css";

const waitFor = "200 millis";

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
