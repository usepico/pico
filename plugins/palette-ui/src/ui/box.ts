import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Component from "effect/ui/Component";
import * as Subscription from "effect/ui/Subscription";
import * as Html from "effect/ui/html/Html";
import * as Autocomplete from "effect/ui/kit/Autocomplete";
import { KeyHint, KeysNotice } from "@usepico/keys-ui/api";
import { Layout, NewTabRequests } from "@usepico/ui/client";
import {
  commandsType,
  newTabId,
  openersType,
  openId,
  openTabId,
  PaletteBox,
  Source,
} from "../api.ts";
import { askOf } from "./ask.ts";
import { Holding, dropOlder } from "./holding.ts";
import { listing } from "./listing.ts";
import { Answered, Message, Why } from "./message.ts";
import { opens } from "./open.ts";
import { groupsOf, pickedOf, pieces, valueOf } from "./groups.ts";
import { Run, runs } from "./run.ts";
import { type Row, searching } from "./search.ts";
import * as State from "./state.ts";
import styles from "./palette.module.css";

const centerOf = ({ left, width }: { left: number; width: number }) => left + width / 2;

const waitFor = "200 millis";
const noticeFor = "3 seconds";
const batchFor = "8 millis";

const fieldsOf = (next: State.Core) => ({
  query: next.query,
  search: next.search,
  pin: next.pin,
  chosen: next.chosen,
  hovering: next.hovering,
  answers: next.answers,
  waited: next.waited,
  picked: next.picked,
});

const sync = <Step, Model extends State.Core>(
  $: { readonly model: Model; readonly evolve: (fields: ReturnType<typeof fieldsOf>) => Step },
  next: State.Core,
) => (next === $.model ? $.model : $.evolve(fieldsOf(next)));

export const BoxView = Html.component({
  name: "PaletteBox",
  props: PaletteBox.props,
  model: Schema.Struct({
    open: Schema.Boolean,
    query: Schema.String,
    search: Schema.Int,
    pin: Schema.Int,
    chosen: Schema.NullOr(Schema.Struct({ type: Schema.String, id: Schema.String })),
    hovering: Schema.Boolean,
    why: Why,
    searchSources: Schema.Array(Source),
    newTabSources: Schema.Array(Source),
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
      chosen: null,
      hovering: false,
      why: { _tag: "Search" },
      searchSources: [],
      newTabSources: [],
      answers: {},
      waited: false,
      picked: null,
      notice: null,
      notices: 0,
    }),
    update: {
      Synced: ($, { search, newTab }) =>
        $.evolve({ searchSources: () => search, newTabSources: () => newTab }),
      Opened: ($) =>
        $.model.open
          ? $.model.why._tag === "Search"
            ? $.evolve({ open: () => false })
            : $.model
          : $.evolve({
              ...fieldsOf(State.opened($.model)),
              why: () => ({ _tag: "Search" }),
              open: true,
            }),
      Requested: ($, { panel, tabs, at }) =>
        $.model.open
          ? $.model.why._tag === "NewTab"
            ? $.evolve({ open: () => false })
            : $.model
          : $.evolve({
              ...fieldsOf(State.opened($.model)),
              why: () => ({ _tag: "NewTab", panel, tabs, at }),
              open: true,
            }),
      Cancelled: ($) => $.evolve({ open: () => false }),
      Closed: ($) => {
        const { picked } = $.model;
        return $.evolve({ open: () => false, picked: () => null }).run(
          Run.make({ seq: picked?.seq ?? 0, id: picked?.id ?? "" }),
        );
      },
      Typed: ($, { query }) => sync($, State.typed($.model, query)),
      Answered: ($, { search, answers }) => sync($, State.answered($.model, search, answers)),
      Highlighted: ($, { value, reason }) => sync($, State.highlighted($.model, value, reason)),
      PointerMoved: ($) => sync($, State.pointerMoved($.model)),
      NoticeEnded: ($) => $.evolve({ notice: () => null }),
      Waited: ($) => $.evolve({ waited: () => true }),
      Picked: ($, { type, id }) => {
        const next = State.picked($.model, type, id);
        return next === $.model ? $.model : $.evolve({ ...fieldsOf(next), open: false });
      },
      Ran: ($, { opened, problem }) =>
        problem !== null
          ? $.evolve({ notice: () => problem, notices: (n) => n + 1 })
          : opened === null
            ? $.model
            : $.run(
                Layout.make(
                  $.model.why._tag === "NewTab" ? { ...opened, into: $.model.why.panel } : opened,
                ),
              ),
    },
    subscriptions: ({ model }) => {
      const { why } = model;
      const sources = model.why._tag === "Search" ? model.searchSources : model.newTabSources;
      return [
        Subscription.make("sources", listing),
        Subscription.make("opens", opens.pipe(Stream.map(() => Message.Opened()))),
        Subscription.make(
          "requests",
          Stream.unwrap(
            Effect.map(NewTabRequests, (requests) =>
              requests(newTabId).pipe(
                Stream.map(({ panel, tabs, at }) => Message.Requested({ panel, tabs, at })),
              ),
            ),
          ),
        ),
        model.open
          ? Subscription.make(
              "search",
              [model.search, sources.map(({ type }) => type).join(" ")],
              () =>
                Stream.unwrap(
                  Effect.gen(function* () {
                    const held = yield* Holding;
                    held.runs.clear();
                    const ask = why._tag === "NewTab" ? yield* askOf(why) : null;
                    return searching(sources, model.query, held, ask).pipe(
                      Stream.groupedWithin(Math.max(1, sources.length), batchFor),
                      Stream.map((answers) => {
                        dropOlder(held.runs, answers);
                        return Message.Answered({ search: model.search, answers });
                      }),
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
      ];
    },
    view: (h, model) => {
      const newTab = model.why._tag === "NewTab";
      const { groups, items, lit, noMatch } = groupsOf(
        model,
        newTab ? model.newTabSources : model.searchSources,
      );
      const heading = (source: Source) =>
        source.type === openersType ? [styles.heading, styles.unseen] : [styles.heading];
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
          .class(styles.sheet, newTab && styles.over)
          .attrs({
            "aria-label": newTab ? "New tab" : "Search",
            "data-command": newTab ? openTabId : openId,
          })
          .style(model.why._tag === "NewTab" ? { "--over": `${centerOf(model.why.at)}px` } : {})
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
                highlightItemOnHover: model.hovering,
                keepHighlight: true,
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
                    newTab &&
                      h.span.class(styles.marker).attr("aria-hidden", "true").children("New tab"),
                    ac.input(
                      h.input.class(styles.input).attrs({
                        type: "text",
                        placeholder: newTab
                          ? "Search sessions and pages"
                          : "Search sessions and commands",
                        "aria-label": newTab ? "Open a new tab" : "Search",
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
                              h.div.class(...heading(source)).children(source.title),
                              h.p.class(styles.line).attr("role", "status").children(shown.text),
                            );
                        if (!shown.live)
                          return h.div
                            .key(source.type)
                            .class(styles.group)
                            .attr("aria-hidden", "true")
                            .children(
                              h.div.class(...heading(source)).children(source.title),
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
                              .class(...heading(source))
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
