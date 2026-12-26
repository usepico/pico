import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { describe, expect, it } from "vitest";
import {
  Action,
  Actions,
  ActionName,
  type Call,
  CallId,
  Hook,
  Hooks,
  Kernel,
  Paths,
  Plugin,
  PluginName,
  type Uses,
} from "@usepico/kernel-api";

const Notes = Plugin.api("pico/notes", {
  actions: {
    count: Action.define({
      description: "Count the notes.",
      input: Schema.Struct({ tag: Schema.String }),
      output: Schema.Struct({ count: Schema.Int }),
    }),
    added: Action.define({
      description: "Each note as it is added.",
      stream: true,
      output: Schema.Struct({ text: Schema.String }),
    }),
  },
  hooks: {
    title: Hook.define({ description: "A line.", value: Schema.String, onFailure: "skip" }),
  },
});

const under: Call = {
  id: CallId.make("c1"),
  action: ActionName.make("pico/chat/send"),
  by: PluginName.make("pico/chat"),
  chain: [],
};

const received: Array<unknown> = [];
const receive = (...args: ReadonlyArray<unknown>) => Effect.sync(() => received.push(args));

const kernel = Layer.mergeAll(
  Layer.succeed(Actions, {
    call: (action, input, options) =>
      Effect.andThen(
        receive("call", action.name, input, options),
        Schema.decodeEffect(action.output)({ count: 3 }).pipe(Effect.orDie),
      ),
    find: (action) =>
      Effect.succeedSome((input, options) =>
        Effect.andThen(
          receive("found", action.name, input, options),
          Schema.decodeEffect(action.output)({ count: 4 }).pipe(Effect.orDie),
        ),
      ),
    subscribe: (action, input) =>
      Effect.as(
        receive("subscribe", action.name, input),
        Stream.fromEffect(
          Schema.decodeEffect(action.output)({ text: "buy milk" }).pipe(Effect.orDie),
        ),
      ),
  }),
  Layer.succeed(Kernel, {
    call: (name, input, options) =>
      Effect.as(
        receive("call by name", name, input, options?.id, options?.under, options?.timeout),
        { _tag: "Success" as const, output: 5 },
      ),
    subscribe: (name, input, options) =>
      Effect.as(receive("subscribe by name", name, input, options), Stream.make(6)),
    plugins: Effect.as(receive("plugins"), [PluginName.make("pico/chat")]),
    catalog: Effect.as(receive("catalog"), []),
  }),
  Layer.succeed(Paths, { data: "/data/notes", user: "/home/user", homedir: "/users/ada" }),
  Layer.succeed(Hooks, {
    run: (hook, value, options) => Effect.as(receive("run", hook.name, value, options), value),
    on: (hook, handler, options) => receive("on", hook.name, handler, options),
  }),
);

// Uses is compile-time only; the kernel drops it where it runs plugin code.
const withoutUses = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect as Effect.Effect<A, E, Exclude<R, Uses<string>>>;

describe("services", () => {
  it("hand each call, with its options, to the implementation the kernel provides", () => {
    received.length = 0;
    const listener = (title: string) => Effect.succeed(`${title}!`);
    const answers = Effect.gen(function* () {
      const counted = yield* withoutUses(
        Actions.call(Notes.actions.count, { tag: "a" }, { under }),
      );
      const found = yield* Actions.find(Notes.actions.count);
      const foundCount = Option.isSome(found) ? yield* found.value({ tag: "b" }, { under }) : 0;
      const followed = yield* Stream.runCollect(
        Stream.unwrap(withoutUses(Actions.subscribe(Notes.actions.added, {}))),
      );
      const outcome = yield* withoutUses(
        Kernel.call(
          "pico/notes/count",
          { tag: "c" },
          {
            id: CallId.make("c9"),
            under,
            timeout: Duration.seconds(5),
          },
        ),
      );
      const byName = yield* Stream.runCollect(
        Stream.unwrap(withoutUses(Kernel.subscribe("pico/notes/added", {}, { under }))),
      );
      const plugins = yield* withoutUses(Kernel.plugins);
      const catalog = yield* withoutUses(Kernel.catalog);
      const paths = [yield* Paths.data, yield* Paths.user, yield* Paths.homedir];
      const title = yield* Hooks.run(Notes.hooks.title, "Groceries", {
        plugins: [PluginName.make("pico/chat")],
      });
      yield* Hooks.on(Notes.hooks.title, listener, {
        stage: "extend",
        timeout: Duration.seconds(1),
      });
      return [counted, foundCount, followed, outcome, byName, plugins, catalog, paths, title];
    }).pipe(Effect.provide(kernel), Effect.runSync);

    expect(answers).toStrictEqual([
      { count: 3 },
      { count: 4 },
      [{ text: "buy milk" }],
      { _tag: "Success", output: 5 },
      [6],
      ["pico/chat"],
      [],
      ["/data/notes", "/home/user", "/users/ada"],
      "Groceries",
    ]);
    expect(received).toStrictEqual([
      ["call", "pico/notes/count", { tag: "a" }, { under }],
      ["found", "pico/notes/count", { tag: "b" }, { under }],
      ["subscribe", "pico/notes/added", {}],
      ["call by name", "pico/notes/count", { tag: "c" }, "c9", under, Duration.seconds(5)],
      ["subscribe by name", "pico/notes/added", {}, { under }],
      ["plugins"],
      ["catalog"],
      ["run", "pico/notes/title", "Groceries", { plugins: ["pico/chat"] }],
      ["on", "pico/notes/title", listener, { stage: "extend", timeout: Duration.seconds(1) }],
    ]);
  });
});
