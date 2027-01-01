// Shows pico/html's page embed in a happy-dom element, over a Daemon double whose answers to
// pico/html/read a test queues, a stand-in for the frame pico/html-ui draws, and a Layout that
// records what it is asked to open.
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import * as Html from "effect/ui/html/Html";
import { HtmlView } from "@usepico/html-ui/api";
import { EmbedView, type EmbedViewOf } from "@usepico/markdown-ui/api";
import { pageEmbedType } from "@usepico/html/api";
import htmlUi from "@usepico/html/ui";
import { Daemon, type DaemonFailed, Layout, UiPlugin } from "@usepico/ui/client";
import type { Window } from "happy-dom";

const Root = Html.component({
  name: "Root",
  props: Schema.Struct({ embed: Schema.Json, alt: Schema.String, link: Schema.Boolean }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const embed = EmbedView(pageEmbedType).render(h, {
      key: "embed",
      props: { data: h.props.embed, alt: h.props.alt, inLink: h.props.link },
      fallback: () => h.span("Loading the Feature"),
    });
    return h.p.children(
      h.props.link ? h.a.attr("href", "https://example.com/").children(embed) : embed,
    );
  },
});

const FakeFrame = Html.component({
  name: "FakeFrame",
  props: HtmlView.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => h.span.attr("data-frame", h.props.title).children(h.props.html),
});

const dom = globalThis as unknown as Window;

type Read = { readonly path: string; readonly text: string };

export const show = (embed: Schema.Json, alt = "Tides", link = false) =>
  Effect.gen(function* () {
    const asked: Array<unknown> = [];
    const opened: Array<unknown> = [];
    const answers = yield* Queue.unbounded<Read | DaemonFailed>();
    const daemon = Daemon.of({
      call: ((action: { readonly name: string }, input: unknown) =>
        Effect.gen(function* () {
          asked.push([action.name, input]);
          const answer = yield* Queue.take(answers);
          return "text" in answer ? answer : yield* Effect.fail(answer);
        })) as never,
      subscribe: () => Stream.die("pico/html follows no action"),
    });
    const features = Layer.mergeAll(htmlUi.features, HtmlView.toLayer(FakeFrame)).pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.succeed(Daemon, daemon),
          Layout.toLayer((args) => Effect.sync(() => void opened.push(args))),
          Layer.succeed(UiPlugin.Loaded, { changes: Stream.never, openers: Stream.never }),
        ),
      ),
    ) as Layer.Layer<EmbedViewOf<typeof pageEmbedType> | HtmlView>;
    const context = yield* Layer.build(features);
    const element = dom.document.createElement("div");
    dom.document.body.append(element);
    yield* Effect.addFinalizer(() => Effect.sync(() => element.remove()));
    yield* BrowserHost.mountEffect(Root, { embed, alt, link }, element as never, {
      head: false,
    }).pipe(Effect.provideContext(context));
    return {
      element,
      asked,
      opened,
      answer: (answer: Read | DaemonFailed) => Queue.offer(answers, answer),
    };
  });

export const settled = (check: () => boolean) =>
  Effect.andThen(Effect.yieldNow, TestClock.adjust(0)).pipe(
    Effect.repeat({ until: check, times: 1_000 }),
  );
