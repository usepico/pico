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
  type Outcome,
  Plugin,
  PluginData,
  PluginName,
  type Uses,
} from "@pico/kernel-api";

const Notes = Plugin.api("pico/notes", {
  actions: {
    count: Action.query({
      description: "Count the notes.",
      input: Schema.Struct({ tag: Schema.String }),
      output: Schema.Struct({ count: Schema.Int }),
    }),
    added: Action.query({
      description: "Each note as it is added.",
      stream: true,
      output: Schema.Struct({ text: Schema.String }),
    }),
  },
  hooks: { title: Hook.define({ description: "A line.", value: Schema.String }) },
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
      Stream.fromEffect(
        Effect.andThen(
          receive("subscribe", action.name, input),
          Schema.decodeEffect(action.output)({ text: "buy milk" }).pipe(Effect.orDie),
        ),
      ),
  }),
  Layer.succeed(Kernel, {
    call: (name, input, options) =>
      Effect.andThen(
        receive("call by name", name, input, options?.id, options?.under, options?.timeout),
        Effect.as(options?.settled?.({ _tag: "Success", output: input }) ?? Effect.void, {
          _tag: "Success" as const,
          output: 5,
        }),
      ),
    subscribe: (name, input, options) =>
      Stream.fromEffect(Effect.as(receive("subscribe by name", name, input, options), 6)),
    catalog: Effect.as(receive("catalog"), []),
  }),
  Layer.succeed(PluginData, { dir: "/data/notes" }),
  Layer.succeed(Hooks, {
    run: (hook, value) => Effect.as(receive("run", hook.name, value), value),
    on: (hook, handler, options) => receive("on", hook.name, handler, options),
  }),
);

// Uses is compile-time only; the kernel drops it where it runs plugin code.
const withoutUses = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect as Effect.Effect<A, E, Exclude<R, Uses<string>>>;
const streamWithoutUses = <A, E, R>(stream: Stream.Stream<A, E, R>) =>
  stream as Stream.Stream<A, E, Exclude<R, Uses<string>>>;

describe("services", () => {
  it("hand each call, with its options, to the implementation the kernel provides", () => {
    received.length = 0;
    const settled: Array<Outcome> = [];
    const listener = (title: string) => Effect.succeed(`${title}!`);
    const answers = Effect.gen(function* () {
      const counted = yield* withoutUses(
        Actions.call(Notes.actions.count, { tag: "a" }, { under }),
      );
      const found = yield* Actions.find(Notes.actions.count);
      const foundCount = Option.isSome(found) ? yield* found.value({ tag: "b" }, { under }) : 0;
      const followed = yield* Stream.runCollect(
        streamWithoutUses(Actions.subscribe(Notes.actions.added, {})),
      );
      const outcome = yield* withoutUses(
        Kernel.call(
          "pico/notes/count",
          { tag: "c" },
          {
            id: CallId.make("c9"),
            under,
            timeout: Duration.seconds(5),
            settled: (each) => Effect.sync(() => settled.push(each)),
          },
        ),
      );
      const byName = yield* Stream.runCollect(
        streamWithoutUses(Kernel.subscribe("pico/notes/added", {}, { under })),
      );
      const catalog = yield* withoutUses(Kernel.catalog);
      const dir = yield* PluginData.dir;
      const title = yield* Hooks.run(Notes.hooks.title, "Groceries");
      yield* Hooks.on(Notes.hooks.title, listener, { timeout: Duration.seconds(1) });
      return [counted, foundCount, followed, outcome, byName, catalog, dir, title];
    }).pipe(Effect.provide(kernel), Effect.runSync);

    expect(answers).toStrictEqual([
      { count: 3 },
      { count: 4 },
      [{ text: "buy milk" }],
      { _tag: "Success", output: 5 },
      [6],
      [],
      "/data/notes",
      "Groceries",
    ]);
    expect(settled).toStrictEqual([{ _tag: "Success", output: { tag: "c" } }]);
    expect(received).toStrictEqual([
      ["call", "pico/notes/count", { tag: "a" }, { under }],
      ["found", "pico/notes/count", { tag: "b" }, { under }],
      ["subscribe", "pico/notes/added", {}],
      ["call by name", "pico/notes/count", { tag: "c" }, "c9", under, Duration.seconds(5)],
      ["subscribe by name", "pico/notes/added", {}, { under }],
      ["catalog"],
      ["run", "pico/notes/title", "Groceries"],
      ["on", "pico/notes/title", listener, { timeout: Duration.seconds(1) }],
    ]);
  });
});
