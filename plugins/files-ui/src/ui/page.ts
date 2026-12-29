import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import * as UiSchema from "effect/ui/UiSchema";
import type * as View from "effect/ui/View";
import * as Html from "effect/ui/html/Html";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";
import { Layout } from "@usepico/ui/client";
import { FilePage, FileView, type Line, type Viewer } from "../api.ts";
import { icon, type IconName } from "@usepico/ui/client";
import { crumbsOf, basename, byOrder, fitCrumbs, labelsOf } from "./names.ts";
import { Offline } from "./queries.ts";
import { Nearest, Opened, pageQueries, Seen } from "./page-queries.ts";
import { placeFor } from "./place.ts";
import { CrumbRoom, WatchMenu, WatchShown } from "./shown.ts";
import styles from "./files.module.css";

const Message = UiSchema.TaggedEnum({
  Shown: { shown: Schema.Boolean },
  Roomed: { room: Schema.Int },
  Menu: { open: Schema.Boolean },
  Left: {},
  Picked: { page: Schema.String, type: Schema.String, focus: Schema.Boolean },
  Opened: { path: Schema.String, where: Schema.Literals(["replace", "beside"]) },
  Saw: { seen: Schema.Union([Seen, Offline]) },
});

const Choice = Html.ref("Choice", "button");
const More = Html.ref("More", "button");

const scoped = <Msg>(h: Html.H<Msg>, label: string) => {
  const slash = label.indexOf("/") + 1;
  return [h.span.class(styles.scope).children(label.slice(0, slash)), label.slice(slash)];
};

const viewersOf = (viewers: ReadonlyArray<Viewer>, line: Line | undefined) => {
  const marks = (viewer: Viewer) => (line !== undefined && viewer.lines === true ? 0 : 1);
  const sorted = viewers.toSorted((a, b) => marks(a) - marks(b) || byOrder(a, b));
  return sorted.filter(({ type }, at) => sorted.findIndex((other) => other.type === type) === at);
};

export const PageView = Html.component({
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
    init: () => ({ shown: true, room: null, menu: false, chosen: null, last: null }),
    update: {
      Shown: ($, { shown }) => $.evolve({ shown: () => shown }),
      Roomed: ($, { room }) => $.evolve({ room: () => room }),
      Menu: ($, { open }) =>
        open
          ? $.evolve({ menu: () => true })
          : $.evolve({ menu: () => false }).run(HtmlCommand.focus(More, () => Component.noop)),
      Left: ($) => $.evolve({ menu: () => false }),
      Picked: ($, { page, type, focus }) => {
        const next = $.evolve({ chosen: () => ({ page, type }) });
        return focus ? next.run(HtmlCommand.focus(Choice.at(type), () => Component.noop)) : next;
      },
      Saw: ($, { seen }) => $.evolve({ last: () => ({ path: $.props.path, seen }) }),
      Opened: ($, { path, where }) =>
        $.evolve({ menu: () => false }).run(Layout.open(FilePage, { path }, { where })),
    },
    view: (h, model) => {
      const { path, line } = h.props;
      const seen =
        Option.getOrUndefined(AsyncResult.value(h.queries.page)) ??
        (model.last?.path === path ? model.last.seen : undefined);
      const found =
        seen?._tag === "Seen" && seen.state._tag === "Found" ? seen.state.file : undefined;
      const page = JSON.stringify([path, line?.from, line?.to]);
      const crumbs = crumbsOf(found?.path ?? path);
      const { hidden, shown: nearer } = fitCrumbs(crumbs, model.room);
      const goes = (to: string) => (click: { readonly ctrl: boolean; readonly meta: boolean }) => {
        const where = placeFor(click, "replace");
        return where === undefined ? undefined : Message.Opened({ path: to, where });
      };
      const viewers = seen?._tag === "Seen" ? viewersOf(seen.viewers, line) : [];
      const current =
        viewers.find(({ type }) => model.chosen?.page === page && model.chosen.type === type) ??
        viewers[0];
      const labels = labelsOf(viewers.map(({ type }) => type));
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
          );
        return FileView(current.type).render(h, {
          key: current.type,
          props: { file: found, ...(line === undefined ? {} : { line }) },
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
          h.div.class(styles.bar).children(
            h.nav
              .class(styles.crumbs)
              .attr("aria-label", "Path")
              .onMount(CrumbRoom().pipe(Mount.map((room) => Message.Roomed({ room }))))
              .children(
                h.ol.class(styles.trail).children(
                  hidden.length > 0 &&
                    h.li
                      .key("more")
                      .class(styles.step)
                      .children(
                        h.button
                          .ref(More)
                          .class(styles.crumb, styles.more)
                          .attrs({
                            type: "button",
                            "aria-label": "Folders above",
                            "aria-haspopup": "true",
                            "aria-expanded": model.menu ? "true" : "false",
                          })
                          .on("click", Message.Menu({ open: !model.menu }))
                          .children("…"),
                        model.menu &&
                          h.ul
                            .class(styles.menu)
                            .attr("aria-label", "Folders above")
                            .onMount(
                              WatchMenu().pipe(
                                Mount.map((how) =>
                                  how === "escape" ? Message.Menu({ open: false }) : Message.Left(),
                                ),
                              ),
                            )
                            .children(
                              hidden.map(({ path: to }) =>
                                h.li
                                  .key(to)
                                  .children(
                                    h.button
                                      .class(styles.item)
                                      .attrs({ type: "button", title: to })
                                      .on("click", goes(to))
                                      .children(h.span.children(to)),
                                  ),
                              ),
                            ),
                      ),
                  nearer.map(({ name, path: to }, at) =>
                    h.li
                      .key(to)
                      .class(styles.step)
                      .attrs(
                        at === 0 && hidden.length === 0 && name === "/" ? { "data-root": "" } : {},
                      )
                      .children(
                        h.button
                          .class(styles.crumb)
                          .attr("type", "button")
                          .on("click", goes(to))
                          .children(name),
                      ),
                  ),
                  h.li
                    .key(crumbs.at(-1)?.path ?? "")
                    .class(styles.step)
                    .children(
                      h.h2
                        .class(styles.here)
                        .attr("title", crumbs.at(-1)?.name ?? "")
                        .children(crumbs.at(-1)?.name ?? ""),
                    ),
                ),
              ),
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
                      .on("click", Message.Picked({ page, type, focus: false }))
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
          ),
          h.div.class(styles.pane).children(pane()),
        );
    },
  })
  .pipe(Component.provide(pageQueries));
