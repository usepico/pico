import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import type * as View from "effect/ui/View";
import * as Html from "effect/ui/html/Html";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";
import { Layout, type OpenFile, WatchShown } from "@usepico/ui/client";
import { FilePage, FileView, Line, type Viewer } from "../api.ts";
import { icon, type IconName } from "@usepico/ui/client";
import { crumbsOf, basename, byOrder, fitCrumbs, labelsOf } from "./names.ts";
import { Offline } from "./queries.ts";
import { arrived } from "./page/arrived.ts";
import { Message, OpenLabel, openCommand, openLine } from "./page/message.ts";
import { Nearest, Opened, pageQueries, Seen } from "./page-queries.ts";
import { placeFor } from "./place.ts";
import { More, pathBar } from "./page/trail.ts";
import styles from "./files.module.css";

const Choice = Html.ref("Choice", "button");

const scoped = <Msg>(h: Html.H<Msg>, label: string) => {
  const slash = label.indexOf("/") + 1;
  return [h.span.class(styles.scope).children(label.slice(0, slash)), label.slice(slash)];
};

const viewersOf = (viewers: ReadonlyArray<Viewer>, line: Line | undefined) => {
  const marks = (viewer: Viewer) => (line !== undefined && viewer.lines === true ? 0 : 1);
  const sorted = viewers.toSorted((a, b) => marks(a) - marks(b) || byOrder(a, b));
  return sorted.filter(({ type }, at) => sorted.findIndex((other) => other.type === type) === at);
};

const showsView = (seen: typeof Seen.Type | typeof Offline.Type) =>
  seen._tag === "Seen" && seen.state._tag === "Found";

export const pageViewOver = (openFile: OpenFile | null) => {
  const Open = openFile === null ? null : openCommand(openFile);
  return Html.component({
    name: "FilePage",
    props: FilePage.props,
    model: Schema.Struct({
      shown: Schema.Boolean,
      room: Schema.NullOr(Schema.Int),
      menu: Schema.Boolean,
      chosen: Schema.NullOr(Schema.Struct({ page: Schema.String, type: Schema.String })),
      last: Schema.NullOr(
        Schema.Struct({ path: Schema.String, seen: Schema.Union([Seen, Offline]) }),
      ),
      press: Schema.Int,
      arrivals: Schema.Int,
      spent: Schema.Int,
      reached: Schema.NullOr(Schema.Struct({ path: Schema.String, line: Line })),
      opening: Schema.NullOr(Schema.Struct({ reason: Schema.NullOr(Schema.String) })),
    }),
    message: Message,
    queries: {
      page: {
        query: Opened,
        args: ({ props, model }) => (model.shown ? { path: props.path } : undefined),
        dropPrevious: true,
        onChange: (result) =>
          Option.match(AsyncResult.value(result), {
            onNone: () => undefined,
            onSome: (seen) => Message.Saw({ seen }),
          }),
      },
      nearest: {
        query: Nearest,
        args: ({ props, queries }) =>
          Option.exists(
            AsyncResult.value(queries.page),
            (seen) => seen._tag === "Seen" && seen.state._tag === "Missing",
          )
            ? { path: props.path }
            : undefined,
      },
    },
  })
    .make({
      init: () => ({
        shown: true,
        room: null,
        menu: false,
        chosen: null,
        last: null,
        press: 0,
        arrivals: 0,
        spent: 0,
        reached: null,
        opening: null,
      }),
      onPropsChange: (props, previous) =>
        props.path === previous.path ? undefined : Message.Moved(),
      subscriptions: () => [arrived],
      update: {
        Arrived: ($, { line }) =>
          $.evolve({
            arrivals: (arrivals) => arrivals + 1,
            reached: () => ({ path: $.props.path, line }),
          }),
        Shown: ($, { shown }) => $.evolve({ shown: () => shown }),
        Roomed: ($, { room }) => $.evolve({ room: () => room }),
        Menu: ($, { open }) =>
          open
            ? $.evolve({ menu: () => true })
            : $.evolve({ menu: () => false }).run(HtmlCommand.focus(More, () => Component.noop)),
        Left: ($) => $.evolve({ menu: () => false }),
        Picked: ($, { page, type, focus }) => {
          const next = $.evolve({ chosen: () => ({ page, type }), spent: () => $.model.arrivals });
          return focus ? next.run(HtmlCommand.focus(Choice.at(type), () => Component.noop)) : next;
        },
        Saw: ($, { seen }) => {
          const dropped =
            $.model.last?.path === $.props.path && showsView($.model.last.seen) && !showsView(seen);
          return $.evolve({
            last: () => ({ path: $.props.path, seen }),
            spent: (spent) => (dropped ? $.model.arrivals : spent),
          });
        },
        Moved: ($) =>
          $.evolve({
            press: (press) => press + 1,
            opening: () => null,
            spent: () => $.model.arrivals,
          }),
        PressedOpen: ($, { target }) => {
          const press = $.model.press + 1;
          const next = $.evolve({ press: () => press, opening: () => null });
          return Open === null ? $.model : next.run(Open.make({ target, press }));
        },
        OpenedByApp: ($, { press, how }) =>
          press !== $.model.press
            ? $.model
            : $.evolve({ opening: () => (how === "opened" ? null : { reason: null }) }),
        FailedToOpen: ($, { press, reason }) =>
          press !== $.model.press ? $.model : $.evolve({ opening: () => ({ reason }) }),
        Opened: ($, { path, where }) =>
          $.evolve({ menu: () => false }).run(Layout.open(FilePage, { path }, { where })),
      },
      view: (h, model) => {
        const { path } = h.props;
        const line = model.reached?.path === path ? model.reached.line : h.props.line;
        const seen =
          Option.getOrUndefined(AsyncResult.value(h.queries.page)) ??
          (model.last?.path === path ? model.last.seen : undefined);
        const found =
          seen?._tag === "Seen" && seen.state._tag === "Found" ? seen.state.file : undefined;
        const page = JSON.stringify([path, line?.from, line?.to]);
        const crumbs = crumbsOf(found?.path ?? path);
        const { hidden, shown: nearer } = fitCrumbs(crumbs, model.room);
        const goes =
          (to: string) => (click: { readonly ctrl: boolean; readonly meta: boolean }) => {
            const where = placeFor(click, "replace");
            return where === undefined ? undefined : Message.Opened({ path: to, where });
          };
        const viewers = seen?._tag === "Seen" ? viewersOf(seen.viewers, line) : [];
        const current =
          viewers.find(({ type }) => model.chosen?.page === page && model.chosen.type === type) ??
          viewers[0];
        const labels = labelsOf(viewers.map(({ type }) => type));
        const target = Open !== null && found?.kind === "file" ? found.path : null;
        const { opening } = model;
        const none = (
          name: IconName,
          title: string,
          text: string,
          action?: View.Content<typeof Message.Type>,
        ) =>
          h.div
            .class(styles.none)
            .children(icon(h, name, styles.icon), h.b.children(title), h.p.children(text), action);
        const pane = () => {
          if (seen?._tag === "Offline")
            return h.p
              .class(styles.notice)
              .attr("role", "status")
              .children("Available when connected to pico");
          if (seen === undefined)
            return AsyncResult.isFailure(h.queries.page)
              ? h.p
                  .class(styles.notice)
                  .attr("role", "alert")
                  .children(
                    `The path could not be followed: ${Option.getOrElse(AsyncResult.error(h.queries.page), () => "unknown")}`,
                  )
              : h.p.class(styles.notice).attr("role", "status").children("Loading");
          if (seen.state._tag === "Missing") {
            const nearest = Option.getOrNull(
              Option.flatMap(AsyncResult.value(h.queries.nearest), Option.fromNullishOr),
            );
            return none(
              "search-x",
              "No file here",
              `${path} does not exist. It may have been moved or not written yet.`,
              nearest === null
                ? undefined
                : h.button
                    .class(styles.action)
                    .attr("type", "button")
                    .on("click", (click) => {
                      const where = placeFor(click, "replace");
                      return where === undefined
                        ? undefined
                        : Message.Opened({ path: nearest, where });
                    })
                    .children(`Open ${basename(nearest)}`),
            );
          }
          if (seen.state._tag === "Unreadable")
            return none(
              "search-x",
              "Cannot open this path",
              `${path} cannot be read: ${seen.state.reason}.`,
            );
          if (current === undefined || found === undefined)
            return none(
              "file",
              "No plugin shows this file",
              `${basename(path)} is not text or an image, and no plugin that is on offers a view of it.`,
              target === null
                ? undefined
                : h.button
                    .class(styles.action)
                    .attrs({ type: "button", "data-testid": "files-ui/open-in-middle" })
                    .on("click", Message.PressedOpen({ target }))
                    .children(OpenLabel),
            );
          return FileView(current.type).render(h, {
            key: current.type,
            props: {
              file: found,
              ...(line === undefined ? {} : { line }),
              viewer: current.type,
              arrivals: model.arrivals - model.spent,
            },
            fallback: () =>
              none(
                "search-x",
                "This view is not available",
                `No plugin that is on draws ${labels[viewers.indexOf(current)]}.`,
              ),
          });
        };
        return h.section
          .class(styles.page)
          .onMount(WatchShown().pipe(Mount.map((shown) => Message.Shown({ shown }))))
          .children(
            h.div
              .class(styles.bar)
              .attr("data-testid", "files-ui/bar")
              .children(
                pathBar(h, { crumbs, hidden, nearer, menu: model.menu, goes }),
                viewers.length > 1 &&
                  h.div
                    .class(styles.by)
                    .attrs({ role: "radiogroup", "aria-label": "Shown by" })
                    .children(
                      viewers.map(({ type }, at) =>
                        h.button
                          .key(type)
                          .ref(Choice.at(type))
                          .class(styles.choice)
                          .attrs({
                            type: "button",
                            role: "radio",
                            "aria-checked": type === current?.type ? "true" : "false",
                            tabindex: type === current?.type ? "0" : "-1",
                          })
                          .on("click", () =>
                            type === current?.type
                              ? undefined
                              : Message.Picked({ page, type, focus: false }),
                          )
                          .on("keydown", (press) => {
                            const to = {
                              ArrowRight: viewers[(at + 1) % viewers.length],
                              ArrowDown: viewers[(at + 1) % viewers.length],
                              ArrowLeft: viewers[(at - 1 + viewers.length) % viewers.length],
                              ArrowUp: viewers[(at - 1 + viewers.length) % viewers.length],
                            }[press.key];
                            return to === undefined
                              ? undefined
                              : Message.Picked({ page, type: to.type, focus: true });
                          })
                          .children(scoped(h, labels[at] ?? "")),
                      ),
                    ),
                target !== null &&
                  h.button
                    .class(styles.open)
                    .attrs({
                      type: "button",
                      "aria-label": OpenLabel,
                      title: OpenLabel,
                      "data-testid": "files-ui/open-in-bar",
                    })
                    .on("click", Message.PressedOpen({ target }))
                    .children(icon(h, "arrow-up-right", styles.icon)),
              ),
            opening !== null &&
              h.p
                .class(styles.notice)
                .attr("role", opening.reason === null ? "status" : "alert")
                .children(openLine(basename(path), opening.reason)),
            h.div.class(styles.pane).children(pane()),
          );
      },
    })
    .pipe(Component.provide(pageQueries));
};
