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
import { answeredBy, groupsOf, pickedOf, pieces, valueOf } from "./groups.ts";
import { Run, runs } from "./run.ts";
import { type Row, searching } from "./search.ts";
import styles from "./palette.module.css";

const waitFor = "200 millis";
const noticeFor = "3 seconds";
const batchFor = "8 millis";

export const BoxView = Html.component({
  name: "PaletteBox",
  props: PaletteBox.props,
  model: Schema.Struct({
    open: Schema.Boolean,
    query: Schema.String,
    search: Schema.Int,
    pin: Schema.Int,
    moved: Schema.Boolean,
    highlighted: Schema.NullOr(
      Schema.Struct({
        type: Schema.String,
        id: Schema.String,
        by: Schema.Literals(["keyboard", "pointer", "none"]),
      }),
    ),
    sources: Schema.Array(Source),
    answers: Schema.Record(
      Schema.String,
      Schema.Struct({ search: Schema.Int, seq: Schema.Int, answer: Answered }),
    ),
    waited: Schema.Boolean,
    picked: Schema.NullOr(
      Schema.Struct({ type: Schema.String, id: Schema.String, seq: Schema.Int }),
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
      search: 0,
      pin: 0,
      moved: false,
      highlighted: null,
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
              search: (n) => n + 1,
              moved: () => false,
              highlighted: () => null,
              answers: () => ({}),
              waited: () => false,
              picked: () => null,
            }),
      Cancelled: ($) => $.evolve({ open: () => false }),
      Closed: ($) => {
        const { picked } = $.model;
        const closed = $.evolve({ open: () => false, picked: () => null });
        return picked === null ? closed : closed.run(Run.make({ seq: picked.seq, id: picked.id }));
      },
      Typed: ($, { query }) =>
        $.evolve({
          query: () => query,
          search: (n) => n + 1,
          moved: () => false,
          highlighted: () => null,
          waited: () => false,
        }),
      Answered: ($, { search, answers }) => {
        const next = answeredBy($.model, search, answers);
        return next === null
          ? $.model
          : $.evolve({
              pin: () => next.pin,
              moved: () => next.moved,
              highlighted: () => next.highlighted,
              answers: () => next.answers,
            });
      },
      Highlighted: ($, { value, reason }) => {
        const row = value === null ? null : pickedOf(value);
        return $.evolve({
          moved: () => reason === "keyboard",
          highlighted: () => (row === null ? null : { type: row.type, id: row.id, by: reason }),
        });
      },
      PointerMoved: ($) =>
        $.model.highlighted?.by === "pointer" && !$.model.moved
          ? $.evolve({ moved: () => true })
          : $.model,
      NoticeEnded: ($) => $.evolve({ notice: () => null }),
      Waited: ($) => $.evolve({ waited: () => true }),
      Picked: ($, { type, id }) => {
        const answer = $.model.answers[type];
        return answer === undefined || answer.search !== $.model.search
          ? $.model
          : $.evolve({ open: () => false, picked: () => ({ type, id, seq: answer.seq }) });
      },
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
            [model.search, model.sources.map(({ type }) => type).join(" ")],
            () =>
              Stream.unwrap(
                Effect.gen(function* () {
                  const held = yield* Holding;
                  held.runs.clear();
                  return searching(model.sources, model.query, held).pipe(
                    Stream.groupedWithin(Math.max(1, model.sources.length), batchFor),
                    Stream.map((answers) => Message.Answered({ search: model.search, answers })),
                  );
                }),
              ),
          )
        : null,
      model.open
        ? Subscription.make("waiting", model.search, () =>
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
      const { groups, items, lit, noMatch } = groupsOf(model);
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
                  return Message.Picked(pickedOf(value));
                },
                Highlighted: ({ value, reason }) => Message.Highlighted({ value, reason }),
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
                  ac
                    .list(h.div.class(styles.list).on("pointermove", Message.PointerMoved()))
                    .children(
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
                                  value: valueOf(model.pin, source.type, row.id),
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
