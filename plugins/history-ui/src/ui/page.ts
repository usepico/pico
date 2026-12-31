import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Subscription from "effect/ui/Subscription";
import * as Html from "effect/ui/html/Html";
import * as Clock from "effect/Clock";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import { Conversation, Place } from "@usepico/conversation-ui/api";
import type { Mark } from "@usepico/palette-ui/api";
import { SessionId } from "@usepico/transcript/api";
import { isMod, Layout } from "@usepico/ui/client";
import type { Workspace } from "@usepico/workspaces/api";
import { HistoryPage } from "../api.ts";
import { ageLabel } from "./age.ts";
import { Heir, unarchive, Unarchive } from "./commands.ts";
import { Everything, Link, notConnected, queries, Searching } from "./data.ts";
import { byDay } from "./days.ts";
import { Message } from "./message.ts";
import type { Root } from "./roots.ts";
import {
  anyWorkspace,
  Choice,
  choiceOf,
  choiceValue,
  type Found,
  type Row,
  rowsOf,
  Show,
  shownRoots,
  untitled,
} from "./rows.ts";
import styles from "./history.module.css";

type H = Html.H<typeof Message.Type>;

// The place for what a click opens: beside with Mod, else in the place of the conversation that is open.
// Control+click is a right click on a Mac, the one platform where Control is not Mod, and opens nothing.
const placeOf = (keys: Pick<Html.PointerPayload, "ctrl" | "meta">) => {
  if (isMod(keys)) return "beside" as const;
  return keys.ctrl ? undefined : ("reuse" as const);
};

// The text cut at the marks, which are the ranges of it to draw marked.
const pieces = (h: H, text: string, marks: ReadonlyArray<Mark>) => {
  const bounds = [0, ...marks.flatMap(([start, end]) => [start, end]), text.length];
  return bounds.slice(0, -1).flatMap((start, at) => {
    const piece = text.slice(start, bounds[at + 1]);
    return piece === "" ? [] : [at % 2 === 1 ? h.mark.children(piece) : piece];
  });
};

const Model = Schema.Struct({
  now: Schema.Int,
  query: Schema.String,
  show: Show,
  choice: Choice,
  unarchiving: Schema.Array(SessionId),
  problem: Schema.NullOr(Schema.String),
});

interface Drawn {
  readonly show: Show;
  readonly now: number;
  readonly unarchiving: ReadonlyArray<SessionId>;
}

const rowView = (h: H, { root, marks, found }: Row, { show, now, unarchiving }: Drawn) => {
  const title = root.title ?? untitled;
  const note = found === null ? null : `${root.id}-note`;
  return h.li
    .key(root.id)
    .attr("data-session", root.id)
    .children(
      h.div
        .class(styles.row)
        .attrs(root.archived ? { "data-archived": "" } : {})
        .children(
          h.button
            .class(styles.open)
            .attrs({
              type: "button",
              "data-open": "",
              ...(note === null ? {} : { "aria-describedby": note }),
            })
            .on("click", (click) => {
              const where = placeOf(click);
              return where === undefined
                ? undefined
                : Message.ClickedRow({ session: root.id, seq: found?.seq ?? null, where });
            })
            .children(
              h.span.class(styles.title).children(pieces(h, title, marks)),
              root.archived && show === "all" && h.span.class(styles.badge).children("Archived"),
            ),
          h.span.class(styles.meta).children(
            h.span.class(styles.where).children(root.workspace?.name ?? "No workspace"),
            h.span.class(styles.slot).children(
              h.time
                .class(styles.when)
                .attr("datetime", DateTime.formatIso(DateTime.makeUnsafe(root.last)))
                .children(ageLabel(root.last, now)),
              root.archived &&
                h.button
                  .class(styles.unarchive)
                  .attrs({
                    type: "button",
                    "aria-label": `Unarchive ${title}`,
                    ...(unarchiving.includes(root.id) ? { "aria-disabled": "true" } : {}),
                  })
                  .on("click", () =>
                    Message.PressedUnarchive({
                      session: root.id,
                      title,
                      leaving: show === "archived",
                    }),
                  )
                  .children("Unarchive"),
            ),
          ),
          found !== null &&
            h.p
              .class(styles.snippet)
              .attr("id", note ?? "")
              .children(pieces(h, found.snippet, found.marks)),
        ),
    );
};

const optionsOf = (workspaces: ReadonlyArray<Workspace>, roots: ReadonlyArray<Root>) => ({
  open: workspaces.filter(({ archived }) => !archived),
  archived: workspaces.filter(
    ({ archived, id }) => archived && roots.some(({ workspace }) => workspace?.id === id),
  ),
});

const workspaceChoice = (
  h: H,
  choice: Choice,
  workspaces: ReadonlyArray<Workspace>,
  roots: ReadonlyArray<Root>,
) => {
  const { open, archived } = optionsOf(workspaces, roots);
  const option = (value: string, label: string) =>
    h.option.key(value).attr("value", value).children(label);
  const named = (list: ReadonlyArray<Workspace>) =>
    list.map(({ id, name }) => option(choiceValue({ _tag: "InWorkspace", id }), name));
  return h.select
    .class(styles.select)
    .attr("aria-label", "Workspace")
    .value(choiceValue(choice))
    .on("change", ({ value }) => Message.PickedWorkspace({ choice: choiceOf(value) }))
    .children(
      option(choiceValue(anyWorkspace), "All workspaces"),
      open.length > 0 && h.optgroup.attr("label", "Workspaces").children(named(open)),
      archived.length > 0 &&
        h.optgroup.attr("label", "Archived workspaces").children(named(archived)),
      option(choiceValue({ _tag: "NoWorkspace" }), "No workspace"),
    );
};

const shows: ReadonlyArray<readonly [Show, string]> = [
  ["all", "All"],
  ["archived", "Archived"],
];

const bar = (
  h: H,
  { query, show, choice }: typeof Model.Type,
  workspaces: ReadonlyArray<Workspace>,
  roots: ReadonlyArray<Root>,
) =>
  h.div.class(styles.bar).children(
    h.input
      .class(styles.search)
      .attrs({
        type: "search",
        "aria-label": "Search sessions",
        placeholder: "Search titles and messages",
        autocomplete: "off",
        spellcheck: "false",
        "data-autofocus": "",
      })
      .value(query)
      .on("input", ({ value }) => Message.TypedQuery({ query: value })),
    h.div
      .class(styles.seg)
      .attrs({ role: "group", "aria-label": "Show" })
      .children(
        shows.map(([value, label]) =>
          h.button
            .key(value)
            .attrs({ type: "button", "aria-pressed": show === value ? "true" : "false" })
            .on("click", () => Message.PickedShow({ show: value }))
            .children(label),
        ),
      ),
    workspaceChoice(h, choice, workspaces, roots),
  );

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
