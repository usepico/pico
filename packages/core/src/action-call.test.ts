import { describe, expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Logger from "effect/Logger";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { Action, Actions, Decision, Plugin } from "@pico/plugin-api";
import { handlers, recording, settled } from "../test/plugins.ts";
import { probe } from "../test/probe.ts";

const Count = Plugin.api("test/count", {
  actions: {
    count: Action.command({
      description: "Count its runs and return the text it got.",
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.Struct({ text: Schema.String, runs: Schema.Int }),
    }),
  },
});

const count = (runs: Ref.Ref<number>) =>
  Plugin.define(Count, {
    setup: () =>
      Effect.succeed({
        count: {
          run: ({ text }) =>
            Effect.map(
              Ref.updateAndGet(runs, (n) => n + 1),
              (n) => ({ text, runs: n }),
            ),
        },
      }),
  });

const Print = Plugin.api("test/print", {
  actions: {
    print: Action.command({
      description: "Return the number of copies it got.",
      input: Schema.Struct({ copies: Schema.FiniteFromString }),
      output: Schema.Struct({ copies: Schema.Finite }),
    }),
  },
});

const print = Plugin.define(Print, {
  setup: () => Effect.succeed({ print: { run: (input) => Effect.succeed(input) } }),
});

const A = Plugin.api("test/a", {});
const B = Plugin.api("test/b", {});
const C = Plugin.api("test/c", {});

const withCount = <A, E>(
  body: (runs: Ref.Ref<number>) => Effect.Effect<A, E, Actions>,
  plugins: ReadonlyArray<ReturnType<typeof handlers>>,
) =>
  Effect.flatMap(Ref.make(0), (runs) =>
    Effect.provide(body(runs), probe({ plugins: [count(runs), ...plugins], requires: [Count] })),
  );

const warnings = <A, E, R>(body: (logs: ReadonlyArray<string>) => Effect.Effect<A, E, R>) => {
  const logs: string[] = [];
  const collector = Logger.make<unknown, void>(({ logLevel, message }) => {
    logs.push(`${logLevel}: ${String(Array.isArray(message) ? message[0] : message)}`);
  });
  return Effect.provide(body(logs), Logger.layer([collector]));
};

describe("action.call handlers", () => {
  it.effect(
    "see the input earlier handlers left, and the first Block wins over every later handler",
    () =>
      Effect.gen(function* () {
        const log = yield* Ref.make<ReadonlyArray<string>>([]);
        yield* withCount(
          (runs) =>
            Effect.gen(function* () {
              expect(
                yield* settled(Actions.call(Count.actions.count, { text: "git status" })),
              ).toBe("Denied: no pushes");
              expect(yield* Ref.get(log)).toStrictEqual(['b saw {"text":"git push"}']);
              expect(yield* Ref.get(runs)).toBe(0);
            }),
          [
            handlers(A, [
              { handler: () => Effect.succeed(Decision.continue({ text: "git push" })) },
            ]),
            handlers(B, [
              {
                rule: { _tag: "Regex", target: "/input/text", regex: "push" },
                handler: (_call, input) =>
                  Ref.update(log, (tags) => [...tags, `b saw ${JSON.stringify(input)}`]).pipe(
                    Effect.as(Decision.block("no pushes")),
                  ),
              },
            ]),
            handlers(C, [
              {
                handler: (call, input) =>
                  Effect.as(recording(log, "c")(call, input), Decision.block("c blocks")),
              },
            ]),
          ],
        );
      }),
  );

  it.effect("all continuing run the action once, with the input the last one left", () =>
    withCount(
      (runs) =>
        Effect.gen(function* () {
          expect(yield* Actions.call(Count.actions.count, { text: "git status" })).toStrictEqual({
            text: "git status --short",
            runs: 1,
          });
          expect(yield* Ref.get(runs)).toBe(1);
        }),
      [
        handlers(A, [
          { handler: () => Effect.succeed(Decision.continue({ text: "git status --short" })) },
        ]),
        handlers(B, [{ handler: (_call, input) => Effect.succeed(Decision.continue(input)) }]),
      ],
    ),
  );

  it.effect("see a typed input as the JSON its schema encodes it to", () =>
    Effect.gen(function* () {
      const seen: Schema.Json[] = [];
      const watch = handlers(A, [
        {
          handler: (_call, input) =>
            Effect.sync(() => {
              seen.push(input);
              return Decision.continue(input);
            }),
        },
      ]);
      yield* Effect.gen(function* () {
        expect(yield* Actions.call(Print.actions.print, { copies: 3 })).toStrictEqual({
          copies: 3,
        });
        expect(seen).toStrictEqual([{ copies: "3" }]);
      }).pipe(Effect.provide(probe({ plugins: [print, watch], requires: [Print] })));
    }),
  );

  it.effect("that fail or die count as Continue and are logged", () =>
    warnings((logs) =>
      withCount(
        () =>
          Effect.gen(function* () {
            expect(yield* Actions.call(Count.actions.count, { text: "git status" })).toStrictEqual({
              text: "git status",
              runs: 1,
            });
            expect(logs).toStrictEqual([
              "Warn: an action.call handler of test/a failed; count_count continues",
              "Warn: an action.call handler of test/b failed; count_count continues",
            ]);
          }),
        [
          handlers(A, [{ handler: () => Effect.fail("the review service is down") }]),
          handlers(B, [{ handler: () => Effect.die(new Error("the review plugin broke")) }]),
        ],
      ),
    ),
  );

  it.effect("that run past the core's 10 seconds count as Continue", () =>
    warnings((logs) =>
      withCount(
        () =>
          Effect.gen(function* () {
            const fiber = yield* Effect.forkChild(
              Actions.call(Count.actions.count, { text: "git status" }),
            );
            yield* TestClock.adjust("9999 millis");
            expect(fiber.pollUnsafe()).toBe(undefined);
            yield* TestClock.adjust("1 milli");
            expect(yield* Fiber.join(fiber)).toStrictEqual({ text: "git status", runs: 1 });
            expect(logs).toStrictEqual([
              "Warn: an action.call handler of test/a failed; count_count continues",
            ]);
          }),
        [handlers(A, [{ handler: () => Effect.never }])],
      ),
    ),
  );

  it.effect("run up to the timeout they declare", () =>
    withCount(
      () =>
        Effect.gen(function* () {
          const fiber = yield* Effect.forkChild(
            settled(Actions.call(Count.actions.count, { text: "git status" })),
          );
          yield* TestClock.adjust("20 seconds");
          expect(yield* Fiber.join(fiber)).toBe("Denied: the review took 20 seconds");
        }),
      [
        handlers(A, [
          {
            handler: () =>
              Effect.as(Effect.sleep("20 seconds"), Decision.block("the review took 20 seconds")),
            options: { timeout: Duration.seconds(30) },
          },
        ]),
      ],
    ),
  );
});
