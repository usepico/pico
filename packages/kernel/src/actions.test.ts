import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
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
} from "@pico/kernel-api";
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

describe("Actions.call", () => {
  it.effect(
    "returns the decoded output, fails with the reason of a failure outcome, and turns an interrupted outcome into the caller's own interruption",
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
                  Effect.as(Stream.runDrain(Actions.subscribe(WorkApi.actions.ticks, {})), ""),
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
          "test/rogue/dial failed with a defect: Service not found: @pico/kernel-api/Kernel",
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
