import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import type * as Renderer from "effect/ui/Renderer";
import * as Subscription from "effect/ui/Subscription";
import * as UiSchema from "effect/ui/UiSchema";
import type * as View from "effect/ui/View";
import * as Html from "effect/ui/html/Html";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";
import { Daemon, type UiPlugin } from "@usepico/ui/client";
import { FilesUiApi } from "./actions.ts";
import { type Entry, FileViewProps, type Line, Listing, readLimit } from "./schemas.ts";
import { basename } from "./ui/names.ts";
import { Listed, Offline, queries } from "./ui/queries.ts";
import { WatchShown } from "./ui/shown.ts";
import { mebibytes } from "./ui/size.ts";
import styles from "./ui/files.module.css";

export const textLimit = 1024 * 1024;

type FileOf = Extract<(typeof FileViewProps.Type)["file"], { readonly kind: "file" }>;
type FolderOf = Extract<(typeof FileViewProps.Type)["file"], { readonly kind: "directory" }>;

export interface TextShown {
  readonly file: FileOf;
  readonly text: string;
  readonly truncated: boolean;
  readonly line: Line | undefined;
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
  Loaded: { text: Schema.String, truncated: Schema.Boolean },
  Offline: {},
  Failed: { message: Schema.String },
  Aimed: {},
  Shown: { shown: Schema.Boolean },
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

const reading = (file: FileOf) =>
  Stream.callback<typeof Message.Type, never, Daemon>((queue) =>
    Effect.gen(function* () {
      const daemon = yield* Daemon;
      yield* Queue.offer(queue, Message.Reading());
      const truncated = file.size > textLimit;
      if (file.size === 0)
        return yield* Queue.offer(queue, Message.Loaded({ text: "", truncated }));
      const { data } = yield* daemon
        .call(FilesUiApi.actions.read, { path: file.path, length: Math.min(file.size, textLimit) })
        .pipe(
          Effect.tapError((failed) =>
            Queue.offer(
              queue,
              failed._tag === "Offline"
                ? Message.Offline()
                : Message.Failed({ message: failed.message }),
            ),
          ),
          Effect.retry({
            while: ({ _tag }) => _tag === "Offline",
            schedule: Schedule.spaced("1 second"),
          }),
        );
      yield* Queue.offer(queue, Message.Loaded({ text: decoded(data, truncated), truncated }));
    }).pipe(Effect.ignore),
  );

const keyOf = (line: Line | undefined) => (line === undefined ? "" : `${line.from}-${line.to}`);

const note = <Msg>(h: Html.H<Msg>, role: "status" | "alert", text: string) =>
  h.p.class(styles.notice).attr("role", role).children(text);

type ViewOf<Shown> = <Msg>(h: Html.H<Msg>, shown: Shown) => View.Content<Msg, UiPlugin.Services>;

// The component of a viewer that shows the text of a file. It reads the first 1 MiB of the file, reads again
// when the file's path, mtime or size changes, and keeps the old text on show meanwhile. It draws loading,
// pico being away, a read that failed and the cut text itself; view draws the text.
const text = (view: ViewOf<TextShown>) =>
  Html.component({
    name: "FileText",
    props: FileViewProps,
    model: Schema.Struct({
      text: Schema.NullOr(Schema.String),
      truncated: Schema.Boolean,
      problem: Schema.NullOr(Schema.Struct({ offline: Schema.Boolean, message: Schema.String })),
      aimed: Schema.String,
    }),
    message: Message,
  }).make({
    init: () => ({ text: null, truncated: false, problem: null, aimed: "" }),
    update: {
      Reading: ($) => $.evolve({ problem: () => null }),
      Loaded: ($, { text, truncated }) => {
        const key = `${$.props.file.path}:${keyOf($.props.line)}`;
        const next = $.evolve({
          text: () => text,
          truncated: () => truncated,
          problem: () => null,
        });
        return $.props.line === undefined || $.model.aimed === key
          ? next
          : next
              .evolve({ aimed: () => key })
              .run(HtmlCommand.scrollIntoView(Anchor, () => Component.noop, { block: "center" }));
      },
      Offline: ($) => $.evolve({ problem: () => ({ offline: true, message: "" }) }),
      Failed: ($, { message }) => $.evolve({ problem: () => ({ offline: false, message }) }),
      Aimed: ($) =>
        $.model.text === null
          ? $.model
          : $.evolve({ aimed: () => `${$.props.file.path}:${keyOf($.props.line)}` }).run(
              HtmlCommand.scrollIntoView(Anchor, () => Component.noop, { block: "center" }),
            ),
      Shown: ($) => $.model,
    },
    subscriptions: ({ props: { file, line } }) =>
      file.kind === "file"
        ? [
            Subscription.make("text", [file.path, file.mtime, file.size], () => reading(file)),
            Subscription.make("line", keyOf(line), () =>
              line === undefined ? Stream.empty : Stream.make(Message.Aimed()),
            ),
          ]
        : [],
    view: (h, model) => {
      const { file, line } = h.props;
      if (file.kind !== "file") return h.div;
      const { problem } = model;
      return h.div
        .class(styles.viewer)
        .attr("aria-busy", model.text === null && problem === null ? "true" : "false")
        .children(
          problem !== null &&
            (problem.offline
              ? note(h, "status", "Available when connected to pico")
              : note(h, "alert", `The file could not be read: ${problem.message}`)),
          model.text !== null &&
            h.div
              .class(styles.body)
              .attrs({ tabindex: "0", role: "region", "aria-label": basename(file.path) })
              .children(
                view(h, {
                  file,
                  text: model.text,
                  truncated: model.truncated,
                  line,
                  anchor: Anchor,
                }),
              ),
          model.text !== null &&
            model.truncated &&
            h.p
              .class(styles.foot)
              .attr("role", "status")
              .children(`Showing the first ${mebibytes(textLimit)} of ${mebibytes(file.size)}.`),
        );
    },
  });

const DirectoryMessage = UiSchema.TaggedEnum({
  Shown: { shown: Schema.Boolean },
  Saw: { listing: Schema.Union([Listing, Offline]) },
});

// The component of a viewer that lists a folder. It follows the folder's entries, up to 5000, and draws
// loading, pico being away and a listing that failed; view draws the entries. It stops following while
// its tab is hidden, and lists once when the tab shows again.
const directory = (view: ViewOf<DirectoryShown>) =>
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

export const FileViewer = { text, directory, readLimit };
