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
import { WatchShown } from "@usepico/ui/client";
import { type Entry, FileViewProps, type Line, Listing } from "./schemas.ts";
import { bytes } from "./bytes.ts";
import {
  type FileOf,
  type FolderOf,
  foot,
  note,
  reads,
  ReadStatus,
  slowAfter,
  statusAfter,
  unconfirmedLine,
  unread,
  type ViewOf,
} from "./viewer-kit.ts";
import { basename } from "./ui/names.ts";
import { Listed, Offline, queries } from "./ui/queries.ts";
import { mebibytes } from "./ui/size.ts";
import styles from "./ui/files.module.css";

export const textLimit = 1024 * 1024;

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
  Loaded: {
    path: Schema.String,
    text: Schema.String,
    truncated: Schema.Boolean,
    kept: Schema.Boolean,
  },
  Checked: {},
  Slow: {},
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

const reading = (file: FileOf) => {
  const truncated = file.size > textLimit;
  return reads(file, Math.min(file.size, textLimit), "text").pipe(
    Stream.map((read) => {
      switch (read._tag) {
        case "Got":
          return Message.Loaded({
            path: file.path,
            text: decoded(read.data, truncated),
            truncated,
            kept: read.kept,
          });
        case "Checked":
          return Message.Checked();
        case "Failed":
          return Message.Failed({ message: read.message });
        case "Offline":
          return Message.Offline();
        case "Reading":
          return Message.Reading();
      }
    }),
  );
};

const keyOf = (line: Line | undefined) => (line === undefined ? "" : `${line.from}-${line.to}`);

const text = <R = never>(view: ViewOf<TextShown, R>, options?: { readonly foot?: boolean }) =>
  Html.component({
    name: "FileText",
    props: FileViewProps,
    model: Schema.Struct({
      loaded: Schema.NullOr(
        Schema.Struct({ path: Schema.String, text: Schema.String, truncated: Schema.Boolean }),
      ),
      status: ReadStatus,
      aimed: Schema.String,
    }),
    message: Message,
  }).make({
    init: () => ({ loaded: null, status: unread, aimed: "" }),
    update: {
      Reading: ($) => $.evolve({ status: (status) => statusAfter(status, { _tag: "Reading" }) }),
      Loaded: ($, { path, text, truncated, kept }) => {
        if (kept && $.model.loaded?.path === path) return $.model;
        const key = `${path}:${keyOf($.props.line)}`;
        const next = $.evolve({
          loaded: () => ({ path, text, truncated }),
          status: (status) => statusAfter(status, { _tag: "Got", kept }),
        });
        return $.props.line === undefined || $.model.aimed === key
          ? next
          : next
              .evolve({ aimed: () => key })
              .run(HtmlCommand.scrollIntoView(Anchor, () => Component.noop, { block: "center" }));
      },
      Checked: ($) => $.evolve({ status: (status) => statusAfter(status, { _tag: "Checked" }) }),
      Slow: ($) => $.evolve({ status: (status) => statusAfter(status, { _tag: "Slow" }) }),
      Offline: ($) => $.evolve({ status: (status) => statusAfter(status, { _tag: "Offline" }) }),
      Failed: ($, { message }) =>
        $.evolve({ status: (status) => statusAfter(status, { _tag: "Failed", message }) }),
      Aimed: ($) =>
        $.model.loaded === null
          ? $.model
          : $.evolve({ aimed: () => `${$.props.file.path}:${keyOf($.props.line)}` }).run(
              HtmlCommand.scrollIntoView(Anchor, () => Component.noop, { block: "center" }),
            ),
    },
    subscriptions: ({ props: { file, line } }) =>
      file.kind === "file"
        ? [
            Subscription.make("text", [file.path, file.version], () => reading(file)),
            Subscription.make("slow", [file.path, file.version], () =>
              Stream.map(slowAfter, () => Message.Slow()),
            ),
            Subscription.make("line", keyOf(line), () =>
              line === undefined ? Stream.empty : Stream.make(Message.Aimed()),
            ),
          ]
        : [],
    view: (h, model) => {
      const { file, line } = h.props;
      if (file.kind !== "file") return h.div;
      const { problem } = model.status;
      const loaded = model.loaded?.path === file.path ? model.loaded : null;
      const footLine = loaded === null ? null : unconfirmedLine(model.status);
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
              .children(
                view(h, {
                  file,
                  text: loaded.text,
                  truncated: loaded.truncated,
                  line,
                  anchor: Anchor,
                }),
              ),
          footLine !== null && foot(h, footLine),
          footLine === null &&
            loaded !== null &&
            loaded.truncated &&
            options?.foot !== false &&
            foot(h, `Showing the first ${mebibytes(textLimit)} of ${mebibytes(file.size)}.`),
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
