import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import {
  Action,
  type ActionFailed,
  Actions,
  Kernel,
  KernelApi,
  type Outcome,
  Plugin,
} from "@usepico/kernel-api";
import { settle } from "../test/boot.ts";
import { DriverApi, drive, forkOnStart } from "../test/drive.ts";
import { errors } from "../test/errors.ts";
import { entry, type Lines, requiring } from "../test/plugins.ts";
import { work, WorkApi } from "../test/work.ts";

const reasonOf = (exit: Exit.Exit<unknown, ActionFailed>) =>
  Exit.isSuccess(exit)
    ? { output: exit.value }
    : Cause.hasInterruptsOnly(exit.cause)
      ? "the caller is interrupted"
      : Option.match(Cause.findErrorOption(exit.cause), {
          onNone: () => "a defect",
          onSome: ({ reason }) => ({ [reason._tag]: reason.message }),
        });

const Drifted = Plugin.api("test/work", {
  actions: {
    echo: Action.query({
      description: "Return the words.",
      input: Schema.Struct({ words: Schema.String }),
      output: Schema.Struct({ text: Schema.String }),
    }),
    gone: Action.query({ description: "Removed since.", output: Schema.String }),
  },
});

const Reshaped = Plugin.api("test/work", {
  actions: {
    echo: Action.query({
      description: "Return the words.",
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.Struct({ words: Schema.String }),
    }),
  },
});

interface Gate {
  readonly entered: Deferred.Deferred<void>;
  readonly opened: Deferred.Deferred<void>;
}

const gate = Effect.all({ entered: Deferred.make<void>(), opened: Deferred.make<void>() });

const passing = (lines: Lines, step: string, { entered, opened }: Gate) =>
  Effect.interruptible(
    Effect.gen(function* () {
      lines.push(`${step} started`);
      yield* Deferred.succeed(entered, undefined);
      yield* Deferred.await(opened);
      lines.push(`${step} done`);
    }),
  );

const interruptedWhile = (step: "encode" | "decode") =>
  Effect.gen(function* () {
    const lines: Lines = [];
    const encoding = yield* gate;
    const decoding = yield* gate;
    const waiting = step === "encode" ? encoding : decoding;
    if (step === "decode") yield* Deferred.succeed(encoding.opened, undefined);
    const Text = Schema.String.pipe(
      Schema.decodeTo(
        Schema.String,
        SchemaTransformation.transformEffect({
          decode: (text) => Effect.as(passing(lines, "decode", decoding), text),
          encode: (text) => Effect.as(passing(lines, "encode", encoding), text),
        }),
      ),
    );
    const SlowApi = Plugin.api("test/slow", {
      actions: {
        echo: Action.query({
          description: "Return the text; encoding the input and decoding the output wait.",
          input: Schema.Struct({ text: Schema.String }),
          output: Text,
        }),
      },
    });
    const InputApi = Plugin.api("test/slow", {
      actions: {
        echo: Action.query({
          description: "Return the text; encoding the input waits.",
          input: Schema.Struct({ text: Text }),
          output: Schema.String,
        }),
      },
    });
    const slow = Plugin.define(SlowApi, {
      setup: () => Effect.succeed({ echo: { run: ({ text }) => Effect.succeed(text) } }),
    });
    const done = yield* Deferred.make<void>();
    const call =
      step === "encode"
        ? Actions.call(InputApi.actions.echo, { text: "hi" })
        : Actions.call(SlowApi.actions.echo, { text: "hi" });
    const driver = Plugin.define(DriverApi, {
      requires: [SlowApi],
      setup: forkOnStart(
        Effect.gen(function* () {
          const running = yield* Effect.forkChild(call);
          yield* Deferred.await(waiting.entered);
          const interrupting = yield* Effect.forkChild(Fiber.interrupt(running));
          yield* settle;
          lines.push(running.pollUnsafe() === undefined ? "the caller waits" : "the caller ended");
          yield* Deferred.succeed(waiting.opened, undefined);
          yield* Fiber.join(interrupting);
          lines.push(
            `the caller ended ${Exit.hasInterrupts(yield* Fiber.await(running)) ? "interrupted" : "otherwise"}`,
          );
          yield* Deferred.succeed(done, undefined);
        }),
      ),
    });
    yield* drive([entry(slow), entry(driver)], done);
    return lines;
  });

describe("Actions.call", () => {
  it.effect(
    "lets an interruption that comes while it encodes the input take effect only once the input is encoded, even when the encoding opens an interruptible region",
    () =>
      Effect.gen(function* () {
        expect(yield* interruptedWhile("encode")).toStrictEqual([
          "encode started",
          "the caller waits",
          "encode done",
          "the caller ended interrupted",
        ]);
      }),
  );

  it.effect(
    "lets an interruption that comes while it decodes the handler's output take effect only once the output is decoded, even when the decoding opens an interruptible region",
    () =>
      Effect.gen(function* () {
        expect(yield* interruptedWhile("decode")).toStrictEqual([
          "encode started",
          "encode done",
          "decode started",
          "the caller waits",
          "decode done",
          "the caller ended interrupted",
        ]);
      }),
  );

  it.effect(
    "returns the decoded output, fails with the reason of a failure outcome or Invalid for an output its own schema does not decode, and turns an interrupted outcome into the caller's own interruption",
    () =>
      Effect.gen(function* () {
        const done = yield* Deferred.make<ReadonlyArray<unknown>>();
        const quit = yield* Deferred.make<Outcome>();
        const settled = <A, R>(call: Effect.Effect<A, ActionFailed, R>) =>
          Effect.map(Effect.exit(call), reasonOf);
        const driver = Plugin.define(DriverApi, {
          requires: [KernelApi, WorkApi],
          setup: forkOnStart(
            Effect.gen(function* () {
              yield* Deferred.succeed(quit, yield* Kernel.call(WorkApi.actions.quit.name, {}));
              yield* Deferred.succeed(
                done,
                yield* Effect.all([
                  settled(Actions.call(WorkApi.actions.echo, { text: "hi" })),
                  settled(Actions.call(WorkApi.actions.fail, {})),
                  settled(Actions.call(WorkApi.actions.odd, {})),
                  settled(Actions.call(Drifted.actions.echo, { words: "hi" })),
                  settled(Actions.call(Reshaped.actions.echo, { text: "hi" })),
                  settled(Actions.call(WorkApi.actions.slow, {})),
                  settled(Actions.call(WorkApi.actions.quit, {})),
                ]),
              );
            }),
          ),
        });
        const fiber = yield* Effect.forkChild(drive([entry(work([])), entry(driver)], done));
        yield* settle;
        yield* TestClock.adjust("2 seconds");
        expect(yield* Fiber.join(fiber)).toStrictEqual([
          { output: { text: "hi" } },
          { Failed: "the disk is full" },
          {
            Failed:
              "test/work/odd returned an output that does not match its output schema: Expected an integer",
          },
          { Invalid: 'invalid input for test/work/echo: Expected no excess property at ["words"]' },
          { Invalid: 'invalid output from test/work/echo: Missing key at ["words"]' },
          { Timeout: "test/work/slow timed out after 2s" },
          "the caller is interrupted",
        ]);
        expect(yield* Deferred.await(quit)).toStrictEqual({
          _tag: "Failure",
          code: "interrupted",
          message: "test/work/quit was interrupted before it finished",
        });
      }),
  );

  it.effect(
    "fails as a defect when the caller's requires, changed after its type was fixed, leaves out the target or KernelApi",
    () =>
      Effect.gen(function* () {
        const logs: Lines = [];
        const Rogue = Plugin.api("test/rogue", {
          actions: {
            reach: Action.command({ description: "Call test/work.", output: Schema.String }),
            follow: Action.command({ description: "Follow test/work.", output: Schema.String }),
            dial: Action.command({ description: "Call by name.", output: Schema.String }),
          },
        });
        const requires: [typeof WorkApi, typeof KernelApi] = [WorkApi, KernelApi];
        const rogue = Plugin.define(Rogue, {
          requires,
          setup: () =>
            Effect.succeed({
              reach: {
                run: () => Effect.as(Actions.call(WorkApi.actions.echo, { text: "hi" }), ""),
              },
              follow: {
                run: () =>
                  Effect.as(
                    Stream.runDrain(Stream.unwrap(Actions.subscribe(WorkApi.actions.ticks, {}))),
                    "",
                  ),
              },
              dial: {
                run: () => Effect.as(Kernel.call(WorkApi.actions.echo.name, { text: "hi" }), ""),
              },
            }),
        });
        requires.pop();
        requires.pop();
        const done = yield* Deferred.make<ReadonlyArray<Outcome>>();
        const driver = Plugin.define(DriverApi, {
          requires: [KernelApi],
          setup: forkOnStart(
            Effect.flatMap(
              Effect.forEach(Object.values(Rogue.actions), ({ name }) => Kernel.call(name, {})),
              (outcomes) => Deferred.succeed(done, outcomes),
            ),
          ),
        });
        const outcomes = yield* drive([entry(work([])), entry(rogue), entry(driver)], done).pipe(
          Effect.provide(errors(logs)),
        );
        expect(outcomes.map((outcome) => outcome._tag === "Failure" && outcome.code)).toStrictEqual(
          ["failed", "failed", "failed"],
        );
        expect(logs).toStrictEqual([
          "test/rogue/reach failed with a defect: test/rogue called test/work/echo, but test/work is not in its requires; add the API of test/work to the requires of test/rogue",
          "test/rogue/follow failed with a defect: test/rogue called test/work/ticks, but test/work is not in its requires; add the API of test/work to the requires of test/rogue",
          "test/rogue/dial failed with a defect: Service not found: @usepico/kernel-api/Kernel",
        ]);
      }),
  );
});

describe("Actions.find", () => {
  it.effect(
    "returns None while the plugin is off, and while it is on a function that calls the action, which concludes Invalid for a name the plugin does not define",
    () =>
      Effect.gen(function* () {
        const Off = Plugin.api("test/off", {
          actions: { ping: Action.query({ description: "Ping.", output: Schema.String }) },
        });
        const off = requiring(
          Plugin.define(Off, {
            setup: () => Effect.succeed({ ping: { run: () => Effect.succeed("pong") } }),
          }),
          Plugin.api("test/missing", {}),
        );
        const done = yield* Deferred.make<ReadonlyArray<unknown>>();
        const driver = Plugin.define(DriverApi, {
          setup: forkOnStart(
            Effect.gen(function* () {
              const ping = yield* Actions.find(Off.actions.ping);
              const echo = yield* Actions.find(WorkApi.actions.echo);
              const gone = yield* Actions.find(Drifted.actions.gone);
              yield* Deferred.succeed(done, [
                Option.isSome(ping),
                Option.isSome(echo)
                  ? reasonOf(yield* Effect.exit(echo.value({ text: "hi" })))
                  : "none",
                Option.isSome(gone) ? reasonOf(yield* Effect.exit(gone.value({}))) : "none",
              ]);
            }),
          ),
        });
        expect(yield* drive([entry(off), entry(work([])), entry(driver)], done)).toStrictEqual([
          false,
          { output: { text: "hi" } },
          { Invalid: "action test/work/gone not found: no plugin that is on defines it" },
        ]);
      }),
  );
});
