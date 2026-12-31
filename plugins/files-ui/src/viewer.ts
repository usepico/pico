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
import { Daemon, WatchShown } from "@usepico/ui/client";
import { FilesUiApi } from "./actions.ts";
import { type Entry, FileViewProps, type Line, Listing, readLimit } from "./schemas.ts";
import { basename } from "./ui/names.ts";
import { Listed, Offline, queries } from "./ui/queries.ts";
import { mebibytes, sizeText } from "./ui/size.ts";
import styles from "./ui/files.module.css";

export const textLimit = 1024 * 1024;

export const FileOnDisk = FileViewProps.fields.file.members[1];

type FileOf = Extract<(typeof FileViewProps.Type)["file"], { readonly kind: "file" }>;
type FolderOf = Extract<(typeof FileViewProps.Type)["file"], { readonly kind: "directory" }>;

export interface TextShown {
  readonly file: FileOf;
  readonly text: string;
  readonly truncated: boolean;
  readonly line: Line | undefined;
  readonly anchor: Renderer.Ref<HTMLDivElement>;
}

export interface BytesShown {
  readonly file: FileOf;
  readonly data: Uint8Array;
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

type Read =
  | { readonly _tag: "Reading" }
  | { readonly _tag: "Offline" }
  | { readonly _tag: "Failed"; readonly message: string }
  | { readonly _tag: "Got"; readonly data: Uint8Array };

const reads = (file: FileOf, length: number) =>
  Stream.callback<Read, never, Daemon>((queue) =>
    Effect.gen(function* () {
      const daemon = yield* Daemon;
      yield* Queue.offer(queue, { _tag: "Reading" });
      if (length === 0) return yield* Queue.offer(queue, { _tag: "Got", data: new Uint8Array() });
      const { data } = yield* daemon
        .call(FilesUiApi.actions.read, { path: file.path, length })
        .pipe(
          Effect.tapError((failed) =>
            Queue.offer(
              queue,
              failed._tag === "Offline"
                ? { _tag: "Offline" }
                : { _tag: "Failed", message: failed.message },
            ),
          ),
          Effect.retry({
            while: ({ _tag }) => _tag === "Offline",
            schedule: Schedule.spaced("1 second"),
          }),
        );
      yield* Queue.offer(queue, { _tag: "Got", data });
    }).pipe(Effect.ignore),
  );

const reading = (file: FileOf) => {
  const truncated = file.size > textLimit;
  return reads(file, Math.min(file.size, textLimit)).pipe(
    Stream.map((read) =>
      read._tag === "Got"
        ? Message.Loaded({ text: decoded(read.data, truncated), truncated })
        : read._tag === "Failed"
          ? Message.Failed({ message: read.message })
          : read._tag === "Offline"
            ? Message.Offline()
            : Message.Reading(),
    ),
  );
};

const keyOf = (line: Line | undefined) => (line === undefined ? "" : `${line.from}-${line.to}`);

const note = <Msg>(h: Html.H<Msg>, role: "status" | "alert", text: string) =>
  h.p.class(styles.notice).attr("role", role).children(text);

type ViewOf<Shown, R> = <Msg>(h: Html.H<Msg>, shown: Shown) => View.Content<Msg, R>;

const text = <R = never>(view: ViewOf<TextShown, R>, options?: { readonly foot?: boolean }) =>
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
    },
    subscriptions: ({ props: { file, line } }) =>
      file.kind === "file"
        ? [
            Subscription.make("text", [file.path, file.version], () => reading(file)),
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
            options?.foot !== false &&
            h.p
              .class(styles.foot)
              .attr("role", "status")
              .children(`Showing the first ${mebibytes(textLimit)} of ${mebibytes(file.size)}.`),
        );
    },
  });

const BytesMessage = UiSchema.TaggedEnum({
  Reading: {},
  Loaded: { file: FileOnDisk, data: Schema.Uint8Array },
  Offline: {},
  Failed: { message: Schema.String },
});

const bytes = <R = never>(view: ViewOf<BytesShown, R>, options?: { readonly noun?: string }) =>
  Html.component({
    name: "FileBytes",
    props: FileViewProps,
    model: Schema.Struct({
      last: Schema.NullOr(Schema.Struct({ file: FileOnDisk, data: Schema.Uint8Array })),
      problem: Schema.NullOr(Schema.Struct({ offline: Schema.Boolean, message: Schema.String })),
    }),
    message: BytesMessage,
  }).make({
    init: () => ({ last: null, problem: null }),
    update: {
      Reading: ($) => $.evolve({ problem: () => null }),
      Loaded: ($, { file, data }) =>
        $.evolve({ last: () => ({ file, data }), problem: () => null }),
      Offline: ($) => $.evolve({ problem: () => ({ offline: true, message: "" }) }),
      Failed: ($, { message }) => $.evolve({ problem: () => ({ offline: false, message }) }),
    },
    subscriptions: ({ props: { file } }) =>
      file.kind === "file" && file.size <= readLimit
        ? [
            Subscription.make("bytes", [file.path, file.version], () =>
              reads(file, file.size).pipe(
                Stream.map((read) =>
                  read._tag === "Got"
                    ? BytesMessage.Loaded({ file, data: read.data })
                    : read._tag === "Failed"
                      ? BytesMessage.Failed({ message: read.message })
                      : read._tag === "Offline"
                        ? BytesMessage.Offline()
                        : BytesMessage.Reading(),
                ),
              ),
            ),
          ]
        : [],
    view: (h, { last, problem }) => {
      const { file } = h.props;
      if (file.kind !== "file") return h.div;
      const noun = options?.noun ?? "file";
      if (file.size > readLimit)
        return note(
          h,
          "status",
          `This ${noun} is ${sizeText(file.size)}, more than ${sizeText(readLimit)}, so it is not shown.`,
        );
      return h.div
        .class(styles.viewer)
        .attr("aria-busy", last === null && problem === null ? "true" : "false")
        .children(
          problem !== null &&
            (problem.offline
              ? note(h, "status", "Available when connected to pico")
              : note(h, "alert", `The ${noun} could not be read: ${problem.message}`)),
          last !== null && view(h, { file: last.file, data: last.data }),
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

export const FileViewer = { text, directory, bytes };
