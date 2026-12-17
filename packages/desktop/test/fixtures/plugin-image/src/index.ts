import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Action, Hooks, Plugin } from "@usepico/kernel-api";
import { UiApi } from "@usepico/ui/api";
import { type Node, type Row, ViewOp } from "@usepico/ui-api";

// A 1x1 PNG.
const png =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6YQAAAABJRU5ErkJggg==";

// The same PNG cut short after its signature, which no browser decodes.
const truncated = "data:image/png;base64,iVBORw0KGgo=";

const sha256 = (text: string) => new Bun.CryptoHasher("sha256").update(text).digest("hex");

const ImageApi = Plugin.api("acme/image", {
  actions: {
    view: Action.query({
      description:
        "Streams the view Image: an Image fetched from acme/image/image, the same Image under a SHA-256 that does not match it, an Image fetched from acme/image/truncated, and the text beside.",
      stream: true,
      output: ViewOp,
    }),
    image: Action.query({
      description: "Answers a 1x1 PNG as a data: URI, and counts the call.",
      output: Schema.String,
    }),
    truncated: Action.query({
      description: "Answers a PNG cut short after its signature as a data: URI.",
      output: Schema.String,
    }),
    fetches: Action.query({
      description: "Answers how many times acme/image/image was called.",
      output: Schema.Int,
    }),
  },
});

const image = (sha: string, alt: string, action: string = ImageApi.actions.image.name): Node => ({
  t: "Image",
  p: {
    src: { sha256: sha, fetch: { action, input: {} } },
    alt,
    width: 40,
    height: 40,
  },
});

export default Plugin.define(ImageApi, {
  requires: [UiApi],
  setup: () =>
    Effect.gen(function* () {
      const fetches = yield* Ref.make(0);
      yield* Hooks.on(
        UiApi.hooks.views,
        (views) =>
          Effect.succeed([
            ...views,
            { title: "Image", call: { action: ImageApi.actions.view.name, input: {} } },
          ]),
        { stage: "extend" },
      );
      const rows: ReadonlyArray<Row> = [
        { key: "image", order: "0", node: image(sha256(png), "fixture image") },
        { key: "mismatch", order: "1", node: image(sha256("other bytes"), "mismatched image") },
        {
          key: "truncated",
          order: "2",
          node: image(sha256(truncated), "truncated image", ImageApi.actions.truncated.name),
        },
        { key: "beside", order: "3", node: { t: "Text", c: ["beside"] } },
      ];
      return {
        view: {
          run: () =>
            Effect.succeed(
              Stream.concat(Stream.succeed({ _tag: "Snapshot", rows } as const), Stream.never),
            ),
        },
        image: { run: () => Ref.update(fetches, (count) => count + 1).pipe(Effect.as(png)) },
        truncated: { run: () => Effect.succeed(truncated) },
        fetches: { run: () => Ref.get(fetches) },
      };
    }),
});
