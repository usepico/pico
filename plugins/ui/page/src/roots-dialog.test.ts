// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as Feature from "effect/ui/Feature";
import * as Subscription from "effect/ui/Subscription";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { NewTabRequests, UiPlugin } from "@usepico/ui/client";
import { makeNewTabListeners, NewTabListeners, type Plugin } from "@usepico/ui-page/front-end";
import { makeTabRoots } from "@usepico/ui-page/roots";

type Loaded = Extract<Plugin, { readonly _tag: "Loaded" }>;

const pluginFrom = (
  plugin: string,
  layers: { readonly features?: Layer.Layer<never>; readonly replaces?: Layer.Layer<never> },
  code = "b",
) =>
  Effect.map(
    Effect.all([
      Layer.build(layers.features ?? Layer.empty),
      Layer.build(layers.replaces ?? Layer.empty),
    ]),
    ([context, replaces]): Loaded => ({
      _tag: "Loaded",
      plugin,
      id: code.repeat(64),
      context: context as Context.Context<never>,
      replaces: replaces as Context.Context<never>,
      tabs: [],
      openers: Stream.empty,
      sidebars: [],
      titles: [],
      marks: [],
      hooks: [],
      stylesheet: "",
      commands: [],
      presets: [],
      bar: [],
      hold: Effect.succeed(true),
    }),
  );

const saying = (word: string) =>
  Html.component({
    name: "Saying",
    props: Schema.Struct({}),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({ init: () => ({}), update: ($) => $.model, view: (h) => h.p(word) });

class Hello extends Feature.Service<Hello>()("acme/greet/hello", { props: Schema.Struct({}) }) {}
const greet = pluginFrom("acme/greet", { features: Hello.toLayer(saying("Hi")) });

// A plugin that replaces acme/greet/hello with a header above the original.
const Original = UiPlugin.original(Hello);
const fancy = pluginFrom("acme/fancy", {
  replaces: Hello.toLayer(
    Html.component({
      name: "Wrapper",
      props: Schema.Struct({}),
      model: Schema.Struct({}),
      message: Schema.Never,
    }).make({
      init: () => ({}),
      update: ($) => $.model,
      view: (h) =>
        h.div.children(
          h.p("Fancy"),
          Original.render(h, { key: "original", props: {}, fallback: () => h.p("…") }),
        ),
    }),
  ) as unknown as Layer.Layer<Hello>,
});

// A Feature that holds an open dialog with a field, and shows the Hello of acme/greet.
class Sheet extends Feature.Service<Sheet>()("acme/sheet/sheet", { props: Schema.Struct({}) }) {}
const sheetOf = (code: string) =>
  pluginFrom(
    "acme/sheet",
    {
      features: Sheet.toLayer(
        Html.component({
          name: "Sheet",
          props: Sheet.props,
          model: Schema.Struct({}),
          message: Schema.Never,
        }).make({
          init: () => ({}),
          update: ($) => $.model,
          view: (h) =>
            h.div.children(
              h.dialog.attr("open", "").children(h.input),
              Hello.render(h, { key: "hello", props: {}, fallback: () => h.p("…") }),
            ),
        }),
      ) as unknown as Layer.Layer<Sheet>,
    },
    code,
  );
const sheet = sheetOf("b");

// Runs the window's fibers for real time, as a Subscription starts on a timer the test clock does not drive.
const later = (check: () => boolean) =>
  Effect.gen(function* () {
    for (let tries = 0; tries < 200 && !check(); tries++)
      yield* TestClock.withLive(Effect.sleep("5 millis"));
    expect(check()).toBe(true);
  });

describe("a root with a dialog open", () => {
  it.effect(
    "stays while a plugin that replaces a Feature joins, and shows the replacement once the dialog has closed",
    () =>
      Effect.gen(function* () {
        const sheets = [yield* sheet, yield* greet];
        const roots = yield* makeTabRoots;
        const element = roots.elementOf("t1");
        document.body.append(element);
        yield* roots.show("t1", { feature: "acme/sheet/sheet", props: {} });
        yield* roots.showPlugins(sheets);
        const input = () => element.querySelector("input");
        yield* later(() => input() !== null);
        const typed = input();
        if (typed !== null) typed.value = "half";

        yield* roots.showPlugins([...sheets, yield* fancy]);
        yield* TestClock.withLive(Effect.sleep("50 millis"));
        expect([input() === typed, typed?.value, element.textContent]).toStrictEqual([
          true,
          "half",
          "Hi",
        ]);

        element.querySelector("dialog")?.removeAttribute("open");
        yield* later(() => element.textContent === "FancyHi");
        expect(input()).not.toBe(typed);
      }).pipe(Effect.scoped),
  );

  it.effect("is taken out at once when a plugin it holds changes its code", () =>
    Effect.gen(function* () {
      const roots = yield* makeTabRoots;
      const element = roots.elementOf("t1");
      document.body.append(element);
      yield* roots.show("t1", { feature: "acme/sheet/sheet", props: {} });
      yield* roots.showPlugins([yield* sheet]);
      yield* later(() => element.querySelector("dialog[open]") !== null);
      const typed = element.querySelector("input");
      yield* roots.showPlugins([yield* sheetOf("c")]);
      yield* later(() => element.querySelector("input") !== typed);
    }).pipe(Effect.scoped),
  );

  it.effect("is taken out at once when a plugin it holds leaves", () =>
    Effect.gen(function* () {
      const roots = yield* makeTabRoots;
      const element = roots.elementOf("t1");
      document.body.append(element);
      yield* roots.show("t1", { feature: "acme/sheet/sheet", props: {} });
      yield* roots.showPlugins([yield* sheet]);
      yield* later(() => element.querySelector("dialog[open]") !== null);
      yield* roots.showPlugins([]);
      yield* later(() => element.textContent === "no plugin provides acme/sheet/sheet");
    }).pipe(Effect.scoped),
  );

  it.effect("is taken out once its dialog is removed from the document", () =>
    Effect.gen(function* () {
      const sheets = [yield* sheet, yield* greet];
      const roots = yield* makeTabRoots;
      const element = roots.elementOf("t1");
      document.body.append(element);
      yield* roots.show("t1", { feature: "acme/sheet/sheet", props: {} });
      yield* roots.showPlugins(sheets);
      yield* later(() => element.querySelector("dialog[open]") !== null);
      yield* roots.showPlugins([...sheets, yield* fancy]);
      yield* TestClock.withLive(Effect.sleep("50 millis"));
      expect(element.textContent).toBe("Hi");
      element.querySelector("dialog")?.remove();
      yield* later(() => element.textContent === "FancyHi");
    }).pipe(Effect.scoped),
  );

  it.effect("stays while a second plugin that replaces the same Feature joins", () =>
    Effect.gen(function* () {
      const other = yield* pluginFrom("acme/plain", {
        replaces: Hello.toLayer(saying("Plain")) as unknown as Layer.Layer<Hello>,
      });
      const sheets = [yield* sheet, yield* greet, yield* fancy];
      const roots = yield* makeTabRoots;
      const element = roots.elementOf("t1");
      document.body.append(element);
      yield* roots.show("t1", { feature: "acme/sheet/sheet", props: {} });
      yield* roots.showPlugins(sheets);
      const input = () => element.querySelector("input");
      yield* later(() => input() !== null && element.textContent === "FancyHi");
      const typed = input();
      if (typed !== null) typed.value = "unfinished";

      yield* roots.showPlugins([...sheets, other]);
      yield* TestClock.withLive(Effect.sleep("50 millis"));
      expect([input() === typed, typed?.value]).toStrictEqual([true, "unfinished"]);

      element.querySelector("dialog")?.removeAttribute("open");
      yield* later(() => input() !== typed && element.textContent === "Hi");
    }).pipe(Effect.scoped),
  );

  class Note extends Feature.Service<Note>()("acme/note/note", {
    props: Schema.Struct({ text: Schema.String }),
  }) {}
  const note = pluginFrom("acme/note", {
    features: Note.toLayer(
      Html.component({
        name: "Note",
        props: Note.props,
        model: Schema.Struct({}),
        message: Schema.Never,
      }).make({
        init: () => ({}),
        update: ($) => $.model,
        view: (h) =>
          h.div.children(h.dialog.attr("open", "").children(h.input), h.p.children(h.props.text)),
      }),
    ) as unknown as Layer.Layer<Note>,
  });

  it.effect("takes the new props of a followed tab while it waits for its dialog to close", () =>
    Effect.gen(function* () {
      const notes = [yield* note];
      const roots = yield* makeTabRoots;
      const element = roots.elementOf("t1");
      document.body.append(element);
      yield* roots.show("t1", { feature: "acme/note/note", props: { text: "a" } });
      yield* roots.showPlugins(notes);
      const input = () => element.querySelector("input");
      yield* later(() => input() !== null);
      const typed = input();

      yield* roots.showPlugins([...notes, yield* greet]);
      yield* roots.follow("t1", { feature: "acme/note/note", props: { text: "b" } });
      yield* later(() => element.querySelector("p")?.textContent === "b");
      expect(input()).toBe(typed);

      element.querySelector("dialog")?.removeAttribute("open");
      yield* later(() => input() !== typed);
      expect(element.querySelector("p")?.textContent).toBe("b");
    }).pipe(Effect.scoped),
  );

  it.effect("stays when the same tab is shown again after a list that adds a plugin", () =>
    Effect.gen(function* () {
      const sheets = [yield* sheet, yield* greet];
      const roots = yield* makeTabRoots;
      const element = roots.elementOf("t1");
      document.body.append(element);
      yield* roots.show("t1", { feature: "acme/sheet/sheet", props: {} });
      yield* roots.showPlugins([sheets[0] as Loaded]);
      yield* later(() => element.querySelector("dialog[open]") !== null);
      const typed = element.querySelector("input");
      yield* roots.showPlugins(sheets);
      yield* roots.show("t1", { feature: "acme/sheet/sheet", props: {} });
      yield* TestClock.withLive(Effect.sleep("50 millis"));
      expect(element.querySelector("input")).toBe(typed);
    }).pipe(Effect.scoped),
  );

  it.effect("is replaced at once when its tab shows another Feature", () =>
    Effect.gen(function* () {
      const sheets = [yield* sheet, yield* greet];
      const roots = yield* makeTabRoots;
      const element = roots.elementOf("t1");
      document.body.append(element);
      yield* roots.show("t1", { feature: "acme/sheet/sheet", props: {} });
      yield* roots.showPlugins(sheets);
      yield* later(() => element.querySelector("dialog[open]") !== null);
      yield* roots.show("t1", { feature: "acme/greet/hello", props: {} });
      expect(element.querySelector("dialog")).toBeNull();
      yield* later(() => element.textContent === "Hi");
    }).pipe(Effect.scoped),
  );

  // A box whose dialog opens on a request, and that counts them.
  class Counter extends Feature.Service<Counter>()("acme/counter/counter", {
    props: Schema.Struct({}),
  }) {}
  const Message = UiSchema.TaggedEnum({ Requested: {} });
  // While set, a box takes a request only once it is done.
  let gate: Deferred.Deferred<void> | undefined;
  const counter = pluginFrom("acme/counter", {
    features: Counter.toLayer(
      Html.component({
        name: "Counter",
        props: Counter.props,
        model: Schema.Struct({ count: Schema.Int }),
        message: Message,
      }).make({
        init: () => ({ count: 0 }),
        update: { Requested: ($) => $.evolve({ count: (n) => n + 1 }) },
        subscriptions: () => [
          Subscription.make(
            "requests",
            Stream.unwrap(
              Effect.map(NewTabRequests, (requests) =>
                requests("acme/counter/counter").pipe(
                  Stream.mapEffect(() => (gate === undefined ? Effect.void : Deferred.await(gate))),
                  Stream.map(() => Message.Requested()),
                ),
              ),
            ),
          ),
        ],
        view: (h, { count }) =>
          h.div.children(
            h.dialog.attr("open", count > 0 ? "" : undefined),
            h.p(`requests ${count}`),
          ),
      }),
    ) as unknown as Layer.Layer<Counter>,
  });

  const withListeners = <A, E>(
    body: (listeners: ReturnType<typeof makeNewTabListeners>) => Effect.Effect<A, E>,
  ) => {
    const listeners = makeNewTabListeners();
    return body(listeners).pipe(
      Effect.provideService(NewTabListeners, { send: listeners.send, root: listeners.root }),
    );
  };

  const ask = (listeners: ReturnType<typeof makeNewTabListeners>, menus: { count: number }) =>
    listeners.send("acme/counter/counter", { panel: "p" as never, tabs: [] }, () => {
      menus.count += 1;
    });

  it.effect(
    "shows a request it was given just before a list that adds a plugin, and is taken out once that dialog has closed",
    () =>
      withListeners((listeners) =>
        Effect.gen(function* () {
          const roots = yield* makeTabRoots;
          const element = roots.elementOf("t1");
          document.body.append(element);
          yield* roots.show("t1", { feature: "acme/counter/counter", props: {} });
          const box = yield* counter;
          yield* roots.showPlugins([box]);
          yield* later(() => element.textContent === "requests 0");
          const menus = { count: 0 };
          gate = yield* Deferred.make<void>();
          let sent = false;
          yield* later(() => (sent ||= ask(listeners, menus)));

          yield* roots.showPlugins([box, yield* greet]);
          yield* TestClock.withLive(Effect.sleep("50 millis"));
          expect(element.textContent).toBe("requests 0");
          yield* Deferred.succeed(gate, undefined);
          yield* later(() => element.querySelector("dialog[open]") !== null);
          yield* TestClock.withLive(Effect.sleep("50 millis"));
          expect([
            element.textContent,
            element.querySelector("dialog[open]") !== null,
          ]).toStrictEqual(["requests 1", true]);
          element.querySelector("dialog")?.removeAttribute("open");
          yield* later(() => element.textContent === "requests 0");
        }).pipe(Effect.scoped),
      ),
  );

  it.effect("gives a request that comes while it is swapped to the new root's listener, once", () =>
    withListeners((listeners) =>
      Effect.gen(function* () {
        const entered = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const slow: Loaded = {
          ...(yield* greet),
          hold: Effect.andThen(
            Deferred.succeed(entered, undefined),
            Effect.as(Deferred.await(release), true),
          ),
        };
        const roots = yield* makeTabRoots;
        const element = roots.elementOf("t1");
        document.body.append(element);
        yield* roots.show("t1", { feature: "acme/counter/counter", props: {} });
        const box = yield* counter;
        yield* roots.showPlugins([box]);
        yield* later(() => element.textContent === "requests 0");
        const menus = { count: 0 };
        let sent = false;
        yield* later(() => (sent ||= ask(listeners, menus)));
        yield* later(() => element.textContent === "requests 1");
        element.querySelector("dialog")?.removeAttribute("open");

        const swap = yield* Effect.forkChild(roots.showPlugins([box, slow]));
        yield* Deferred.await(entered);
        const answered = ask(listeners, menus);
        yield* Deferred.succeed(release, undefined);
        yield* Fiber.await(swap);
        yield* later(() => element.textContent === "requests 1");
        expect([answered, menus.count]).toStrictEqual([true, 0]);
      }).pipe(Effect.scoped),
    ),
  );
});
