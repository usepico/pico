import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import type * as Renderer from "effect/ui/Renderer";
import * as Subscription from "effect/ui/Subscription";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";
import { TabPlace, WatchShown } from "@usepico/ui/client";
import {
  ContentHash,
  type Entry,
  FileViewProps,
  type Line,
  Listing,
  textLimit,
} from "./schemas.ts";
import { bytes } from "./bytes.ts";
import {
  Content,
  type ContentEvent,
  type FileOf,
  type FolderOf,
  note,
  type ViewOf,
} from "./viewer-kit.ts";
import { endOf, Holding, topOf } from "./ui/scroll/kept-place.ts";
import { basename } from "./ui/names.ts";
import { Listed, Offline, queries } from "./ui/queries.ts";
import { mebibytes } from "./ui/size.ts";
import { noteOf, stopped, tools } from "./ui/tail/foot.ts";
import { arrive, counted, firstNumber, Part, windowOf } from "./ui/tail/part.ts";
import styles from "./ui/files.module.css";

export interface TextShown {
  readonly file: FileOf;
  readonly text: string;
  readonly truncated: boolean;
  readonly line: Line | undefined;
  // How far the reader left the file scrolled, in pixels, for a view that scrolls within itself. The element
  // around a view that does not restores it without the view.
  readonly top: number;
  readonly anchor: Renderer.Ref<HTMLDivElement>;
  // Set instead of text when the end of a large file is shown: its blocks of whole lines, and the width of
  // the column of line numbers, which are blank until they are known.
  readonly tail: TailShown | undefined;
}

export interface TailShown {
  readonly blocks: ReadonlyArray<{
    readonly offset: number;
    readonly text: string;
    readonly lines: number;
    readonly first: number | null;
  }>;
  readonly digits: number;
}

export interface DirectoryShown {
  readonly file: FolderOf;
  readonly entries: ReadonlyArray<Entry>;
  readonly truncated: boolean;
}

const Anchor = Html.ref("Anchor", "div");

const Message = UiSchema.TaggedEnum({
  Reading: {},
  Loaded: {
    path: Schema.String,
    data: Schema.Uint8Array,
    hash: ContentHash,
    offset: Schema.Int,
    joined: Schema.Boolean,
    reading: Schema.Literals(["text", "bytes", "tail"]),
  },
  Offline: {},
  Failed: { message: Schema.String },
  Aimed: {},
  Placed: {
    top: Schema.NullOr(Schema.Finite),
    end: Schema.Boolean,
    tail: Schema.NullOr(Schema.Int),
  },
  // The reader got to the bottom of the view, or left it.
  Reached: { at: Schema.Boolean },
  Pressed: { id: Schema.String },
  Counted: { offset: Schema.Int, hash: ContentHash, from: Schema.Int, breaks: Schema.Int },
  Recount: {},
});

const decoder = new TextDecoder();

// A cut file may end in the middle of a character, which is left out.
const decoded = (bytes: Uint8Array, cut: boolean) => {
  let end = bytes.length;
  if (cut) {
    let back = 0;
    while (back < 3 && end - back > 0 && ((bytes[end - back - 1] ?? 0) & 0xc0) === 0x80) back++;
    const lead = bytes[end - back - 1] ?? 0;
    const need = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1;
    if (need > back + 1) end -= back + 1;
  }
  return decoder.decode(bytes.subarray(0, end));
};

const heard = (event: typeof ContentEvent.Type, path: string) => {
  switch (event._tag) {
    case "Reading":
      return Message.Reading();
    case "Got":
      return event.file.path === path
        ? Message.Loaded({
            path,
            data: event.data,
            hash: event.hash,
            offset: event.offset,
            joined: event.joined,
            reading: event.reading,
          })
        : undefined;
    case "Pressed":
      return Message.Pressed({ id: event.id });
    case "Counted":
      return Message.Counted(event);
    case "Offline":
      return Message.Offline();
    case "Failed":
      return Message.Failed({ message: event.message });
  }
};

const keyOf = (line: Line | undefined) => (line === undefined ? "" : `${line.from}-${line.to}`);

// A link that was clicked, or a file with no place kept, goes to its line; a kept place wins over the line
// that a reloaded tab still has in its props.
const goes = (arrivals: number | undefined, placed: number | null) =>
  (arrivals ?? 0) > 0 || placed === null;

const digitsOf = (count: number) => String(Math.max(count, 1)).length;

// Whether a part of the file still is a true view of it: the file has not become shorter than the part, and
// a part with no text is not what a file that holds bytes past its start is.
const livePart = (part: Part | null, path: string, size: number) =>
  part !== null &&
  part.path === path &&
  size >= part.end &&
  (part.blocks.length > 0 || size <= part.start)
    ? part
    : null;

const text = <R = never>(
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
  })
    .make({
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
          const sent = pending === null ? {} : { goto: { id: $.model.goto.id + 1, to: pending } };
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
              ...(pending === null ? {} : { goto: () => sent["goto"] as never }),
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
            ...(pending === null ? {} : { goto: () => sent["goto"] as never }),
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
              ? livePart($.model.part, $.props.file.kind === "file" ? $.props.file.path : "", size) !==
                null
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
        const shownTail =
          part === null
            ? undefined
            : (() => {
                const first = firstNumber(part);
                let at = first;
                return {
                  blocks: part.blocks.map((block) => {
                    const numbered = { ...block, first: at };
                    if (at !== null) at += block.lines;
                    return numbered;
                  }),
                  digits: digitsOf(part.end),
                };
              })();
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
                .class(styles.body)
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
                    text: part !== null ? "" : truncated ? (loaded?.clipped ?? "") : (loaded?.whole ?? ""),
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
    })
};

const DirectoryMessage = UiSchema.TaggedEnum({
  Shown: { shown: Schema.Boolean },
  Saw: { listing: Schema.Union([Listing, Offline]) },
});

const directory = <R = never>(view: ViewOf<DirectoryShown, R>) =>
  Html.component({
    name: "FileDirectory",
    props: FileViewProps,
    model: Schema.Struct({
      shown: Schema.Boolean,
      last: Schema.NullOr(
        Schema.Struct({ path: Schema.String, listing: Schema.Union([Listing, Offline]) }),
      ),
    }),
    message: DirectoryMessage,
    queries: {
      listing: {
        query: Listed,
        args: ({ props, model }) =>
          props.file.kind === "directory" && model.shown ? { path: props.file.path } : undefined,
        onChange: (result) =>
          Option.match(AsyncResult.value(result), {
            onNone: () => undefined,
            onSome: (listing) => DirectoryMessage.Saw({ listing }),
          }),
      },
    },
  })
    .make({
      init: () => ({ shown: true, last: null }),
      update: {
        Shown: ($, { shown }) => $.evolve({ shown: () => shown }),
        Saw: ($, { listing }) =>
          $.evolve({
            last: () => ({
              path: $.props.file.kind === "directory" ? $.props.file.path : "",
              listing,
            }),
          }),
      },
      view: (h, model) => {
        const { file } = h.props;
        const shownList = (value: Listing | typeof Offline.Type) =>
          !("entries" in value)
            ? note(h, "status", "Available when connected to pico")
            : file.kind === "directory"
              ? view(h, { file, entries: value.entries, truncated: value.truncated })
              : null;
        const kept =
          model.last !== null && model.last.path === file.path ? model.last.listing : undefined;
        const body = AsyncResult.match(h.queries.listing, {
          onInitial: () => (kept === undefined ? note(h, "status", "Loading") : shownList(kept)),
          onFailure: (failure) =>
            note(
              h,
              "alert",
              Option.getOrElse(AsyncResult.error(failure), () => "The folder could not be listed"),
            ),
          onSuccess: ({ value }) => shownList(value),
        });
        return h.div
          .class(styles.viewer)
          .onMount(WatchShown().pipe(Mount.map((shown) => DirectoryMessage.Shown({ shown }))))
          .children(body);
      },
    })
    .pipe(Component.provide(queries));

export { type BytesShown } from "./bytes.ts";
export const FileViewer = { text, directory, bytes };
