import * as Effect from "effect/Effect";
import * as Mount from "effect/ui/Mount";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Component from "effect/ui/Component";
import * as Subscription from "effect/ui/Subscription";
import * as Html from "effect/ui/html/Html";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";
import { TabPlace } from "@usepico/ui/client";
import { FileViewProps, textLimit } from "../schemas.ts";
import { Content, note, type ViewOf } from "../viewer-kit.ts";
import { endOf, Holding, topOf } from "./scroll/kept-place.ts";
import { basename } from "./names.ts";
import { noteOf, stopped, tools } from "./tail/foot.ts";
import { arrive, counted, Part, windowOf } from "./tail/part.ts";
import styles from "./files.module.css";
import {
  decoded,
  goes,
  heard,
  keyOf,
  tailShown,
  livePart,
  Message,
  type TextShown,
} from "./tail/text-parts.ts";

const Anchor = Html.ref("Anchor", "div");

export const text = <R = never>(
  view: ViewOf<TextShown, R>,
  options?: { readonly foot?: boolean; readonly tail?: boolean },
) => {
  const tail = options?.tail === true;
  return Html.component({
    name: "FileText",
    props: FileViewProps,
    model: Schema.Struct({
      loaded: Schema.NullOr(
        Schema.Struct({
          path: Schema.String,
          whole: Schema.String,
          clipped: Schema.String,
          full: Schema.Boolean,
        }),
      ),
      problem: Schema.NullOr(Schema.Struct({ offline: Schema.Boolean, message: Schema.String })),
      aimed: Schema.String,
      placed: Schema.NullOr(Schema.Finite),
      // The kept place has been read, and what to read depends on it.
      ready: Schema.Boolean,
      // What the reader asked for: the start of the file or, by a press or by a kept place, its end.
      end: Schema.Boolean,
      // The reader is at the bottom, where the part follows the file.
      following: Schema.Boolean,
      // The start of the part a kept place names, when its reader was not at the end.
      from: Schema.NullOr(Schema.Int),
      part: Schema.NullOr(Part),
      // Where a press sends the reader when what it asked for is on screen.
      goto: Schema.Struct({ id: Schema.Int, to: Schema.Literals(["top", "bottom"]) }),
      pending: Schema.NullOr(Schema.Literals(["top", "bottom"])),
      again: Schema.Int,
    }),
    message: Message,
  }).make({
    init: () => ({
      loaded: null,
      problem: null,
      aimed: "",
      placed: null,
      ready: false,
      end: false,
      following: false,
      from: null,
      part: null,
      goto: { id: 0, to: "bottom" },
      pending: null,
      again: 0,
    }),
    onPropsChange: (props, previous) =>
      tail &&
      props.file.kind === "file" &&
      previous.file.kind === "file" &&
      props.file.path === previous.file.path &&
      props.file.size === previous.file.size &&
      props.file.version !== previous.file.version
        ? Message.Recount()
        : undefined,
    update: {
      Reading: ($) => $.evolve({ problem: () => null }),
      Loaded: ($, { path, data, hash, offset, joined, reading }) => {
        const size = $.props.file.kind === "file" ? $.props.file.size : 0;
        const wants = tail && $.model.end && size > textLimit ? "tail" : "text";
        if (reading !== wants) return $.model;
        const pending = $.model.pending;
        const sent = (goto: typeof $.model.goto) =>
          pending === null ? goto : { id: goto.id + 1, to: pending };
        if (reading === "tail") {
          const held = livePart($.model.part, path, size);
          const part = arrive(
            held,
            { path, offset, data, hash, joined: joined && held !== null },
            $.model.following,
          );
          return $.evolve({
            part: () => part,
            loaded: () => null,
            problem: () => null,
            pending: () => null,
            goto: sent,
          });
        }
        const full = data.length === textLimit;
        const key = `${path}:${keyOf($.props.line)}:${$.props.arrivals ?? 0}`;
        const next = $.evolve({
          loaded: () => ({
            path,
            whole: decoded(data, false),
            clipped: full ? decoded(data, true) : "",
            full,
          }),
          part: () => null,
          problem: () => null,
          pending: () => null,
          goto: sent,
        });
        return $.props.line === undefined ||
          $.model.aimed === key ||
          !goes($.props.arrivals, $.model.placed)
          ? next
          : next
              .evolve({ aimed: () => key })
              .run(HtmlCommand.scrollIntoView(Anchor, () => Component.noop, { block: "center" }));
      },
      Offline: ($) => $.evolve({ problem: () => ({ offline: true, message: "" }) }),
      Failed: ($, { message }) => $.evolve({ problem: () => ({ offline: false, message }) }),
      Placed: ($, { top, end, tail: kept }) =>
        $.evolve({
          placed: () => top,
          ready: () => true,
          end: () => tail && kept !== null,
          following: () => tail && end,
          from: () => (tail && !end ? kept : null),
        }),
      Reached: ($, { at }) => $.evolve({ following: () => tail && at }),
      Pressed: ($, { id }) => {
        if (!tail) return $.model;
        const to = id === "end" ? "bottom" : "top";
        const size = $.props.file.kind === "file" ? $.props.file.size : 0;
        const shown =
          id === "end"
            ? livePart(
                $.model.part,
                $.props.file.kind === "file" ? $.props.file.path : "",
                size,
              ) !== null
            : $.model.loaded !== null && $.model.part === null;
        return $.evolve({
          end: () => id === "end",
          following: () => id === "end",
          from: () => null,
          pending: () => (shown ? null : to),
          goto: (goto) => (shown ? { id: goto.id + 1, to } : goto),
        });
      },
      Counted: ($, answer) => {
        const { part } = $.model;
        return part === null ? $.model : $.evolve({ part: () => counted(part, answer) });
      },
      Recount: ($) => $.evolve({ again: (again) => again + 1 }),
      Aimed: ($) =>
        $.model.loaded === null && $.model.part === null
          ? $.model
          : !goes($.props.arrivals, $.model.placed)
            ? $.model
            : $.model.end
              ? $.evolve({ end: () => false, following: () => false, from: () => null })
              : $.evolve({
                  aimed: () =>
                    `${$.props.file.path}:${keyOf($.props.line)}:${$.props.arrivals ?? 0}`,
                }).run(
                  HtmlCommand.scrollIntoView(Anchor, () => Component.noop, { block: "center" }),
                ),
    },
    subscriptions: ({ props: { line, arrivals, viewer, file } }) => [
      Subscription.make("line", `${keyOf(line)}:${arrivals ?? 0}`, () =>
        line === undefined ? Stream.empty : Stream.make(Message.Aimed()),
      ),
      Subscription.make("place", [viewer ?? "", file.path], () =>
        Stream.unwrap(
          Effect.gen(function* () {
            const last = yield* (yield* TabPlace).last;
            const kept = viewer === undefined ? null : endOf(last, viewer, file.path);
            return Stream.make(
              Message.Placed({
                top: viewer === undefined ? null : topOf(last, viewer, file.path),
                end: kept?.end ?? false,
                tail: kept?.tail ?? null,
              }),
            );
          }),
        ),
      ),
    ],
    view: (h, model) => {
      const { file, line } = h.props;
      if (file.kind !== "file") return h.div;
      const { problem } = model;
      const loaded = model.loaded?.path === file.path ? model.loaded : null;
      const part = livePart(model.part, file.path, file.size);
      const truncated = loaded !== null && loaded.full && file.size > textLimit;
      const wants = tail && model.end && file.size > textLimit ? "tail" : "text";
      const big = tail && file.size > textLimit;
      const shownTail = part === null ? undefined : tailShown(part);
      const bytes = part === null ? 0 : part.end - part.start;
      const words =
        part !== null
          ? noteOf(
              {
                part: "end",
                bytes,
                stopped: stopped(model.following, bytes, part.end, file.size),
              },
              file.size,
            )
          : truncated && options?.foot !== false
            ? noteOf({ part: "start" }, file.size)
            : undefined;
      const showing = part !== null || loaded !== null;
      return h.div
        .class(styles.viewer)
        .attr("aria-busy", !showing && problem === null ? "true" : "false")
        .children(
          !showing &&
            problem !== null &&
            (problem.offline
              ? note(h, "status", "Available when connected to pico")
              : note(h, "alert", `The file could not be read: ${problem.message}`)),
          showing &&
            h.div
              .class(tail ? `${styles.body} ${styles.follows}` : styles.body)
              .attrs({ tabindex: "0", role: "region", "aria-label": basename(file.path) })
              .onMount(
                Holding({
                  viewer: h.props.viewer ?? null,
                  path: file.path,
                  aimed: model.aimed,
                  follow: tail,
                  goto: model.goto,
                  tail: part === null ? null : part.start,
                }).pipe(Mount.map((at) => Message.Reached({ at }))),
              )
              .children(
                view(h, {
                  file,
                  text:
                    part !== null
                      ? ""
                      : truncated
                        ? (loaded?.clipped ?? "")
                        : (loaded?.whole ?? ""),
                  truncated,
                  line,
                  top: model.placed ?? 0,
                  anchor: Anchor,
                  tail: shownTail,
                }),
              ),
          model.ready &&
            Content.render(h, {
              key: file.path,
              props: {
                file,
                reading: wants,
                ...(wants === "tail"
                  ? { window: windowOf(part, file.size, model.following, model.from) }
                  : {}),
                ...(words === undefined ? {} : { note: words }),
                ...(big && showing ? { tools } : {}),
                ...(part === null
                  ? {}
                  : {
                      count: {
                        offset: part.anchor.offset,
                        hash: part.anchor.hash,
                        length: part.anchor.length,
                        since: part.anchor.since,
                        again: model.again,
                      },
                    }),
              },
              onEmit: (event) => heard(event, file.path),
              fallback: () => h.span,
            }),
        );
    },
  });
};
