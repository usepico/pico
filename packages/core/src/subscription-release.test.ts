import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Core from "@pico/core";
import { Action, Actions, Decision, Plugin } from "@pico/plugin-api";
import { type CallView, handlers, plugin, settled, viewOf } from "../test/plugins.ts";
import { probe } from "../test/probe.ts";

const Desk = Plugin.api("test/desk", {
  actions: {
    note: Action.command({
      description: "Record the call as its handler sees it.",
      expose: "never",
      output: Schema.Struct({}),
    }),
  },
});

const Form = Schema.Literals([
  "Stream.ensuring",
  "Stream.onExit",
  "acquireRelease",
  "Stream.scoped",
]);

const Spring = Plugin.api("test/spring", {
  actions: {
    readings: Action.query({
      description:
        "Numbered readings, endless or just 1 and 2, inside a resource whose release, written as `form` says, calls desk_note.",
      stream: true,
      input: Schema.Struct({ form: Form, endless: Schema.Boolean }),
      output: Schema.Struct({ n: Schema.Int }),
    }),
  },
});

interface Marks {
  readonly noted: Deferred.Deferred<CallView>;
  readonly released: Deferred.Deferred<string>;
  readonly read: Deferred.Deferred<void>;
}

const marks = Effect.all({
  noted: Deferred.make<CallView>(),
  released: Deferred.make<string>(),
  read: Deferred.make<void>(),
});

const desk = ({ noted }: Marks) =>
  Plugin.define(Desk, {
    setup: () =>
      Effect.succeed({
        note: { run: (_input, call) => Effect.as(Deferred.succeed(noted, viewOf(call)), {}) },
      }),
  });

const spring = ({ released }: Marks) =>
  Plugin.define(Spring, {
    requires: [Desk],
    setup: () =>
      Effect.succeed({
        readings: {
          run: ({ form, endless }) => {
            const readings = (endless ? Stream.iterate(1, (n) => n + 1) : Stream.make(1, 2)).pipe(
              Stream.map((n) => ({ n })),
            );
            const release = Effect.flatMap(settled(Actions.call(Desk.actions.note, {})), (end) =>
              Deferred.succeed(released, end),
            );
            const resource = Effect.acquireRelease(Effect.void, () => release);
            switch (form) {
              case "Stream.ensuring":
                return Stream.ensuring(readings, release);
              case "Stream.onExit":
                return Stream.onExit(readings, () => release);
              case "acquireRelease":
                return Stream.unwrap(Effect.as(resource, readings));
              case "Stream.scoped":
                return Stream.scoped(Stream.fromEffect(resource)).pipe(
                  Stream.flatMap(() => readings),
                );
            }
          },
        },
      }),
  });

const started = (opened: Marks, more: NonNullable<Parameters<typeof probe>[0]["plugins"]> = []) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make();
    yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void));
    const core = yield* Layer.buildWithScope(
      probe({ plugins: [desk(opened), spring(opened), ...more] }),
      scope,
    );
    return { scope, client: Context.get(core, Core.Client) };
  });

type Client = Core.Client["Service"];

const ends = {
  "the consumer taking 1 item": (client: Client, input: Schema.Json) =>
    Effect.map(
      Stream.runCollect(Stream.take(client.subscribe("spring_readings", input), 1)),
      (items) => expect(items).toStrictEqual([{ n: 1 }]),
    ),
  "the consumer being interrupted": (client: Client, input: Schema.Json, opened: Marks) =>
    Effect.gen(function* () {
      const consumer = yield* Effect.forkChild(
        Stream.runForEach(client.subscribe("spring_readings", input), () =>
          Deferred.succeed(opened.read, undefined),
        ),
      );
      yield* Deferred.await(opened.read);
      yield* Fiber.interrupt(consumer);
      expect(Exit.hasInterrupts(yield* Fiber.await(consumer))).toBe(true);
    }),
  "the core shutting down": (
    client: Client,
    input: Schema.Json,
    _opened: Marks,
    scope: Scope.Closeable,
  ) =>
    Effect.gen(function* () {
      const pull = yield* Stream.toPull(client.subscribe("spring_readings", input));
      expect(yield* pull).toStrictEqual([{ n: 1 }]);
      yield* Scope.close(scope, Exit.void);
    }),
  "the handler's stream ending": (client: Client, input: Schema.Json) =>
    Effect.map(Stream.runCollect(client.subscribe("spring_readings", input)), (items) =>
      expect(items).toStrictEqual([{ n: 1 }, { n: 2 }]),
    ),
};

type End = keyof typeof ends;

const cases = Form.literals.flatMap((form) =>
  (Object.keys(ends) as ReadonlyArray<End>).map((end) => [form, end] as const),
);

describe("Core.Client subscribe", () => {
  it.effect.each(cases)(
    "keeps a subscription a call until its handler's resources are released: a call from a release written with %s, on %s, is the subscription's child with root Client",
    ([form, end]) =>
      Effect.gen(function* () {
        const opened = yield* marks;
        const { scope, client } = yield* started(opened);
        yield* ends[end](
          client,
          { form, endless: end !== "the handler's stream ending" },
          opened,
          scope,
        );
        expect(yield* Deferred.await(opened.released)).toBe("succeeded");
        expect(yield* Deferred.await(opened.noted)).toStrictEqual({
          id: "client-1/1",
          by: plugin("test/spring"),
          root: { _tag: "Client" },
          parent: "client-1",
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "runs a call from a handler's release through the action.call rules as one rooted at the client",
    () =>
      Effect.gen(function* () {
        const opened = yield* marks;
        const guard = handlers(Plugin.api("test/guard", {}), [
          {
            rule: {
              _tag: "And",
              rules: [
                { _tag: "Eq", target: "/action", is: "desk_note" },
                { _tag: "Eq", target: "/root/_tag", is: "Client" },
              ],
            },
            handler: () => Effect.succeed(Decision.block("Clients may not leave notes.")),
          },
        ]);
        const { client } = yield* started(opened, [guard]);
        yield* ends["the consumer taking 1 item"](client, {
          form: "Stream.ensuring",
          endless: true,
        });
        expect(yield* Deferred.await(opened.released)).toBe("Denied: Clients may not leave notes.");
        expect(yield* Deferred.isDone(opened.noted)).toBe(false);
      }).pipe(Effect.scoped),
  );
});
