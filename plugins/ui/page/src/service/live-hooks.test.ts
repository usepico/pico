import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as References from "effect/References";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import type * as Query from "effect/ui/Query";
import { Window } from "happy-dom";
import { Theme, type UiHook, UiPlugin } from "@usepico/ui/client";
import { type Plugin, Plugins } from "@usepico/ui-page/front-end";
import { picoHome, startServer } from "@usepico/ui-page/testing";
import { showTheme, writeTokens } from "@usepico/ui-page/theme";
import { deviceStore, listing, pluginsWith, settled } from "../../test/plugins.ts";

Reflect.set(globalThis, "document", new Window().document);

interface Warning {
  readonly message: string;
  readonly plugin: unknown;
}

const logs: Array<Warning> = [];
const capture = Logger.layer([
  Logger.make<unknown, void>(({ logLevel, message, fiber }) => {
    if (logLevel === "Warn")
      logs.push({
        message: String(Array.isArray(message) ? message[0] : message),
        plugin: fiber.getRef(References.CurrentLogAnnotations)["plugin"],
      });
  }),
]);

// A handler that appends its name to the light value of the background token.
const appending = (name: string, stage: UiHook.Handler["stage"] = "filter") =>
  Theme.on(stage, (tokens) => ({
    ...tokens,
    background: { light: `${tokens["background"]?.light ?? ""}${name}`, dark: "#000000" },
  }));

const throwing = Theme.on("filter", () => {
  throw new Error("boom");
});

// The light background that showTheme writes on a root over the window's plugins, as it changes.
const showingTheme = (plugins: Stream.Stream<ReadonlyArray<Plugin>>) =>
  Effect.gen(function* () {
    const root = document.documentElement;
    yield* showTheme(root, writeTokens(root, Theme.defaults), "home/").pipe(
      Effect.provideService(Plugins, Plugins.of({ plugins, settled: Effect.void })),
    );
    return () => /^light-dark\((.*?), /u.exec(root.style.getPropertyValue("--background"))?.[1];
  });

// A window over a source that lists these plugins, each with the text its module is made of.
const windowWith = (modules: Readonly<Record<string, UiPlugin.AnyDefined>>) =>
  Effect.gen(function* () {
    const { home, serverDir } = yield* picoHome;
    yield* startServer(home, serverDir, []);
    const source = listing((text) =>
      text in modules ? Effect.succeed({ default: modules[text] }) : Effect.fail(`no ${text}`),
    );
    const entries = (...names: ReadonlyArray<string>) =>
      names.map((name) => ({ plugin: name, text: name }));
    source.set(entries(...Object.keys(modules)));
    const window = yield* pluginsWith(serverDir, yield* deviceStore, source.layer);
    const lists: Array<ReadonlyArray<Plugin>> = [];
    yield* Effect.forkScoped(
      Stream.runForEach(window.plugins, (list) => Effect.sync(() => void lists.push(list))),
    );
    const now = yield* showingTheme(window.plugins);
    const shows = (value: string) =>
      Effect.andThen(
        settled(() => now() === value),
        Effect.sync(() => expect(now()).toBe(value)),
      );
    yield* window.connected;
    return { ...window, lists, now, shows };
  });

const defaultLight = Theme.defaults["background"]?.light ?? "";

const modules = (
  hooks: Readonly<Record<string, UiPlugin.Handlers<UiPlugin.Services | Query.Cache>>>,
): Record<string, UiPlugin.AnyDefined> =>
  Object.fromEntries(
    Object.entries(hooks).map(([name, each]) => [
      name,
      UiPlugin.define(UiPlugin.api(name, {}), { hooks: each }),
    ]),
  );

it.effect(
  "a Stream of handlers replaces its handlers with each list it gives, without a new list of plugins, and runs once",
  () =>
    Effect.gen(function* () {
      const lists = yield* Queue.unbounded<ReadonlyArray<UiHook.Handler>>();
      let runs = 0;
      const {
        shows,
        lists: published,
        until,
      } = yield* windowWith(
        modules({
          "acme/live": Stream.unwrap(
            Effect.sync(() => {
              runs += 1;
              return Stream.fromQueue(lists);
            }),
          ),
        }),
      );
      yield* until((list) => list.every((plugin) => plugin._tag === "Loaded"));
      yield* shows(defaultLight);
      const before = published.length;
      yield* Queue.offer(lists, [appending("A")]);
      yield* shows(`${defaultLight}A`);
      yield* Queue.offer(lists, [appending("B")]);
      yield* shows(`${defaultLight}B`);
      yield* Queue.offer(lists, []);
      yield* shows(defaultLight);
      expect(published.length).toBe(before);
      expect(runs).toBe(1);
    }).pipe(Effect.provide(capture), Effect.scoped),
  30_000,
);

it.effect(
  "handlers a Stream gives at once are in the first list of plugins that holds it, and a Stream that gives nothing yet adds none and holds nothing back",
  () =>
    Effect.gen(function* () {
      const { first } = yield* windowWith(
        modules({ "acme/now": Stream.make([appending("N")]), "acme/later": Stream.never }),
      );
      const list = yield* first;
      const handlersOf = (name: string) => {
        const found = list.find((plugin) => plugin.plugin === name);
        return found?._tag === "Loaded" && Stream.isStream(found.hooks)
          ? Effect.map(Stream.runHead(found.hooks), Option.getOrThrow)
          : Effect.die("not a stream");
      };
      expect((yield* handlersOf("acme/now")).length).toBe(1);
      expect(yield* handlersOf("acme/later")).toStrictEqual([]);
    }).pipe(Effect.provide(capture), Effect.scoped),
  30_000,
);

it.effect(
  "handlers run by stage, then by plugin name, the same for a Stream and for a list",
  () =>
    Effect.gen(function* () {
      const { shows, until } = yield* windowWith(
        modules({
          "acme/b": Stream.make([appending("b"), appending("x", "init")]),
          "acme/a": [appending("a")],
          "acme/c": Stream.make([appending("c")]),
        }),
      );
      yield* until((list) => list.length === 3);
      yield* shows(`${defaultLight}xabc`);
    }).pipe(Effect.provide(capture), Effect.scoped),
  30_000,
);

it.effect(
  "a handler of a Stream's list that throws is skipped with the hook's warning, and the next list works",
  () =>
    Effect.gen(function* () {
      logs.length = 0;
      const lists = yield* Queue.unbounded<ReadonlyArray<UiHook.Handler>>();
      const { shows } = yield* windowWith(
        modules({ "acme/live": Stream.fromQueue(lists), "acme/other": [appending("o")] }),
      );
      yield* Queue.offer(lists, [throwing, appending("A")]);
      yield* shows(`${defaultLight}Ao`);
      expect(logs.map(({ message }) => message)).toStrictEqual([
        "the pico/ui/theme handler of acme/live failed; the hook goes on without it: it threw Error: boom",
      ]);
      yield* Queue.offer(lists, [appending("B")]);
      yield* shows(`${defaultLight}Bo`);
    }).pipe(Effect.provide(capture), Effect.scoped),
  30_000,
);

it.effect(
  "a Stream that ends keeps its last list, and one that dies does too and logs one warning naming its plugin",
  () =>
    Effect.gen(function* () {
      logs.length = 0;
      const { shows, until } = yield* windowWith(
        modules({
          "acme/ends": Stream.make([appending("e")]),
          "acme/dies": Stream.concat(Stream.make([appending("d")]), Stream.die("gone")),
          "acme/list": [appending("l")],
        }),
      );
      yield* until((list) => list.length === 3 && list.every((plugin) => plugin._tag === "Loaded"));
      yield* shows(`${defaultLight}del`);
      yield* settled(() => logs.length > 0);
      yield* Effect.yieldNow.pipe(Effect.repeat({ times: 100 }));
      expect(logs).toHaveLength(1);
      expect(logs[0]?.message).toBe("the hooks of acme/dies failed");
      expect(logs[0]?.plugin).toBe("acme/dies");
    }).pipe(Effect.provide(capture), Effect.scoped),
  30_000,
);

it.effect(
  "when its plugin leaves the list, a Stream's handlers are gone and the Stream has ended, with nothing logged",
  () =>
    Effect.gen(function* () {
      logs.length = 0;
      const { home, serverDir } = yield* picoHome;
      const first = yield* startServer(home, serverDir, []);
      const ended: Array<string> = [];
      const live = UiPlugin.define(UiPlugin.api("acme/live", {}), {
        hooks: Stream.concat(Stream.make([appending("L")]), Stream.never).pipe(
          Stream.ensuring(Effect.sync(() => void ended.push("acme/live"))),
        ),
      });
      const source = listing(() => Effect.succeed({ default: live }));
      source.set([{ plugin: "acme/live", text: "live" }]);
      const window = yield* pluginsWith(serverDir, yield* deviceStore, source.layer);
      const now = yield* showingTheme(window.plugins);
      yield* window.until((list) => list.some((plugin) => plugin._tag === "Loaded"));
      yield* settled(() => now() === `${defaultLight}L`);
      expect(now()).toBe(`${defaultLight}L`);
      expect(ended).toStrictEqual([]);
      yield* first.stop;
      source.set([]);
      yield* startServer(home, serverDir, []);
      yield* window.reconnect(Effect.void);
      yield* window.until((list) => list.length === 0);
      yield* settled(() => ended.length === 1 && now() === defaultLight);
      expect(ended).toStrictEqual(["acme/live"]);
      expect(now()).toBe(defaultLight);
      expect(logs).toStrictEqual([]);
    }).pipe(Effect.provide(capture), Effect.scoped),
  30_000,
);

const finished = (fiber: Fiber.Fiber<void>) => Effect.sync(() => fiber.pollUnsafe() !== undefined);

// Lets the other fibers run, so that what can finish without the clock has.
const quiet = Effect.yieldNow.pipe(Effect.repeat({ times: 300 }));

it.effect(
  "the handlers are settled once every plugin that gives them as a Stream has given its first list, and not before",
  () =>
    Effect.gen(function* () {
      const lists = yield* Queue.unbounded<ReadonlyArray<UiHook.Handler>>();
      const { handlersSettled } = yield* windowWith(
        modules({ "acme/live": Stream.fromQueue(lists), "acme/list": [appending("l")] }),
      );
      const waiting = yield* Effect.forkScoped(handlersSettled);
      yield* quiet;
      expect(yield* finished(waiting)).toBe(false);
      yield* Queue.offer(lists, [appending("A")]);
      yield* Fiber.join(waiting);
    }).pipe(Effect.provide(capture), Effect.scoped),
  30_000,
);

it.effect(
  "a Stream that gives no list does not hold the handlers back for good: they are settled once the window has been connected for 10 seconds",
  () =>
    Effect.gen(function* () {
      const { handlersSettled } = yield* windowWith(modules({ "acme/silent": Stream.never }));
      const waiting = yield* Effect.forkScoped(handlersSettled);
      yield* quiet;
      yield* TestClock.adjust("9 seconds");
      expect(yield* finished(waiting)).toBe(false);
      yield* TestClock.adjust("2 seconds");
      yield* Fiber.join(waiting);
    }).pipe(Effect.provide(capture), Effect.scoped),
  30_000,
);

it.effect(
  "the handlers are settled for the latest list of plugins: a plugin of a new list that is still loading holds them back although the plugin it replaces has ended",
  () =>
    Effect.gen(function* () {
      const { home, serverDir } = yield* picoHome;
      const first = yield* startServer(home, serverDir, []);
      const gate = yield* Deferred.make<void>();
      const lists = yield* Queue.unbounded<ReadonlyArray<UiHook.Handler>>();
      const next = yield* Queue.unbounded<ReadonlyArray<UiHook.Handler>>();
      const old = UiPlugin.define(UiPlugin.api("acme/live", {}), {
        hooks: Stream.fromQueue(lists),
      });
      const replaced = UiPlugin.define(UiPlugin.api("acme/live", {}), {
        hooks: Stream.fromQueue(next),
      });
      const source = listing((text) =>
        text === "v1"
          ? Effect.succeed({ default: old })
          : Effect.as(Deferred.await(gate), { default: replaced }),
      );
      source.set([{ plugin: "acme/live", text: "v1" }]);
      const window = yield* pluginsWith(serverDir, yield* deviceStore, source.layer);
      const waiting = yield* Effect.forkScoped(window.handlersSettled);
      yield* window.until((list) => list.some((plugin) => plugin._tag === "Loaded"));
      yield* quiet;
      expect(yield* finished(waiting)).toBe(false);
      source.set([{ plugin: "acme/live", text: "v2" }]);
      yield* first.stop;
      yield* startServer(home, serverDir, []);
      yield* window.reconnect(Effect.void);
      yield* window.until((list) => list.some((plugin) => plugin._tag === "Broken"));
      yield* quiet;
      expect(yield* finished(waiting)).toBe(false);
      yield* Deferred.succeed(gate, undefined);
      yield* window.until((list) => list.some((plugin) => plugin._tag === "Loaded"));
      yield* quiet;
      expect(yield* finished(waiting)).toBe(false);
      yield* Queue.offer(next, [appending("B")]);
      yield* Fiber.join(waiting);
    }).pipe(Effect.provide(capture), Effect.scoped),
  30_000,
);

it.effect(
  "the 10 seconds a Stream has to give its list run from the connection, not from the first complete list of plugins",
  () =>
    Effect.gen(function* () {
      const { home, serverDir } = yield* picoHome;
      yield* startServer(home, serverDir, []);
      const gate = yield* Deferred.make<void>();
      const silent = UiPlugin.define(UiPlugin.api("acme/silent", {}), { hooks: Stream.never });
      const source = listing(() => Effect.as(Deferred.await(gate), { default: silent }));
      source.set([{ plugin: "acme/silent", text: "silent" }]);
      const window = yield* pluginsWith(serverDir, yield* deviceStore, source.layer);
      const waiting = yield* Effect.forkScoped(window.handlersSettled);
      yield* window.connected;
      yield* quiet;
      yield* TestClock.adjust("9 seconds");
      yield* Deferred.succeed(gate, undefined);
      yield* window.until((list) => list.some((plugin) => plugin._tag === "Loaded"));
      yield* quiet;
      expect(yield* finished(waiting)).toBe(false);
      yield* TestClock.adjust("2 seconds");
      yield* Fiber.join(waiting);
    }).pipe(Effect.provide(capture), Effect.scoped),
  30_000,
);

it.effect(
  "the handlers are settled when a Stream dies before it gives a list",
  () =>
    Effect.gen(function* () {
      const { handlersSettled } = yield* windowWith(modules({ "acme/dies": Stream.die("gone") }));
      const waiting = yield* Effect.forkScoped(handlersSettled);
      yield* quiet;
      expect(yield* finished(waiting)).toBe(true);
    }).pipe(Effect.provide(capture), Effect.scoped),
  30_000,
);

it.effect(
  "a plugin whose module is slow to load keeps the remembered colors on show until it has loaded",
  () =>
    Effect.gen(function* () {
      const { home, serverDir } = yield* picoHome;
      yield* startServer(home, serverDir, []);
      const gate = yield* Deferred.make<void>();
      const started = yield* Deferred.make<void>();
      const solarized = { light: "#fdf6e3", dark: "#002b36" };
      const module = UiPlugin.define(UiPlugin.api("pico/theme-ui", {}), {
        hooks: [Theme.on("init", (tokens) => ({ ...tokens, background: solarized }))],
      });
      const source = listing(() =>
        Effect.andThen(
          Deferred.succeed(started, undefined),
          Effect.as(Deferred.await(gate), { default: module }),
        ),
      );
      source.set([{ plugin: "pico/theme-ui", text: "theme" }]);
      const window = yield* pluginsWith(serverDir, yield* deviceStore, source.layer);
      const root = document.documentElement;
      const written = writeTokens(root, { ...Theme.defaults, background: solarized });
      yield* showTheme(root, written, "home/").pipe(
        Effect.provideService(
          Plugins,
          Plugins.of({ plugins: window.plugins, settled: window.handlersSettled }),
        ),
      );
      yield* Deferred.await(started);
      yield* TestClock.adjust("600 millis");
      yield* window.until((list) =>
        list.some((plugin) => plugin._tag === "Broken" && plugin.loading === "slow"),
      );
      yield* quiet;
      expect(root.style.getPropertyValue("--background")).toBe("light-dark(#fdf6e3, #002b36)");
      yield* Deferred.succeed(gate, undefined);
      yield* window.until((list) => list.some((plugin) => plugin._tag === "Loaded"));
      yield* quiet;
      expect(root.style.getPropertyValue("--background")).toBe("light-dark(#fdf6e3, #002b36)");
    }).pipe(Effect.scoped),
  30_000,
);

it.effect(
  "never writes the defaults between the settling of the handlers and the list of a Stream that has just given it",
  () =>
    Effect.gen(function* () {
      const lists = yield* Queue.unbounded<ReadonlyArray<UiHook.Handler>>();
      const window = yield* windowWith(modules({ "pico/theme-ui": Stream.fromQueue(lists) }));
      const solarized = { light: "#fdf6e3", dark: "#002b36" };
      const root = document.createElement("html");
      const background: Array<string> = [];
      const setProperty = root.style.setProperty.bind(root.style);
      root.style.setProperty = (name: string, value: string | null) => {
        if (name === "--background") background.push(value ?? "");
        setProperty(name, value);
      };
      const written = writeTokens(root, { ...Theme.defaults, background: solarized });
      yield* showTheme(root, written, "home/").pipe(
        Effect.provideService(
          Plugins,
          Plugins.of({ plugins: window.plugins, settled: window.handlersSettled }),
        ),
      );
      yield* quiet;
      yield* Queue.offer(lists, [
        Theme.on("init", (tokens) => ({ ...tokens, background: solarized })),
      ]);
      yield* quiet;
      expect(background.at(-1)).toBe("light-dark(#fdf6e3, #002b36)");
      expect(background.filter((value) => value.includes(defaultLight))).toStrictEqual([]);
    }).pipe(Effect.provide(capture), Effect.scoped),
  30_000,
);
