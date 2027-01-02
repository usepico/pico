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
import { type Entry, FileViewProps, type Line, Listing, textLimit } from "./schemas.ts";
import { bytes } from "./bytes.ts";
import {
  Content,
  type ContentEvent,
  type FileOf,
  type FolderOf,
  note,
  type ViewOf,
} from "./viewer-kit.ts";
import { Holding, topOf } from "./ui/scroll/kept-place.ts";
import { basename } from "./ui/names.ts";
import { Listed, Offline, queries } from "./ui/queries.ts";
import { mebibytes } from "./ui/size.ts";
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
}

export interface DirectoryShown {
  readonly file: FolderOf;
  readonly entries: ReadonlyArray<Entry>;
  readonly truncated: boolean;
}

const Anchor = Html.ref("Anchor", "div");

const Message = UiSchema.TaggedEnum({
  Reading: {},
  Loaded: { path: Schema.String, data: Schema.Uint8Array },
  Offline: {},
  Failed: { message: Schema.String },
  Aimed: {},
  Placed: { top: Schema.NullOr(Schema.Finite) },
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
      return event.file.path === path ? Message.Loaded({ path, data: event.data }) : undefined;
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

const text = <R = never>(view: ViewOf<TextShown, R>, options?: { readonly foot?: boolean }) =>
  Html.component({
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
    }),
    message: Message,
  }).make({
    init: () => ({ loaded: null, problem: null, aimed: "", placed: null }),
    update: {
      Reading: ($) => $.evolve({ problem: () => null }),
      Loaded: ($, { path, data }) => {
        const full = data.length === textLimit;
        const key = `${path}:${keyOf($.props.line)}:${$.props.arrivals ?? 0}`;
        const next = $.evolve({
          loaded: () => ({
            path,
            whole: decoded(data, false),
            clipped: full ? decoded(data, true) : "",
            full,
          }),
          problem: () => null,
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
      Placed: ($, { top }) => $.evolve({ placed: () => top }),
      Aimed: ($) =>
        $.model.loaded === null || !goes($.props.arrivals, $.model.placed)
          ? $.model
          : $.evolve({
              aimed: () => `${$.props.file.path}:${keyOf($.props.line)}:${$.props.arrivals ?? 0}`,
            }).run(HtmlCommand.scrollIntoView(Anchor, () => Component.noop, { block: "center" })),
    },
    subscriptions: ({ props: { line, arrivals, viewer, file } }) => [
      Subscription.make("line", `${keyOf(line)}:${arrivals ?? 0}`, () =>
        line === undefined ? Stream.empty : Stream.make(Message.Aimed()),
      ),
      Subscription.make("place", [viewer ?? "", file.path], () =>
        Stream.unwrap(
          Effect.gen(function* () {
            const last = yield* (yield* TabPlace).last;
            return Stream.make(
              Message.Placed({ top: viewer === undefined ? null : topOf(last, viewer, file.path) }),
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
      const truncated = loaded !== null && loaded.full && file.size > textLimit;
      return h.div
        .class(styles.viewer)
        .attr("aria-busy", loaded === null && problem === null ? "true" : "false")
        .children(
          loaded === null &&
            problem !== null &&
            (problem.offline
              ? note(h, "status", "Available when connected to pico")
              : note(h, "alert", `The file could not be read: ${problem.message}`)),
          loaded !== null &&
            h.div
              .class(styles.body)
              .attrs({ tabindex: "0", role: "region", "aria-label": basename(file.path) })
              .onMount(
                Holding({ viewer: h.props.viewer ?? null, path: file.path, aimed: model.aimed }),
              )
              .children(
                view(h, {
                  file,
                  text: truncated ? loaded.clipped : loaded.whole,
                  truncated,
                  line,
                  top: model.placed ?? 0,
                  anchor: Anchor,
                }),
              ),
          Content.render(h, {
            key: file.path,
            props: {
              file,
              reading: "text",
              ...(truncated && options?.foot !== false
                ? { note: `Showing the first ${mebibytes(textLimit)} of ${mebibytes(file.size)}.` }
                : {}),
            },
            onEmit: (event) => heard(event, file.path),
            fallback: () => h.span,
          }),
        );
    },
  });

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
