// Shows pico/markdown-ui's Markdown in a happy-dom element the way the window does: every given UI
// plugin's Features in the root's context and their blocks hook handlers in UiPlugin.Loaded.
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import * as Html from "effect/ui/html/Html";
import { Markdown } from "@usepico/markdown-ui/api";
import markdownUi from "@usepico/markdown-ui/ui";
import { Layout, type UiPlugin } from "@usepico/ui/client";
import { memoryCopies, memoryDrafts, memoryTabs, noEntries, withLines } from "@usepico/ui/testing";
import type { Element as DomElement, Window } from "happy-dom";
import { noDaemon } from "./daemon.ts";
import { loadedOf } from "./loaded.ts";

export { parse } from "@usepico/markdown-ui/parse";
export { markdownUi };

const Root = Html.component({
  name: "Root",
  props: Markdown.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    Markdown.render(h, {
      key: "markdown",
      props: h.props,
      fallback: () => h.p("Loading the Feature"),
    }),
});

// The test environment's happy-dom window, which the root tsconfig's types leave out.
const dom = globalThis as unknown as Window;

type Shown = string | typeof Markdown.props.Type;

const propsOf = (shown: Shown) => (typeof shown === "string" ? { text: shown } : shown);

// Shows the text with markdown-ui and the other UI plugins loaded, but for the Features in without,
// and answers the element and a function that shows another text in its place.
export const showChanging = (
  text: Shown,
  others: ReadonlyArray<UiPlugin.Defined> = [],
  without: ReadonlyArray<{ readonly key: string }> = [],
  opened: Array<Parameters<typeof Layout.make>[0]> = [],
) =>
  Effect.gen(function* () {
    const all = [markdownUi, ...others];
    // markdown-ui reads no session or draft, and opens only what a claimed link names.
    const services = Layer.mergeAll(
      loadedOf(all),
      noDaemon,
      noEntries,
      memoryDrafts(),
      memoryCopies(),
      memoryTabs(),
      Layout.toLayer((args) => Effect.sync(() => void opened.push(args))),
    ).pipe(withLines);
    const contexts = yield* Effect.forEach(all, (plugin) =>
      Layer.build(plugin.features.pipe(Layer.provide(services))),
    );
    const context = contexts.reduceRight<Context.Context<Markdown>>(
      (merged, each) => Context.merge(merged, each),
      Context.empty() as Context.Context<Markdown>,
    );
    const given = Context.makeUnsafe<Markdown>(
      new Map([...context.mapUnsafe].filter(([key]) => without.every((each) => each.key !== key))),
    );
    const element = dom.document.createElement("div");
    dom.document.body.append(element);
    yield* Effect.addFinalizer(() => Effect.sync(() => element.remove()));
    const root = yield* BrowserHost.mountEffect(Root, propsOf(text), element as never, {
      head: false,
    }).pipe(Effect.provideContext(given));
    return { element, change: (text: Shown) => root.setProps(propsOf(text)) };
  });

// Shows the text as showChanging does, and answers the element.
export const show = (...args: Parameters<typeof showChanging>) =>
  Effect.map(showChanging(...args), ({ element }) => element);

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
