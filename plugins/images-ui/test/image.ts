// Shows pico/images-ui's Image in a happy-dom element, over a Daemon double whose answers to
// pico/images/read a test queues, and records the object URLs the page makes and revokes.
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import * as Html from "effect/ui/html/Html";
import { ImageRef, imageEmbedType } from "@usepico/images/api";
import { Image } from "@usepico/images-ui/api";
import { EmbedView, type EmbedViewOf } from "@usepico/markdown-ui/api";
import { imagesUi } from "@usepico/images-ui/testing";
import { Daemon, type DaemonFailed, Layout, UiPlugin } from "@usepico/ui/client";
import type { Window } from "happy-dom";

const Root = Html.component({
  name: "Root",
  props: Schema.Struct({ image: Schema.NullOr(ImageRef), embed: Schema.optionalKey(Schema.Json) }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    h.p.children(
      h.props.image !== null &&
        Image.render(h, {
          key: "image",
          props: { image: h.props.image, alt: "A chart" },
          fallback: () => h.span("Loading the Feature"),
        }),
      h.props.embed !== undefined &&
        EmbedView(imageEmbedType).render(h, {
          key: "embed",
          props: { data: h.props.embed, alt: "A chart", inLink: false },
          fallback: () => h.span("Loading the Feature"),
        }),
    ),
});

// The test environment's happy-dom window, which the root tsconfig's types leave out.
const dom = globalThis as unknown as Window;

// The blob of each object URL the page made and did not revoke yet.
const objectUrls = Effect.acquireRelease(
  Effect.sync(() => {
    const live = new Map<string, Blob>();
    let made = 0;
    const own = globalThis.URL;
    globalThis.URL = class extends own {
      static override createObjectURL(blob: Blob) {
        const url = `blob:test/${++made}` as const;
        live.set(url, blob);
        return url;
      }
      static override revokeObjectURL(url: string) {
        live.delete(url);
      }
    };
    return { live, own };
  }),
  ({ own }) =>
    Effect.sync(() => {
      globalThis.URL = own;
    }),
).pipe(Effect.map(({ live }) => live));

type Read = { readonly mime: "image/png" | "image/jpeg"; readonly data: Uint8Array<ArrayBuffer> };

export const show = (
  image: ImageRef | null,
  embed?: Schema.Json,
  replacement?: Layer.Layer<Image>,
) =>
  Effect.gen(function* () {
    const live = yield* objectUrls;
    const asked: Array<unknown> = [];
    const answers = yield* Queue.unbounded<Read | DaemonFailed>();
    const daemon = Daemon.of({
      call: ((action: { readonly name: string }, input: unknown) =>
        Effect.gen(function* () {
          asked.push([action.name, input]);
          const answer = yield* Queue.take(answers);
          return "data" in answer ? answer : yield* Effect.fail(answer);
        })) as never,
      subscribe: () => Stream.die("images-ui follows no action"),
    });
    const features = imagesUi.features.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.succeed(Daemon, daemon),
          Layout.toLayer(() => Effect.void),
          Layer.succeed(UiPlugin.Loaded, { changes: Stream.never, openers: Stream.never }),
        ),
      ),
    ) as Layer.Layer<Image | EmbedViewOf<typeof imageEmbedType>>;
    const context = yield* Layer.build(
      replacement === undefined ? features : Layer.mergeAll(features, replacement),
    );
    const element = dom.document.createElement("div");
    dom.document.body.append(element);
    yield* Effect.addFinalizer(() => Effect.sync(() => element.remove()));
    const root = yield* BrowserHost.mountEffect(
      Root,
      { image, ...(embed !== undefined && { embed }) },
      element as never,
      {
        head: false,
      },
    ).pipe(Effect.provideContext(context));
    return {
      element,
      live,
      asked,
      answer: (answer: Read | DaemonFailed) => Queue.offer(answers, answer),
      change: (next: ImageRef | null) => root.setProps({ image: next }),
    };
  });

// Lets the window's fibers run until check holds, or a thousand times, with the clock still.
export const settled = (check: () => boolean) =>
  Effect.andThen(Effect.yieldNow, TestClock.adjust(0)).pipe(
    Effect.repeat({ until: check, times: 1_000 }),
  );
