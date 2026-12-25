import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Logger from "effect/Logger";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import type { Enabled } from "@usepico/kernel";
import {
  Action,
  ActionFailed,
  type HandlerServices,
  Hook,
  Hooks,
  Kernel,
  KernelApi,
  Plugin,
  PluginName,
  type Uses,
} from "@usepico/kernel-api";
import { settle, untilSleeps } from "../../test/boot.ts";
import { chain, ChainApi, probe } from "../../test/chain.ts";
import { DriverApi, drive, forkOnStart } from "../../test/drive.ts";
import { entry, type Lines } from "../../test/plugins.ts";

const HostApi = Plugin.api("test/host", {
  actions: {
    run: Action.command({
      description: "Run the shape hook with the text, and return what it returns.",
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.String,
    }),
    nest: Action.command({
      description: "Call itself until left is 0, then run the shape hook with the text who.",
      input: Schema.Struct({ left: Schema.Int }),
      output: Schema.String,
    }),
    sign: Action.command({
      description: "Run the stamp hook with the text, and return what it returns.",
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.Json,
    }),
    loose: Action.command({
      description:
        'Run the vet hook through a copy that says onFailure: "skip" and the shape hook through a copy that says onFailure: "fail", each with the text, and return how each run ended.',
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.Json,
    }),
    check: Action.command({
      description: "Run the vet hook with the text, and return what it returns or how it failed.",
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.Json,
    }),
    among: Action.command({
      description:
        "Run the shape hook and the vet hook with the text, each with the handlers of the plugins, and return what each returns.",
      input: Schema.Struct({
        text: Schema.String,
        plugins: Schema.Union([Schema.Literal("all"), Schema.Array(PluginName)]),
      }),
      output: Schema.Json,
    }),
    guard: Action.command({
      description: "Run the vet hook with the text, and fail with its message when it fails.",
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.String,
    }),
  },
  hooks: {
    shape: Hook.define({
      description: "Runs with a text; a handler returns the text it wants passed on.",
      value: Schema.String,
      onFailure: "skip",
    }),
    stamp: Hook.define({
      description: "Runs with a record that holds a text.",
      value: Schema.Struct({ text: Schema.String }),
      onFailure: "skip",
    }),
    vet: Hook.define({
      description: "Runs with a text; a handler that fails stops it.",
      value: Schema.String,
      onFailure: "fail",
    }),
  },
});

const ended = <E, R>(run: Effect.Effect<string, E, R>) =>
  Effect.map(Effect.exit(run), (exit): Schema.Json =>
    Exit.isSuccess(exit)
      ? { value: exit.value }
      : Cause.hasDies(exit.cause)
        ? { defect: String((Cause.squash(exit.cause) as Error).message) }
        : { failure: String(Cause.squash(exit.cause)) },
  );

const host = Plugin.define(HostApi, {
  requires: [KernelApi],
  setup: () =>
    Effect.succeed({
      run: { run: ({ text }) => Hooks.run(HostApi.hooks.shape, text, { plugins: "all" }) },
      nest: {
        run: ({ left }) =>
          left === 0
            ? Hooks.run(HostApi.hooks.shape, "who", { plugins: "all" })
            : Effect.as(Kernel.call(HostApi.actions.nest.name, { left: left - 1 }), "nested"),
      },
      sign: { run: (record) => Hooks.run(HostApi.hooks.stamp, record, { plugins: "all" }) },
      loose: {
        run: ({ text }) =>
          Effect.all([
            ended(Hooks.run({ ...HostApi.hooks.vet, onFailure: "skip" }, text, { plugins: "all" })),
            ended(
              Hooks.run({ ...HostApi.hooks.shape, onFailure: "fail" }, text, { plugins: "all" }),
            ),
          ]),
      },
      check: {
        run: ({ text }) =>
          Hooks.run(HostApi.hooks.vet, text, { plugins: "all" }).pipe(
            Effect.map((value): Schema.Json => ({ value })),
            Effect.catchTag("HookFailed", ({ _tag, hook, plugin, message }) =>
              Effect.succeed({ _tag, hook, plugin, message }),
            ),
          ),
      },
      among: {
        run: ({ text, plugins }) =>
          Effect.mapError(
            Effect.all([
              Hooks.run(HostApi.hooks.shape, text, { plugins }),
              Hooks.run(HostApi.hooks.vet, text, { plugins }),
            ]),
            (error) => ActionFailed.failed(error.message),
          ),
      },
      guard: {
        run: ({ text }) =>
          Effect.mapError(Hooks.run(HostApi.hooks.vet, text, { plugins: "all" }), (error) =>
            ActionFailed.failed(error.message),
          ),
      },
    }),
});

const A = Plugin.api("test/a", {});
const B = Plugin.api("test/b", {});
const C = Plugin.api("test/c", {});
const D = Plugin.api("test/d", {});
const E = Plugin.api("test/e", {});
const F = Plugin.api("test/f", {});
const G = Plugin.api("test/g", {});

const shaping =
  <R extends HandlerServices | Kernel | Uses<string>>(
    handler: (text: string) => Effect.Effect<string, unknown, R>,
    timeout?: Duration.Duration,
  ) =>
  () =>
    Hooks.on(HostApi.hooks.shape, handler, {
      stage: "extend",
      ...(timeout === undefined ? {} : { timeout }),
    });

const appending = (lines: Lines, name: string) =>
  shaping((text) =>
    Effect.sync(() => {
      lines.push(`${name} saw ${text}`);
      return `${text} ${name}`;
    }),
  );

type Script<A> = Effect.Effect<A, never, Kernel | Uses<typeof KernelApi.name>>;

const driven = <A>(plugins: ReadonlyArray<Enabled>, script: Script<A>) =>
  Effect.gen(function* () {
    const done = yield* Deferred.make<A>();
    const driver = Plugin.define(DriverApi, {
      requires: [KernelApi],
      setup: forkOnStart(Effect.flatMap(script, (result) => Deferred.succeed(done, result))),
    });
    return yield* drive([entry(host), ...plugins, entry(driver)], done);
  });

const warned = (logs: Lines) =>
  Logger.layer([
    Logger.make<unknown, void>(({ logLevel, message, cause }) => {
      if (logLevel === "Warn")
        logs.push(
          `${String(Array.isArray(message) ? message[0] : message)}: ${Cause.prettyErrors(cause)
            .map((error) => error.message)
            .join("; ")}`,
        );
    }),
  ]);

describe("a plugin-defined hook", () => {
  it.effect(
    "passes each handler the value the previous one returned, and Hooks.run returns the last, with keys the hook's schema does not define",
    () =>
      Effect.gen(function* () {
        const lines: Lines = [];
        const stamping = (name: string) =>
          Hooks.on(
            HostApi.hooks.stamp,
            (record) =>
              Effect.sync(() => {
                lines.push(`${name} saw ${Object.entries(record).flat().join(" ")}`);
                return { ...record, text: `${record.text} ${name}`, by: name };
              }),
            { stage: "extend" },
          );
        const outcomes = yield* driven(
          [
            entry(
              Plugin.define(B, {
                setup: () => Effect.andThen(appending(lines, "b")(), stamping("b")),
              }),
            ),
            entry(
              Plugin.define(A, {
                setup: () => Effect.andThen(appending(lines, "a")(), stamping("a")),
              }),
            ),
          ],
          Effect.all([
            Kernel.call(HostApi.actions.run.name, { text: "x" }),
            Kernel.call(HostApi.actions.sign.name, { text: "x" }),
          ]),
        );
        expect(outcomes).toStrictEqual([
          { _tag: "Success", output: "x a b" },
          { _tag: "Success", output: { text: "x a b", by: "b" } },
        ]);
        expect(lines).toStrictEqual([
          "a saw x",
          "b saw x a",
          "a saw text x",
          "b saw text x a by a",
        ]);
      }),
  );

  it.effect(
    "skips a handler that fails, throws, runs past its timeout, 10 seconds unless it sets one, or returns a value the hook's schema rejects, logs it, and goes on with the value it had",
    () =>
      Effect.gen(function* () {
        const lines: Lines = [];
        const logs: Lines = [];
        const Drifted = Plugin.api("test/host", {
          hooks: {
            shape: Hook.define({
              description: "Runs with a count.",
              value: Schema.Int,
              onFailure: "skip",
            }),
          },
        });
        const fiber = yield* Effect.forkChild(
          driven(
            [
              entry(Plugin.define(A, { setup: shaping(() => Effect.fail("the disk is full")) })),
              entry(Plugin.define(B, { setup: appending(lines, "b") })),
              entry(Plugin.define(C, { setup: shaping(() => Effect.never, Duration.seconds(1)) })),
              entry(
                Plugin.define(D, {
                  setup: () =>
                    Hooks.on(Drifted.hooks.shape, (count) => Effect.succeed(count * 2), {
                      stage: "extend",
                    }),
                }),
              ),
              entry(
                Plugin.define(E, {
                  setup: shaping((): Effect.Effect<string> => {
                    throw new Error("the handler throws before it returns an effect");
                  }),
                }),
              ),
              entry(Plugin.define(F, { setup: appending(lines, "f") })),
              entry(Plugin.define(G, { setup: shaping(() => Effect.never) })),
            ],
            Kernel.call(HostApi.actions.run.name, { text: "x" }, { timeout: Duration.minutes(1) }),
          ).pipe(Effect.provide(warned(logs))),
        );
        yield* settle;
        yield* TestClock.adjust("1 second");
        yield* settle;
        yield* TestClock.adjust("9999 millis");
        yield* settle;
        expect(fiber.pollUnsafe()).toBeUndefined();
        yield* TestClock.adjust("1 milli");
        expect(yield* Fiber.join(fiber)).toStrictEqual({ _tag: "Success", output: "x b f" });
        expect(lines).toStrictEqual(["b saw x", "f saw x b"]);
        const skipped = (plugin: string, why: string) =>
          `the test/host/shape handler of ${plugin} failed; the hook goes on without it: ${why}`;
        expect(logs).toStrictEqual([
          skipped(A.name, "the disk is full"),
          skipped(C.name, "it ran longer than 1s"),
          skipped(
            D.name,
            `it returned a value that does not match the hook's value schema: Expected string`,
          ),
          skipped(E.name, "the handler throws before it returns an effect"),
          skipped(G.name, "it ran longer than 10s"),
        ]);
      }),
  );

  it.effect(
    "is a defect when the hook Hooks.run gets declares an onFailure other than the API its plugin was defined with, and runs no handler",
    () =>
      Effect.gen(function* () {
        const lines: Lines = [];
        const throwing = <A>(): Effect.Effect<A> => {
          throw new Error("the handler throws before it returns an effect");
        };
        const outcome = yield* driven(
          [
            entry(
              Plugin.define(A, {
                setup: () =>
                  Effect.gen(function* () {
                    yield* Hooks.on(HostApi.hooks.vet, throwing, { stage: "extend" });
                    yield* Hooks.on(HostApi.hooks.shape, throwing, { stage: "extend" });
                  }),
              }),
            ),
            entry(Plugin.define(B, { setup: checkingAppends(lines, "b") })),
            entry(Plugin.define(C, { setup: appending(lines, "c") })),
          ],
          Kernel.call(HostApi.actions.loose.name, { text: "x" }),
        );
        expect(outcome).toStrictEqual({
          _tag: "Success",
          output: [
            {
              defect:
                'test/host ran the hook test/host/vet with onFailure: "skip", but the API test/host runs with declares onFailure: "fail"',
            },
            {
              defect:
                'test/host ran the hook test/host/shape with onFailure: "fail", but the API test/host runs with declares onFailure: "skip"',
            },
          ],
        });
        expect(lines).toStrictEqual([]);
      }),
  );

  it.effect(
    "runs the calls of its handlers as children of the call it runs under, counted toward the depth of 16, while a pico/kernel/started handler's calls are roots",
    () =>
      Effect.gen(function* () {
        const calls: Array<unknown> = [];
        const asking = Effect.flatMap(Kernel.call(ChainApi.actions.whoami.name, {}), (outcome) =>
          Effect.sync(() =>
            calls.push(outcome._tag === "Success" ? outcome.output : outcome.message),
          ),
        );
        const listener = Plugin.define(A, {
          requires: [KernelApi],
          setup: () =>
            Effect.gen(function* () {
              yield* Hooks.on(HostApi.hooks.shape, (text) => Effect.as(asking, text), {
                stage: "extend",
              });
              yield* Hooks.on(KernelApi.hooks.started, () => Effect.asVoid(asking), {
                stage: "extend",
              });
            }),
        });
        yield* driven(
          [entry(chain(yield* probe)), entry(listener)],
          Effect.all([
            Kernel.call(HostApi.actions.run.name, { text: "run" }),
            Kernel.call(HostApi.actions.nest.name, { left: 14 }),
            Kernel.call(HostApi.actions.nest.name, { left: 15 }),
          ]),
        );
        const whoami = ChainApi.actions.whoami.name;
        const nest = (id: string) => ({ id, action: HostApi.actions.nest.name, by: HostApi.name });
        const nested = Array.from({ length: 15 }, (_, depth) =>
          depth === 0
            ? { id: "c3", action: HostApi.actions.nest.name, by: DriverApi.name }
            : nest(`c3${"/1".repeat(depth)}`),
        );
        expect(calls).toStrictEqual([
          { id: "c1", action: whoami, by: A.name, chain: [] },
          {
            id: "c2/1",
            action: whoami,
            by: A.name,
            chain: [{ id: "c2", action: HostApi.actions.run.name, by: DriverApi.name }],
          },
          { id: `c3${"/1".repeat(15)}`, action: whoami, by: A.name, chain: nested },
          `${whoami} would be call 17 in a chain of nested calls, past the maximum depth of 16`,
        ]);
      }),
  );
});

const checking =
  <R extends HandlerServices | Kernel | Uses<string>>(
    handler: (text: string) => Effect.Effect<string, unknown, R>,
    timeout?: Duration.Duration,
  ) =>
  () =>
    Hooks.on(HostApi.hooks.vet, handler, {
      stage: "extend",
      ...(timeout === undefined ? {} : { timeout }),
    });

const checkingAppends = (lines: Lines, name: string) =>
  checking((text) =>
    Effect.sync(() => {
      lines.push(`${name} saw ${text}`);
      return `${text} ${name}`;
    }),
  );

describe('a plugin-defined hook with onFailure: "fail"', () => {
  it.effect(
    "fails Hooks.run with HookFailed when a handler fails or throws, runs past its timeout, or returns a value the hook's schema rejects, logs it, and runs no later handler, lets an action handler turn HookFailed into its outcome, and passes each handler the value the previous one returned when every handler returns",
    () =>
      Effect.gen(function* () {
        const lines: Lines = [];
        const logs: Lines = [];
        const slow = yield* Deferred.make<void>();
        const faulty = checking((text) => {
          if (text === "fail") return Effect.fail("the disk is full");
          if (text === "throw") throw new Error("the handler throws");
          if (text === "slow")
            return Effect.andThen(Deferred.succeed(slow, undefined), Effect.never);
          if (text === "count") return Effect.succeed(2 as unknown as string);
          return Effect.sync(() => {
            lines.push(`a saw ${text}`);
            return `${text} a`;
          });
        }, Duration.seconds(2));
        const run = (action: "check" | "guard", text: string) =>
          Kernel.call(HostApi.actions[action].name, { text });
        const fiber = yield* Effect.forkChild(
          driven(
            [
              entry(Plugin.define(A, { setup: faulty })),
              entry(Plugin.define(B, { setup: checkingAppends(lines, "b") })),
            ],
            Effect.all(
              (
                [
                  ["check", "fail"],
                  ["check", "throw"],
                  ["check", "count"],
                  ["check", "slow"],
                  ["check", "x"],
                  ["guard", "fail"],
                  ["guard", "x"],
                ] as const
              ).map(([action, text]) => run(action, text)),
            ),
          ).pipe(Effect.provide(warned(logs))),
        );
        yield* Deferred.await(slow);
        yield* untilSleeps(2000);
        yield* TestClock.adjust("2 seconds");
        const hookFailed = (why: string) => ({
          _tag: "Success",
          output: {
            _tag: "HookFailed",
            hook: HostApi.hooks.vet.name,
            plugin: A.name,
            message: `the hook ${HostApi.hooks.vet.name} failed, because the handler of ${A.name} ${why}`,
          },
        });
        const failed = "failed; the details are in pico's log";
        const mismatched =
          "returned a value that does not match the hook's value schema: Expected string";
        expect(yield* Fiber.join(fiber)).toStrictEqual([
          hookFailed(failed),
          hookFailed(failed),
          hookFailed(mismatched),
          hookFailed("ran longer than 2s"),
          { _tag: "Success", output: { value: "x a b" } },
          {
            _tag: "Failure",
            code: "failed",
            message: `the hook ${HostApi.hooks.vet.name} failed, because the handler of ${A.name} ${failed}`,
          },
          { _tag: "Success", output: "x a b" },
        ]);
        expect(lines).toStrictEqual(["a saw x", "b saw x a", "a saw x", "b saw x a"]);
        const stopped = (why: string) =>
          `the ${HostApi.hooks.vet.name} handler of ${A.name} failed; the hook stops and fails: ${why}`;
        expect(logs).toStrictEqual([
          stopped("the disk is full"),
          stopped("the handler throws"),
          stopped(`it ${mismatched}`),
          stopped("it ran longer than 2s"),
          stopped("the disk is full"),
        ]);
      }),
  );
});

describe("the plugins option of Hooks.run", () => {
  it.effect(
    "runs only the handlers of the plugins it lists, none for an empty list, and those of every plugin for all, so a handler that would fail a fail hook does not when its plugin is not listed, and a name no plugin has changes nothing",
    () =>
      Effect.gen(function* () {
        const lines: Lines = [];
        const outcomes = yield* driven(
          [
            entry(
              Plugin.define(A, {
                setup: () =>
                  Effect.andThen(
                    appending(lines, "a")(),
                    checking(() => Effect.fail("the disk is full"))(),
                  ),
              }),
            ),
            entry(
              Plugin.define(B, {
                setup: () =>
                  Effect.andThen(appending(lines, "b")(), checkingAppends(lines, "b vets")()),
              }),
            ),
          ],
          Effect.forEach([[B.name], [], [C.name, B.name], "all", [A.name, B.name]], (plugins) =>
            Kernel.call(HostApi.actions.among.name, { text: "x", plugins }),
          ),
        );
        const failed = {
          _tag: "Failure",
          code: "failed",
          message: `the hook ${HostApi.hooks.vet.name} failed, because the handler of ${A.name} failed; the details are in pico's log`,
        };
        expect(outcomes).toStrictEqual([
          { _tag: "Success", output: ["x b", "x b vets"] },
          { _tag: "Success", output: ["x", "x"] },
          { _tag: "Success", output: ["x b", "x b vets"] },
          failed,
          failed,
        ]);
        expect(lines).toStrictEqual([
          "b saw x",
          "b vets saw x",
          "b saw x",
          "b vets saw x",
          "a saw x",
          "b saw x a",
          "a saw x",
          "b saw x a",
        ]);
      }),
  );
});
