import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { OpenLink, WatchShown } from "@usepico/ui/client";
import { FilePicture } from "../../api.ts";
import { readLimit } from "../../schemas.ts";
import { basename } from "../names.ts";
import { mebibytes } from "../size.ts";
import { isLive } from "./object-url.ts";
import { Drawn, isPicture, Pictured, Pixels, pictureQueries } from "./picture-queries.ts";
import { NearView } from "../shown.ts";
import styles from "./picture.module.css";

const Message = UiSchema.TaggedEnum({
  Shown: { shown: Schema.Boolean },
  Near: { near: Schema.Boolean },
  Saw: { seen: Pictured.success },
});

// The destination of a link that FilesUi.claimPaths reads back as this path.
const hrefOf = (path: string) => path.replace(/[%#:]/gu, encodeURIComponent);

export const InlinePicture = Html.component({
  name: "FileInlinePicture",
  props: FilePicture.props,
  model: Schema.Struct({
    shown: Schema.Boolean,
    near: Schema.Boolean,
    last: Schema.NullOr(Pictured.success),
  }),
  message: Message,
  queries: {
    pictured: {
      query: Pictured,
      args: ({ props, model }) => (model.shown ? { path: props.path } : undefined),
      onChange: (result) =>
        Option.match(AsyncResult.value(result), {
          onNone: () => undefined,
          onSome: (seen) => Message.Saw({ seen }),
        }),
    },
    pixels: {
      query: Pixels,
      debounce: "200 millis",
      args: ({ props, model, queries }) => {
        const seen =
          Option.getOrUndefined(AsyncResult.value(queries.pictured)) ?? model.last ?? undefined;
        return model.shown &&
          model.near &&
          seen?.path === props.path &&
          seen.state._tag === "Found" &&
          seen.state.file.kind === "file" &&
          isPicture(seen.state.file) &&
          seen.state.file.size <= readLimit
          ? { path: props.path }
          : undefined;
      },
    },
  },
})
  .make({
    init: () => ({ shown: true, near: false, last: null }),
    update: {
      Shown: ($, { shown }) => $.evolve({ shown: () => shown }),
      Near: ($, { near }) => $.evolve({ near: () => near }),
      Saw: ($, { seen }) => $.evolve({ last: () => seen }),
    },
    view: (h, model) => {
      const { path, alt, inLink } = h.props;
      const label = alt === "" ? basename(path) : alt;
      const own = <A extends { readonly path: string }>(value: A | undefined) =>
        value?.path === path ? value : undefined;
      const seen = own(
        Option.getOrUndefined(AsyncResult.value(h.queries.pictured)) ?? model.last ?? undefined,
      );
      const latest: Drawn | undefined = own(
        Option.getOrUndefined(AsyncResult.value(h.queries.pixels)),
      );
      const drawn = latest?._tag === "Drawn" && !isLive(latest.url) ? undefined : latest;
      const state = seen?.state;
      const file = state?._tag === "Found" ? state.file : undefined;
      const dimensions =
        drawn?._tag === "Drawn"
          ? drawn.dimensions
          : file?.kind === "file"
            ? file.dimensions
            : undefined;

      const words = (reason: string) =>
        h.span.children(
          inLink
            ? label
            : OpenLink(h, {
                key: "open",
                props: { href: hrefOf(path), base: null, plain: "reuse" },
                view: (opener) =>
                  opener.frame(opener.link(h.a.class(styles.opens))).children(label),
              }),
          reason !== "" && h.span.class(styles.reason).children(` (${reason})`),
        );
      const box = (url?: string) =>
        h.span
          .class(styles.box, url === undefined && styles.waiting)
          .style(
            dimensions === undefined
              ? {}
              : {
                  width: `${dimensions.width}px`,
                  aspectRatio: `${dimensions.width} / ${dimensions.height}`,
                },
          )
          .attr("aria-busy", url === undefined ? "true" : "false")
          .children(
            url !== undefined && h.img.class(styles.image).attr("alt", alt).attr("src", url),
          );

      const picture = () => {
        if (state === undefined) return h.span.children(label);
        if (state._tag === "Offline") return words("available when connected to pico");
        if (state._tag === "Missing") return words("file not found");
        if (state._tag === "Unreadable") return words(`cannot be read: ${state.reason}`);
        if (file === undefined || file.kind !== "file" || !isPicture(file))
          return words("not an image");
        if (file.size > readLimit)
          return words(`${mebibytes(file.size)}, more than ${mebibytes(readLimit)}`);
        if (drawn?._tag === "Broken") return words("contains errors");
        if (drawn?._tag === "Failed") return words(`cannot be read: ${drawn.message}`);
        if (drawn?._tag === "Offline") return words("available when connected to pico");
        if (drawn?._tag === "Drawn") return box(drawn.url);
        return dimensions === undefined ? h.span.children(label) : box();
      };
      return h.span
        .onMount(WatchShown().pipe(Mount.map((shown) => Message.Shown({ shown }))))
        .children(
          h.span
            .attr("data-testid", "files-ui/picture")
            .onMount(NearView().pipe(Mount.map((near) => Message.Near({ near }))))
            .children(picture()),
        );
    },
  })
  .pipe(Component.provide(pictureQueries));
