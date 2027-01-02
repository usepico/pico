// Shows the search box in a happy-dom element over the plugins given: the UI plugins whose Features and hook
// handlers are loaded, the commands and tabs of the window, and a Layout that records each open.
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import * as Html from "effect/ui/html/Html";
import * as Query from "effect/ui/Query";
import { KeyHint, KeysNotice } from "@usepico/keys-ui/api";
import { ActionName } from "@usepico/kernel-api";
import {
  newTabId,
  PaletteBox,
  PaletteSource,
  PaletteUi,
  type SourceImpl,
} from "@usepico/palette-ui/api";
import paletteUi from "@usepico/palette-ui/ui";
import {
  Daemon,
  Layout,
  NewTabRequests,
  type NewTabRequest,
  type ShownTabs,
  UiPlugin,
} from "@usepico/ui/client";
import { memoryCopies, memoryDrafts, memoryTabs, noEntries, withLines } from "@usepico/ui/testing";
import type { Element as DomElement, Window } from "happy-dom";

export const dom = globalThis as unknown as Window;

const Root = Html.component({
  name: "Root",
  props: Schema.Struct({}),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => PaletteBox.render(h, { key: "box", props: {}, fallback: () => h.p("Loading") }),
});

const FakeHint = Html.component({
  name: "FakeHint",
  props: KeyHint.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => h.kbd.children(`key of ${h.props.command}`),
});

const FakeNotice = Html.component({
  name: "FakeNotice",
  props: KeysNotice.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => h.p.attr("role", "alert").children(h.props.text ?? ""),
});

export const settle = Effect.repeat(Effect.andThen(Effect.yieldNow, TestClock.adjust("5 millis")), {
  times: 20,
});

export const command = (
  id: string,
  label: string,
  run: UiPlugin.Ready["run"] = Effect.void,
): UiPlugin.Ready => ({ plugin: id.split("/").slice(0, 2).join("/"), id, label, run });

export interface Window2 {
  readonly plugins?: ReadonlyArray<UiPlugin.Defined>;
  readonly commands?: ReadonlyArray<UiPlugin.Ready>;
  readonly tabs?: UiPlugin.Contributions["tabs"];
  readonly openers?: ReadonlyArray<UiPlugin.ReadyOpener>;
  readonly shown?: Partial<ShownTabs>;
}

export const show = ({
  plugins = [],
  commands = [command("acme/a/go", "Go")],
  tabs = [],
  openers = [],
  shown: held = {},
}: Window2 = {}) =>
  Effect.gen(function* () {
    const opened: Array<unknown> = [];
    const defined = [paletteUi, ...plugins];
    const shown = yield* SubscriptionRef.make<ShownTabs>({
      near: [],
      panel: [],
      others: [],
      sidebar: null,
      ...held,
    });
    const requests = yield* PubSub.unbounded<NewTabRequest>();
    const ready: ReadonlyArray<UiPlugin.Ready> = [
      ...defined.flatMap(({ api, commands: own }) =>
        own.map(({ id, label, run }) => ({
          plugin: api.name,
          id,
          label,
          run: Effect.asVoid(run as Effect.Effect<unknown>),
        })),
      ),
      ...commands,
    ];
    const base = Layer.mergeAll(
      Layer.succeed(UiPlugin.Loaded, {
        changes: Stream.succeed({
          handlers: defined.flatMap(({ api, hooks }) =>
            hooks.map((handler) => ({ ...handler, plugin: api.name })),
          ),
          commands: ready,
          sidebars: [],
          tabs,
        }),
        openers: Stream.make(openers),
      }),
      memoryTabs(SubscriptionRef.changes(shown)),
      Query.layer(),
      noEntries,
      memoryCopies(),
      memoryDrafts(),
      Layout.toLayer((args) => Effect.sync(() => void opened.push(args))),
      Layer.succeed(Daemon, {} as never),
      Layer.succeed(NewTabRequests, (id: string) =>
        id === newTabId ? Stream.fromPubSub(requests) : Stream.never,
      ),
    ).pipe(withLines);
    const element = dom.document.createElement("div");
    dom.document.body.append(element);
    yield* Effect.addFinalizer(() => Effect.sync(() => element.remove()));
    const context = (yield* Layer.build(
      Layer.mergeAll(
        ...(defined.map(({ features }) => features) as [Layer.Layer<never>]),
        KeyHint.toLayer(FakeHint),
        KeysNotice.toLayer(FakeNotice),
      ).pipe(Layer.provide(base)),
    )) as Context.Context<PaletteBox | KeyHint | KeysNotice>;
    yield* BrowserHost.mountEffect(Root, {}, element as never, { head: false }).pipe(
      Effect.provideContext(context),
    );
    yield* settle;
    const run = (id: string) => ready.find((each) => each.id === id)?.run ?? Effect.void;
    const request = (panel: string, more: Partial<NewTabRequest> = {}) =>
      PubSub.publish(requests, {
        panel: panel as NewTabRequest["panel"],
        tabs: [],
        ...more,
      });
    return { element, opened, run, request };
  });

// A UI plugin that provides one source, lists it first in the box, and puts nothing else in the window.
export const sourceOf = <R>(
  plugin: string,
  name: string,
  title: string,
  source: SourceImpl<R>,
  layers: Layer.Layer<R> = Layer.empty as never,
  lists: ReadonlyArray<"sources" | "new-tab"> = ["sources"],
) => {
  const type = `${plugin}/${name}`;
  const api = UiPlugin.api(plugin, { features: [PaletteSource(type)] });
  return UiPlugin.define(api, {
    features: PaletteSource(type).toLayer(source).pipe(Layer.provide(layers)),
    hooks: lists.map((list) =>
      PaletteUi.hooks[list].on("extend", (all) => [{ type: ActionName.make(type), title }, ...all]),
    ),
  });
};

export const type = (element: DomElement, text: string) => {
  const input = element.querySelector("input");
  if (input === null) throw new Error("the box has no input");
  input.value = text;
  input.dispatchEvent(
    new dom.InputEvent("input", { bubbles: true, inputType: "insertText", data: text }) as never,
  );
};

export const key = (element: DomElement, key: string, init: object = {}) => {
  const input = element.querySelector("input");
  if (input === null) throw new Error("the box has no input");
  const event = new dom.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  input.dispatchEvent(event as never);
  return event;
};

// The text of each group and its rows, as the box shows them.
export const shownIn = (element: DomElement) =>
  [...element.querySelectorAll("[role=listbox] > *")].map((group) => ({
    group: group.firstElementChild?.textContent ?? "",
    rows: [...group.querySelectorAll("[role=option]")].map((row) => ({
      text: row.querySelector("span")?.textContent ?? "",
      selected: row.hasAttribute("data-highlighted"),
    })),
    lines: [...group.querySelectorAll("p")].map((line) => line.textContent),
  }));

// Collects each warning, as its text, while the effect runs.
export const warningsInto = (lines: Array<string>) =>
  Logger.layer([
    Logger.make<unknown, void>(({ logLevel, message }) => {
      if (logLevel === "Warn")
        lines.push((Array.isArray(message) ? message : [message]).map(String).join(" "));
    }),
  ]);
