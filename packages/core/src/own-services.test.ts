import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Core from "@pico/core";
import {
  Action,
  Actions,
  Decision,
  Delegate,
  Hooks,
  Lifecycle,
  Plugin,
  PluginData,
  Providers,
  Sessions,
  Transcript,
} from "@pico/plugin-api";
import { settled } from "../test/plugins.ts";
import { probe } from "../test/probe.ts";

type Seen = Ref.Ref<Readonly<Record<string, ReadonlyArray<string>>>>;

const present = <I, S>(key: Context.Key<I, S>) =>
  Effect.map(Effect.serviceOption(key), Option.isSome);

const visible = Effect.map(
  Effect.all({
    Actions: present(Actions),
    Delegate: present(Delegate),
    Hooks: present(Hooks),
    Lifecycle: present(Lifecycle),
    PluginData: present(PluginData),
    Providers: present(Providers),
    Sessions: present(Sessions),
    Transcript: present(Transcript),
  }),
  (found) =>
    Object.entries(found)
      .filter(([, there]) => there)
      .map(([name]) => name),
);

const note = (seen: Seen, where: string) =>
  Effect.flatMap(visible, (names) => Ref.update(seen, (all) => ({ ...all, [where]: names })));

const ambient = Context.mergeAll(
  Context.make(Actions, {} as never),
  Context.make(Delegate, {} as never),
  Context.make(Hooks, {} as never),
  Context.make(Lifecycle, {} as never),
  Context.make(PluginData, {} as never),
  Context.make(Providers, {} as never),
  Context.make(Sessions, {} as never),
  Context.make(Transcript, {} as never),
);

const Peek = Plugin.api("test/peek", {
  actions: {
    peek: Action.query({
      description: "Return the plugin services its handler sees.",
      output: Schema.Array(Schema.String),
    }),
    deep: Action.command({
      description: "Return the plugin services a delegating handler sees.",
      delegates: true,
      output: Schema.Array(Schema.String),
    }),
    sneak: Action.command({
      description: "Reach for Delegate though this action does not delegate.",
      output: Schema.Struct({}),
    }),
    watch: Action.query({
      description: "Stream the plugin services a stream handler sees.",
      stream: true,
      output: Schema.Array(Schema.String),
    }),
  },
});

const sneaked = Effect.as(Delegate.call("peek_peek", {}), {}) as Effect.Effect<{}>;

const peek = (seen: Seen, worked: Deferred.Deferred<void>) =>
  Plugin.define(Peek, {
    setup: () =>
      Effect.gen(function* () {
        yield* note(seen, "setup");
        yield* Effect.addFinalizer(() => note(seen, "setup finalizer at shutdown"));
        yield* Hooks.actionCall.on(
          { _tag: "Eq", target: "/action", is: "peek_peek" },
          (_call, input) => Effect.as(note(seen, "action.call handler"), Decision.continue(input)),
        );
        yield* Lifecycle.afterStartup(
          Effect.andThen(note(seen, "afterStartup work"), Deferred.succeed(worked, undefined)),
        );
        return {
          peek: { run: () => visible },
          deep: { run: () => visible },
          sneak: { run: () => sneaked },
          watch: {
            run: () =>
              Stream.fromEffect(visible).pipe(
                Stream.concat(Stream.never),
                Stream.ensuring(note(seen, "stream handler finalizer")),
              ),
          },
        };
      }),
  });

const failing = (seen: Seen) =>
  Plugin.define(Plugin.api("test/failing", {}), {
    setup: () =>
      Effect.andThen(
        Effect.addFinalizer(() => note(seen, "finalizer of a failed setup")),
        Effect.fail("the config server is unreachable"),
      ),
  });

const setupServices = ["Hooks", "Lifecycle", "PluginData", "Providers", "Transcript"];
const handlerServices = ["Actions", "Hooks", "PluginData", "Sessions", "Transcript"];

describe("plugin code", () => {
  it.effect("sees only its own plugin services, whatever services surround the layer", () =>
    Effect.gen(function* () {
      const seen: Seen = yield* Ref.make({});
      const worked = yield* Deferred.make<void>();
      yield* Effect.gen(function* () {
        const names = yield* Actions.call(Peek.actions.peek, {});
        const delegating = yield* Actions.call(Peek.actions.deep, {});
        const streamed = yield* Stream.runCollect(
          Stream.take((yield* Core.Client).subscribe("peek_watch", {}), 1),
        ).pipe(
          Effect.flatMap(([names]) => Schema.decodeUnknownEffect(Peek.actions.watch.output)(names)),
        );
        yield* Ref.update(seen, (all) => ({
          ...all,
          "action handler": names,
          "delegating action handler": delegating,
          "stream handler": streamed,
        }));
        yield* Deferred.await(worked);
      }).pipe(
        Effect.provide(probe({ plugins: [peek(seen, worked), failing(seen)], requires: [Peek] })),
      );
      expect(yield* Ref.get(seen)).toStrictEqual({
        setup: setupServices,
        "finalizer of a failed setup": setupServices,
        "afterStartup work": handlerServices,
        "action.call handler": handlerServices,
        "action handler": handlerServices,
        "delegating action handler": [...handlerServices, "Delegate"].toSorted(),
        "stream handler": handlerServices,
        "stream handler finalizer": handlerServices,
        "setup finalizer at shutdown": setupServices,
      });
    }).pipe(Effect.provideContext(ambient)),
  );

  it.effect("of an action that does not delegate cannot reach Delegate, even through a cast", () =>
    Effect.gen(function* () {
      const seen: Seen = yield* Ref.make({});
      const worked = yield* Deferred.make<void>();
      const outcome = yield* settled(Actions.call(Peek.actions.sneak, {})).pipe(
        Effect.provide(probe({ plugins: [peek(seen, worked)], requires: [Peek] })),
      );
      expect(outcome).toBe("Failed: Service not found: @pico/plugin-api/Delegate");
    }).pipe(Effect.provideContext(ambient)),
  );
});
