import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import * as TestClock from "effect/testing/TestClock";
import {
  Action,
  ActionFailed,
  CallId,
  Kernel,
  KernelApi,
  Outcome,
  Plugin,
} from "@usepico/kernel-api";
import { settle, untilSleeps } from "../../test/boot.ts";
import { chain, ChainApi, probe } from "../../test/chain.ts";
import { DriverApi, drive, forkOnStart, outcomeOf } from "../../test/drive.ts";
import { gate, gated } from "../../test/gate.ts";
import { entry, type Lines } from "../../test/plugins.ts";
import { work, WorkApi } from "../../test/work.ts";

const interrupting = (step: "decode" | "encode") =>
  Schema.String.pipe(
    Schema.decodeTo(
      Schema.String,
      SchemaTransformation.transformEffect({
        decode: (text) =>
          step === "decode" ? Effect.as(Effect.interrupt, text) : Effect.succeed(text),
        encode: (text) =>
          step === "encode" ? Effect.as(Effect.interrupt, text) : Effect.succeed(text),
      }),
    ),
  );

describe("a call's timeout", () => {
  it.effect(
    "is the caller's timeout when the caller sets one, before the spec's or the handler's, else the spec's or the handler's for its input, before the kernel's default of 5 seconds when nothing else sets one",
    () =>
      Effect.gen(function* () {
        const { hold, paced, slow } = WorkApi.actions;
        const second = { timeout: Duration.seconds(1) };
        const rows = [
          [Kernel.call(slow.name, {}, second), 1000, "test/work/slow timed out after 1s"],
          [
            Kernel.call(paced.name, { seconds: 3 }, second),
            1000,
            "test/work/paced timed out after 1s",
          ],
          [Kernel.call(slow.name, {}), 2000, "test/work/slow timed out after 2s"],
          [Kernel.call(paced.name, { seconds: 3 }), 3000, "test/work/paced timed out after 3s"],
          [Kernel.call(hold.name, {}), 5000, "test/work/hold timed out after 5s"],
        ] as const;
        const calls = yield* Effect.forEach(rows, ([call, after, message]) =>
          Effect.map(Deferred.make<Outcome>(), (got) => ({ call, after, message, got })),
        );
        const done = yield* Deferred.make<void>();
        const driver = Plugin.define(DriverApi, {
          requires: [KernelApi],
          setup: forkOnStart(
            Effect.andThen(
              Effect.forEach(
                calls,
                ({ call, got }) =>
                  Effect.flatMap(call, (outcome) => Deferred.succeed(got, outcome)),
                { concurrency: "unbounded" },
              ),
              Deferred.succeed(done, undefined),
            ),
          ),
        });
        const fiber = yield* Effect.forkChild(drive([entry(work([])), entry(driver)], done));
        yield* untilSleeps(...rows.map(([, after]) => after));
        let now = 0;
        for (const at of [0, 999, 1000, 1999, 2000, 2999, 3000, 4999, 5000]) {
          yield* TestClock.adjust(at - now);
          now = at;
          yield* settle;
          expect(yield* Effect.forEach(calls, ({ got }) => outcomeOf(got))).toStrictEqual(
            calls.map(({ after, message }) =>
              after <= now ? { _tag: "Failure", code: "timeout", message } : "pending",
            ),
          );
        }
        yield* Fiber.join(fiber);
      }),
  );
});

const LogApi = Plugin.api("test/log", {
  actions: {
    run: Action.command({
      description: "Call the action by name, record its outcome, and return it.",
      input: Schema.Struct({ name: Schema.String }),
      output: Outcome,
    }),
    record: Action.command({
      description: "Record an outcome, in 1 second.",
      input: Schema.Struct({ name: Schema.String, outcome: Outcome }),
      output: Schema.String,
    }),
  },
});

const log = (lines: Lines) =>
  Plugin.define(LogApi, {
    requires: [KernelApi],
    setup: () =>
      Effect.succeed({
        run: {
          run: ({ name }, call) =>
            Effect.uninterruptible(
              Effect.gen(function* () {
                const outcome = yield* Kernel.call(name, {});
                const record = Kernel.call(
                  LogApi.actions.record.name,
                  { name, outcome },
                  { under: call },
                );
                const recorded = yield* Effect.flatMap(Effect.forkChild(record), Fiber.join);
                if (recorded._tag === "Failure")
                  return yield* ActionFailed.failed(recorded.message);
                return outcome;
              }),
            ).pipe(
              Effect.onExit((exit) =>
                Effect.sync(() =>
                  lines.push(
                    `run ended ${Exit.isSuccess(exit) ? "with its outcome" : "interrupted"}`,
                  ),
                ),
              ),
            ),
        },
        record: {
          run: ({ name, outcome }) =>
            Effect.as(
              Effect.andThen(
                Effect.sleep("1 second"),
                Effect.sync(() =>
                  lines.push(
                    `recorded ${name}: ${outcome._tag === "Failure" ? outcome.message : "success"}`,
                  ),
                ),
              ),
              "recorded",
            ),
        },
      }),
  });

describe("a caller interrupted while it waits for the handler", () => {
  it.effect(
    "gets the interrupted outcome inside its own uninterruptible region, records it with a call under its own call, and ends interrupted after the record",
    () =>
      Effect.gen(function* () {
        const seen = yield* probe;
        const done = yield* Deferred.make<Outcome>();
        const caller = yield* Deferred.make<Exit.Exit<boolean>>();
        const driver = Plugin.define(DriverApi, {
          requires: [KernelApi],
          setup: forkOnStart(
            Effect.gen(function* () {
              const running = yield* Effect.forkChild(
                Effect.uninterruptible(
                  Effect.flatMap(
                    Kernel.call(LogApi.actions.run.name, { name: ChainApi.actions.hold.name }),
                    (outcome) => Deferred.succeed(done, outcome),
                  ),
                ),
              );
              yield* Deferred.await(seen.started);
              yield* Fiber.interrupt(running);
              yield* Deferred.succeed(caller, yield* Fiber.await(running));
            }),
          ),
        });
        const fiber = yield* Effect.forkChild(
          drive([entry(chain(seen)), entry(log(seen.lines)), entry(driver)], caller),
        );
        yield* settle;
        expect(seen.lines).toStrictEqual(["hold interrupted"]);
        yield* TestClock.adjust("1 second");
        const exit = yield* Fiber.join(fiber);
        expect(Exit.hasInterrupts(exit)).toBe(true);
        expect(yield* Deferred.await(done)).toStrictEqual({
          _tag: "Failure",
          code: "interrupted",
          message: "test/log/run was interrupted before it finished",
        });
        expect(seen.lines.slice(0, 3)).toStrictEqual([
          "hold interrupted",
          "recorded test/chain/hold: test/chain/hold was interrupted before it finished",
          "run ended interrupted",
        ]);
      }),
  );

  it.effect(
    "ends only once the handler has ended, even when the handler ignores the interruption",
    () =>
      Effect.gen(function* () {
        const lines: Lines = [];
        const done = yield* Deferred.make<Exit.Exit<Outcome>>();
        const driver = Plugin.define(DriverApi, {
          requires: [KernelApi],
          setup: forkOnStart(
            Effect.gen(function* () {
              const running = yield* Effect.forkChild(
                Kernel.call(WorkApi.actions.stubborn.name, {}),
              );
              yield* settle;
              yield* Fiber.interrupt(running);
              lines.push("caller ended");
              yield* Deferred.succeed(done, yield* Fiber.await(running));
            }),
          ),
        });
        const fiber = yield* Effect.forkChild(drive([entry(work(lines)), entry(driver)], done));
        yield* settle;
        yield* TestClock.adjust("4999 millis");
        yield* settle;
        expect(lines).toStrictEqual([]);
        yield* TestClock.adjust("1 milli");
        expect(Exit.hasInterrupts(yield* Fiber.join(fiber))).toBe(true);
        expect(lines.slice(0, 2)).toStrictEqual(["stubborn ended", "caller ended"]);
      }),
  );
});

describe("a caller interrupted while the kernel decodes the input", () => {
  it.effect(
    "concludes interrupted at once, without running the action or waiting for the decoding, stops the decoding, and frees the call's id",
    () =>
      Effect.gen(function* () {
        const seen = yield* gated;
        const { GateApi, definition } = gate(seen);
        const take = GateApi.actions.take.name;
        const mine = { id: CallId.make("mine") };
        const done = yield* Deferred.make<ReadonlyArray<unknown>>();
        const driver = Plugin.define(DriverApi, {
          requires: [KernelApi],
          setup: forkOnStart(
            Effect.gen(function* () {
              const got = yield* Deferred.make<Outcome>();
              const running = yield* Effect.forkChild(
                Effect.uninterruptible(
                  Effect.flatMap(Kernel.call(take, { text: "wait" }, mine), (outcome) =>
                    Deferred.succeed(got, outcome),
                  ),
                ),
              );
              yield* Deferred.await(seen.entered);
              const dropping = yield* Effect.forkChild(Fiber.interrupt(running));
              yield* settle;
              const early = dropping.pollUnsafe() !== undefined;
              const outcome = yield* outcomeOf(got);
              const again = yield* Kernel.call(take, { text: "again" }, mine);
              yield* Deferred.succeed(seen.opened, undefined);
              yield* Fiber.join(dropping);
              yield* Deferred.succeed(done, [early, outcome, again]);
            }),
          ),
        });
        expect(yield* drive([entry(definition), entry(driver)], done)).toStrictEqual([
          true,
          {
            _tag: "Failure",
            code: "interrupted",
            message: "test/gate/take did not run, because its caller was interrupted",
          },
          { _tag: "Success", output: "again" },
        ]);
        expect(seen.lines).toStrictEqual(["decode interrupted"]);
      }),
  );
});

describe("a caller interrupted while the kernel encodes the output", () => {
  it.effect(
    "gets the handler's outcome inside its own uninterruptible region, even when the encoding opens an interruptible region",
    () =>
      Effect.gen(function* () {
        const entered = yield* Deferred.make<void>();
        const opened = yield* Deferred.make<void>();
        const Slow = Schema.String.pipe(
          Schema.decodeTo(
            Schema.String,
            SchemaTransformation.transformEffect({
              decode: (text) => Effect.succeed(text),
              encode: (text) =>
                Effect.interruptible(
                  Effect.as(
                    Effect.andThen(Deferred.succeed(entered, undefined), Deferred.await(opened)),
                    text,
                  ),
                ),
            }),
          ),
        );
        const SlowApi = Plugin.api("test/slow", {
          actions: {
            echo: Action.query({ description: "Return hi; encoding it waits.", output: Slow }),
          },
        });
        const slow = Plugin.define(SlowApi, {
          setup: () => Effect.succeed({ echo: { run: () => Effect.succeed("hi") } }),
        });
        const got = yield* Deferred.make<Outcome>();
        const done = yield* Deferred.make<ReadonlyArray<unknown>>();
        const driver = Plugin.define(DriverApi, {
          requires: [KernelApi],
          setup: forkOnStart(
            Effect.gen(function* () {
              const running = yield* Effect.forkChild(
                Effect.uninterruptible(
                  Effect.flatMap(Kernel.call(SlowApi.actions.echo.name, {}), (outcome) =>
                    Deferred.succeed(got, outcome),
                  ),
                ),
              );
              yield* Deferred.await(entered);
              const interrupting = yield* Effect.forkChild(Fiber.interrupt(running));
              yield* settle;
              yield* Deferred.succeed(opened, undefined);
              const exit = yield* Fiber.await(running);
              yield* Fiber.join(interrupting);
              yield* Deferred.succeed(done, [yield* outcomeOf(got), Exit.hasInterrupts(exit)]);
            }),
          ),
        });
        expect(yield* drive([entry(slow), entry(driver)], done)).toStrictEqual([
          { _tag: "Success", output: "hi" },
          true,
        ]);
      }),
  );
});

describe("a handler that ends with its own result after the kernel stopped it", () => {
  it.effect(
    "gives that result as the outcome, past its timeout and once its caller is interrupted",
    () =>
      Effect.gen(function* () {
        const Obstinate = Plugin.api("test/obstinate", {
          actions: {
            refuse: Action.command({
              description: "Fail after 5 seconds without interruption.",
              output: Schema.String,
            }),
          },
        });
        const obstinate = Plugin.define(Obstinate, {
          setup: () =>
            Effect.succeed({
              refuse: {
                run: () =>
                  Effect.uninterruptible(
                    Effect.andThen(
                      Effect.sleep("5 seconds"),
                      Effect.fail(ActionFailed.failed("the disk is full")),
                    ),
                  ),
              },
            }),
        });
        const refuse = Obstinate.actions.refuse.name;
        const timedOut = yield* Deferred.make<Outcome>();
        const dropped = yield* Deferred.make<Outcome>();
        const done = yield* Deferred.make<void>();
        const driver = Plugin.define(DriverApi, {
          requires: [KernelApi],
          setup: forkOnStart(
            Effect.gen(function* () {
              const late = yield* Effect.forkChild(
                Effect.flatMap(Kernel.call(refuse, {}, { timeout: Duration.seconds(1) }), (o) =>
                  Deferred.succeed(timedOut, o),
                ),
              );
              const running = yield* Effect.forkChild(
                Effect.uninterruptible(
                  Effect.flatMap(Kernel.call(refuse, {}), (o) => Deferred.succeed(dropped, o)),
                ),
              );
              yield* settle;
              yield* Fiber.interrupt(running);
              yield* Fiber.join(late);
              yield* Deferred.succeed(done, undefined);
            }),
          ),
        });
        const fiber = yield* Effect.forkChild(drive([entry(obstinate), entry(driver)], done));
        yield* settle;
        yield* TestClock.adjust("5 seconds");
        yield* Fiber.join(fiber);
        const own = { _tag: "Failure", code: "failed", message: "the disk is full" };
        expect([yield* outcomeOf(timedOut), yield* outcomeOf(dropped)]).toStrictEqual([own, own]);
      }),
  );
});

describe("a call whose schema interrupts itself", () => {
  it.effect(
    "concludes interrupted, as a value, when the input's decoding or the output's encoding interrupts itself",
    () =>
      Effect.gen(function* () {
        const Balky = Plugin.api("test/balky", {
          actions: {
            take: Action.command({
              description: "Return the text; decoding the text interrupts itself.",
              input: Schema.Struct({ text: interrupting("decode") }),
              output: Schema.String,
            }),
            give: Action.query({
              description: "Return hi; encoding it interrupts itself.",
              output: interrupting("encode"),
            }),
          },
        });
        const lines: Lines = [];
        const balky = Plugin.define(Balky, {
          setup: () =>
            Effect.succeed({
              take: {
                run: ({ text }) =>
                  Effect.andThen(
                    Effect.sync(() => lines.push("take ran")),
                    Effect.succeed(text),
                  ),
              },
              give: { run: () => Effect.succeed("hi") },
            }),
        });
        const done = yield* Deferred.make<ReadonlyArray<unknown>>();
        const ended = (exit: Exit.Exit<Outcome>) =>
          Exit.isSuccess(exit) ? exit.value : "the call ended with an interruption";
        const driver = Plugin.define(DriverApi, {
          requires: [KernelApi],
          setup: forkOnStart(
            Effect.flatMap(
              Effect.all([
                Effect.exit(Kernel.call(Balky.actions.take.name, { text: "hi" })),
                Effect.exit(Kernel.call(Balky.actions.give.name, {})),
              ]),
              (exits) => Deferred.succeed(done, exits.map(ended)),
            ),
          ),
        });
        expect(yield* drive([entry(balky), entry(driver)], done)).toStrictEqual([
          {
            _tag: "Failure",
            code: "interrupted",
            message:
              "test/balky/take did not run, because the decoding of its input was interrupted",
          },
          {
            _tag: "Failure",
            code: "interrupted",
            message:
              "test/balky/give ran, but the encoding of its output was interrupted, so its output is lost",
          },
        ]);
        expect(lines).toStrictEqual([]);
      }),
  );
});
