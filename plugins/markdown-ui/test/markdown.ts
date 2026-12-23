// Shows pico/markdown-ui's Markdown in a happy-dom element the way the window does: every given UI
// plugin's Features in the root's context and their blocks hook handlers in UiPlugin.Loaded.
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import * as Html from "effect/ui/html/Html";
import { Markdown } from "@usepico/markdown-ui/api";
import markdownUi from "@usepico/markdown-ui/ui";
import { Daemon, Layout, UiPlugin } from "@usepico/ui/client";
import type { Element as DomElement, Window } from "happy-dom";

const Root = Html.component({
  name: "Root",
  props: Schema.Struct({ text: Schema.String }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    Markdown.render(h, {
      key: "markdown",
      props: { text: h.props.text },
      fallback: () => h.p("Loading the Feature"),
    }),
});

// The test environment's happy-dom window, which the root tsconfig's types leave out.
const dom = globalThis as unknown as Window;

// Shows the text with markdown-ui and the other UI plugins loaded, and answers the element.
export const show = (text: string, others: ReadonlyArray<UiPlugin.Defined> = []) =>
  Effect.gen(function* () {
    const all = [markdownUi, ...others];
    const loaded = yield* SubscriptionRef.make<UiPlugin.Contributions>({
      handlers: all.flatMap(({ api, hooks }) =>
        hooks.map((handler) => ({ ...handler, plugin: api.name })),
      ),
    });
    // markdown-ui reaches no daemon and opens no tab.
    const services = Layer.mergeAll(
      Layer.succeed(UiPlugin.Loaded, { changes: SubscriptionRef.changes(loaded) }),
      Layer.succeed(Daemon, {
        call: () => Effect.die("markdown-ui calls no action"),
        subscribe: () => Stream.die("markdown-ui follows no action"),
      }),
      Layout.toLayer(() => Effect.void),
    );
    const contexts = yield* Effect.forEach(all, (plugin) =>
      Layer.build(plugin.features.pipe(Layer.provide(services))),
    );
    const context = contexts.reduceRight<Context.Context<Markdown>>(
      (merged, each) => Context.merge(merged, each),
      Context.empty() as Context.Context<Markdown>,
    );
    const element = dom.document.createElement("div");
    dom.document.body.append(element);
    yield* Effect.addFinalizer(() => Effect.sync(() => element.remove()));
    yield* BrowserHost.mountEffect(Root, { text }, element as never, { head: false }).pipe(
      Effect.provideContext(context),
    );
    return element;
  });

// Lets the window's fibers run, and the test clock move 5 ms, until check holds, or a thousand times.
export const settled = (check: () => boolean) =>
  Effect.andThen(Effect.yieldNow, TestClock.adjust("5 millis")).pipe(
    Effect.repeat({ until: check, times: 1_000 }),
  );

// Each element the selector matches as its tag and its text.
export const shownAs = (element: DomElement, selector: string) =>
  [...element.querySelectorAll(selector)].map(
    (each) => `${each.tagName.toLowerCase()}: ${each.textContent}`,
  );
