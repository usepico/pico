// Shows pico/composer-ui's Composer in a happy-dom element, over a Daemon double that records its
// pico/loop/send calls.
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import * as Html from "effect/ui/html/Html";
import { Composer } from "@usepico/composer-ui/api";
import { composerUi, sendDouble } from "@usepico/composer-ui/testing";
import { SessionId } from "@usepico/transcript/api";
import { Daemon, Layout, UiPlugin } from "@usepico/ui/client";
import type { Window } from "happy-dom";

const Root = Html.component({
  name: "Root",
  props: Schema.Struct({ session: SessionId }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    Composer.render(h, {
      key: "composer",
      props: { session: h.props.session },
      fallback: () => h.p("Loading the Feature"),
    }),
});

export const daemonDouble = Effect.sync(() => {
  const { call, ...sends } = sendDouble();
  return {
    ...sends,
    daemon: Daemon.of({ call, subscribe: () => Stream.die("composer-ui follows no action") }),
  };
});

// The test environment's happy-dom window, which the root tsconfig's types leave out.
const dom = globalThis as unknown as Window;

export const show = (double: Effect.Success<typeof daemonDouble>, session: SessionId) =>
  Effect.gen(function* () {
    const services = Layer.mergeAll(
      Layer.succeed(Daemon, double.daemon),
      Layout.toLayer(() => Effect.void),
      Layer.succeed(UiPlugin.Loaded, { changes: Stream.never }),
    );
    const context = yield* Layer.build(
      composerUi.features.pipe(Layer.provide(services)) as Layer.Layer<Composer>,
    );
    const element = dom.document.createElement("div");
    dom.document.body.append(element);
    yield* Effect.addFinalizer(() => Effect.sync(() => element.remove()));
    yield* BrowserHost.mountEffect(Root, { session }, element as never, { head: false }).pipe(
      Effect.provideContext(context),
    );
    return { element };
  });
