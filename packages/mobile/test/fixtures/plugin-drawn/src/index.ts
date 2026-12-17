import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Action, Hooks, Plugin } from "@usepico/kernel-api";
import { UiApi } from "@usepico/ui/api";
import { type Row, ViewOp } from "@usepico/ui-api";

// A 1x1 PNG of #00c853.
const png =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgOBEMAAHnARwkDJ/GAAAAAElFTkSuQmCC";

// A square filled with currentColor, which the Svg node's color sets.
const square =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="currentColor"/></svg>';

const sha256 = (text: string) => new Bun.CryptoHasher("sha256").update(text).digest("hex");

const DrawnApi = Plugin.api("acme/drawn", {
  actions: {
    view: Action.query({
      description:
        "Streams the view Drawn: an Svg square in #ff00ff, a #00c853 Image fetched from acme/drawn/image, an Image with an https URI, and the text beside.",
      stream: true,
      output: ViewOp,
    }),
    image: Action.query({
      description: "Answers a 1x1 #00c853 PNG as a data: URI.",
      output: Schema.String,
    }),
  },
});

export default Plugin.define(DrawnApi, {
  requires: [UiApi],
  setup: () =>
    Effect.gen(function* () {
      yield* Hooks.on(
        UiApi.hooks.views,
        (views) =>
          Effect.succeed([
            ...views,
            { title: "Drawn", call: { action: DrawnApi.actions.view.name, input: {} } },
          ]),
        { stage: "extend" },
      );
      const rows: ReadonlyArray<Row> = [
        {
          key: "svg",
          order: "0",
          node: { t: "Svg", p: { xml: square, width: 80, height: 80, color: "#ff00ff" } },
        },
        {
          key: "image",
          order: "1",
          node: {
            t: "Image",
            p: {
              src: {
                sha256: sha256(png),
                fetch: { action: DrawnApi.actions.image.name, input: {} },
              },
              alt: "green square",
              width: 80,
              height: 80,
            },
          },
        },
        {
          key: "remote",
          order: "2",
          node: {
            t: "Image",
            p: {
              src: { uri: "https://example.com/square.png" },
              alt: "remote square",
              width: 80,
              height: 80,
            },
          },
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
        image: { run: () => Effect.succeed(png) },
      };
    }),
});
