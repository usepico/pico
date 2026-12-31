import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Subscription from "effect/ui/Subscription";
import * as Html from "effect/ui/html/Html";
import * as Clock from "effect/Clock";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import { Conversation, Place } from "@usepico/conversation-ui/api";
import { SessionId } from "@usepico/transcript/api";
import { Layout } from "@usepico/ui/client";
import { HistoryPage } from "../api.ts";
import { Heir, Message, Unarchive } from "./commands.ts";
import { Everything, Link, notConnected, Searching } from "./data.ts";
import { byDay } from "./days.ts";
import { anyWorkspace, Choice, type Found, rowsOf, Show, shownRoots } from "./rows.ts";
import { bar } from "./bar.ts";
import { type Drawn, rowView } from "./row.ts";
import styles from "./history.module.css";

const Model = Schema.Struct({
  now: Schema.Int,
  query: Schema.String,
  show: Show,
  choice: Choice,
  unarchiving: Schema.Array(SessionId),
  problem: Schema.NullOr(Schema.String),
});

export const HistoryView = Html.component({
  name: "History",
  props: HistoryPage.props,
  model: Model,
  message: Message,
  queries: {
    everything: { query: Everything, args: () => ({}) },
    link: { query: Link, args: () => ({}) },
    searched: {
      query: Searching,
      debounce: "200 millis",
      args: ({ model }) => (model.query.trim() === "" ? undefined : { query: model.query.trim() }),
    },
  },
}).make({
  init: () => ({
    now: 0,
    query: "",
    show: "all" as const,
    choice: anyWorkspace,
    unarchiving: [],
    problem: null,
  }),
  update: {
    Ticked: ($, { now }) => $.evolve({ now }),
    TypedQuery: ($, { query }) => $.evolve({ query }),
    PickedShow: ($, { show }) => $.evolve({ show }),
    PickedWorkspace: ($, { choice }) => $.evolve({ choice: () => choice }),
    ClickedRow: ($, { session, seq, where }) =>
      $.run(
        Layout.open(
          Conversation,
          { session },
          {
            where,
            ...(seq === null ? {} : { at: Schema.encodeSync(Place)({ seq: seq as never }) }),
          },
        ),
      ),
    PressedUnarchive: ($, { session, title, leaving }) =>
      $.model.unarchiving.includes(session)
        ? $.model
        : $.evolve({ unarchiving: (held) => [...held, session], problem: () => null }).run(
            Heir.make({ session, leaving }),
            Unarchive.make({ session, title }),
          ),
    Unarchived: ($, { session }) =>
      $.evolve({ unarchiving: (held) => held.filter((each) => each !== session) }),
    FailedUnarchive: ($, { session, title, message }) =>
      $.evolve({
        unarchiving: (held) => held.filter((each) => each !== session),
        problem: () => `Could not unarchive "${title}": ${message}`,
      }),
  },
  subscriptions: () => [
    Subscription.make(
      "clock",
      Stream.fromEffect(Clock.currentTimeMillis).pipe(
        Stream.repeat(Schedule.spaced("30 seconds")),
        Stream.map((now) => Message.Ticked({ now })),
      ),
    ),
  ],
  view: (h, model) => {
    const { now, query, show, choice, unarchiving, problem } = model;
    const asked = query.trim();
    const link = h.queries.link;
    const away = Option.exists(AsyncResult.value(link), ({ connected }) => !connected);
    const searched = h.queries.searched;
    const answer = Option.getOrUndefined(AsyncResult.value(searched));
    // What is drawn is for the query that was answered, and stays until the answer to the new one comes.
    const drawnQuery = asked === "" ? "" : (answer?.query ?? "");
    const waiting =
      asked !== "" && (answer === undefined || answer.query !== asked || searched.waiting);
    const failure = asked === "" || waiting ? null : (answer?.failure ?? null);
    const found = new Map<string, Found>(
      drawnQuery === "" ? [] : (answer?.found ?? []).map((each) => [each.session, each]),
    );
    return h.div.class(styles.scroll).children(
      h.section
        .class(styles.page)
        .attrs({ "aria-label": "History", "data-history": "" })
        .children(
          away &&
            h.p
              .class(styles.away)
              .attr("role", "status")
              .children(
                `${notConnected} This page shows what it last had, and goes on once pico is back.`,
              ),
          AsyncResult.match(h.queries.everything, {
            onInitial: () => [
              bar(h, model, [], []),
              h.p
                .class(styles.muted)
                .children(away ? "The sessions appear once pico is back." : "Loading…"),
            ],
            onFailure: ({ cause }) =>
              h.p
                .class(styles.alert)
                .attr("role", "alert")
                .children(`The sessions could not be read: ${String(cause)}`),
            onSuccess: ({ value: { roots, workspaces } }) => {
              const rows = rowsOf(shownRoots(roots, show, choice), drawnQuery, found);
              const drawn: Drawn = { show, now, unarchiving };
              return [
                bar(h, model, workspaces, roots),
                problem !== null && h.p.class(styles.alert).attr("role", "alert").children(problem),
                waiting && h.p.class(styles.muted).attr("role", "status").children("Searching…"),
                failure !== null &&
                  h.p
                    .class(styles.alert)
                    .attr("role", "status")
                    .children(
                      `Messages could not be searched: ${failure}. Sessions whose title matches are still listed.`,
                    ),
                rows.length === 0
                  ? !waiting &&
                    h.p
                      .class(styles.muted)
                      .children(
                        asked === "" && choice._tag === "AnyWorkspace"
                          ? show === "archived"
                            ? "No archived sessions."
                            : "No sessions yet."
                          : "No matching sessions.",
                      )
                  : h.div
                      .attr("aria-busy", waiting ? "true" : "false")
                      .class(waiting ? styles.waiting : styles.list)
                      .children(
                        byDay(
                          rows.map((row) => ({ ...row, last: row.root.last })),
                          now,
                        ).map(({ key, label, items }) =>
                          h.section
                            .key(key)
                            .attr("aria-label", label)
                            .children(
                              h.h2.class(styles.day).children(label),
                              h.ul
                                .class(styles.rows)
                                .children(items.map((row) => rowView(h, row, drawn))),
                            ),
                        ),
                      ),
              ];
            },
          }),
        ),
    );
  },
});
