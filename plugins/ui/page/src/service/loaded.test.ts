import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { Theme, UiPlugin, type UiHook } from "@usepico/ui/client";
import type { Plugin } from "./contributions/plugin.ts";
import { loadedFromShell } from "./contributions/loaded.ts";
import { ShellCommandsLive } from "./contributions/shell-commands.ts";
import { ShellOpenersLive } from "./contributions/shell-openers.ts";

const loadedPlugin = (plugin: string, hooks: UiPlugin.Handlers): Plugin => ({
  _tag: "Loaded",
  plugin,
  id: plugin,
  context: Context.empty(),
  replaces: Context.empty(),
  tabs: [],
  openers: Stream.empty,
  sidebars: [],
  titles: [],
  marks: [],
  hooks,
  commands: [],
  presets: [],
  bar: [],
  stylesheet: "",
  hold: Effect.succeed(true),
});

const marking = (name: string): UiHook.Handler =>
  Theme.on("filter", (tokens) => ({ ...tokens, background: { light: name, dark: name } }));

const namesOf = (changes: Stream.Stream<UiPlugin.Contributions>) =>
  Stream.runHead(changes).pipe(
    Effect.map((first) =>
      first._tag === "Some" ? first.value.handlers.map(({ plugin }) => plugin) : [],
    ),
  );

// The window's Loaded service over a list of plugins held in a ref, in its own scope.
const windowOver = (initial: ReadonlyArray<Plugin>) =>
  Effect.gen(function* () {
    const list = yield* SubscriptionRef.make(initial);
    const scope = yield* Scope.make();
    const context = yield* Layer.build(
      Layer.effectContext(loadedFromShell(SubscriptionRef.changes(list))).pipe(
        Layer.provide(Layer.mergeAll(ShellCommandsLive, ShellOpenersLive)),
      ),
    ).pipe(Scope.provide(scope));
    return { list, scope, loaded: Context.get(context, UiPlugin.Loaded) };
  });

it.effect(
  "starts the hooks Stream of a plugin once for twenty readers of the window's changes",
  () =>
    Effect.gen(function* () {
      let starts = 0;
      const counting = Stream.unwrap(
        Effect.sync(() => {
          starts += 1;
          return Stream.make([marking("A")]);
        }),
      );
      const { loaded } = yield* windowOver([loadedPlugin("acme/counting", counting)]);
      const heard = yield* Effect.forEach(
        Array.from({ length: 20 }),
        () => namesOf(loaded.changes),
        { concurrency: "unbounded" },
      );
      expect(heard).toStrictEqual(Array.from({ length: 20 }, () => ["acme/counting"]));
      expect(starts).toBe(1);
    }).pipe(Effect.scoped),
);

it.effect(
  "gives a reader that starts after every earlier reader has gone the current handlers at once",
  () =>
    Effect.gen(function* () {
      const given = yield* SubscriptionRef.make<ReadonlyArray<UiHook.Handler>>([]);
      const { loaded } = yield* windowOver([
        loadedPlugin("acme/live", SubscriptionRef.changes(given)),
        loadedPlugin("acme/fixed", [marking("F")]),
      ]);
      expect(yield* namesOf(loaded.changes)).toStrictEqual(["acme/fixed"]);
      yield* SubscriptionRef.set(given, [marking("L")]);
      const seen = yield* Stream.runCollect(
        loaded.changes.pipe(Stream.takeUntil(({ handlers }) => handlers.length === 2)),
      );
      expect(seen.at(-1)?.handlers.map(({ plugin }) => plugin)).toStrictEqual([
        "acme/live",
        "acme/fixed",
      ]);
      expect(yield* namesOf(loaded.changes)).toStrictEqual(["acme/live", "acme/fixed"]);
    }).pipe(Effect.scoped),
);

it.live(
  "gives readers that are already running each new list a plugin's Stream gives, in order",
  () =>
    Effect.gen(function* () {
      const given = yield* SubscriptionRef.make<ReadonlyArray<UiHook.Handler>>([]);
      const { loaded } = yield* windowOver([
        loadedPlugin("acme/live", SubscriptionRef.changes(given)),
      ]);
      const lengths: Array<number> = [];
      const reading = yield* Effect.forkScoped(
        Stream.runForEach(loaded.changes, ({ handlers }) =>
          Effect.sync(() => void lengths.push(handlers.length)),
        ),
      );
      yield* Effect.sleep("20 millis");
      yield* SubscriptionRef.set(given, [marking("A")]);
      yield* Effect.sleep("20 millis");
      yield* SubscriptionRef.set(given, [marking("A"), marking("B")]);
      yield* Effect.sleep("20 millis");
      yield* Fiber.interrupt(reading);
      expect(lengths.filter((length, at) => lengths[at - 1] !== length)).toStrictEqual([0, 1, 2]);
    }).pipe(Effect.scoped),
);

it.effect("keeps what a plugin's Stream gave before it ended, and the handlers of the others", () =>
  Effect.gen(function* () {
    const { loaded } = yield* windowOver([
      loadedPlugin("acme/ends", Stream.make([marking("E")])),
      loadedPlugin("acme/fixed", [marking("F")]),
    ]);
    expect(yield* namesOf(loaded.changes)).toStrictEqual(["acme/ends", "acme/fixed"]);
  }).pipe(Effect.scoped),
);

it.live("gives a reader of a closed window no change and does not fail it", () =>
  Effect.gen(function* () {
    const { loaded, scope } = yield* windowOver([loadedPlugin("acme/fixed", [marking("F")])]);
    expect(yield* namesOf(loaded.changes)).toStrictEqual(["acme/fixed"]);
    yield* Scope.close(scope, Exit.void);
    const late = yield* Effect.forkChild(namesOf(loaded.changes));
    yield* Effect.sleep("20 millis");
    yield* Fiber.interrupt(late);
  }).pipe(Effect.scoped),
);

it.effect(
  "gives a reader that starts in the tick a new list of plugins is published the new handlers",
  () =>
    Effect.gen(function* () {
      const { loaded, list } = yield* windowOver([loadedPlugin("acme/a", [marking("A")])]);
      yield* namesOf(loaded.changes);
      yield* SubscriptionRef.set(list, [loadedPlugin("acme/b", [marking("B")])]);
      const last = yield* Stream.runCollect(
        loaded.changes.pipe(Stream.takeUntil(({ handlers }) => handlers[0]?.plugin === "acme/b")),
      );
      expect(last.at(-1)?.handlers.map(({ plugin }) => plugin)).toStrictEqual(["acme/b"]);
    }).pipe(Effect.scoped),
);
