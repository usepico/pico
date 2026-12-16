import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import type { Enabled } from "@usepico/kernel";
import { CallId, Kernel, KernelApi, type Outcome, Plugin } from "@usepico/kernel-api";
import { booted, settle } from "../test/boot.ts";
import { chain, probe as chainProbe } from "../test/chain.ts";
import { DriverApi, drive, forkOnStart, outcomeOf } from "../test/drive.ts";
import { gate, stubbornlyGated } from "../test/gate.ts";
import {
  type Checked,
  driven,
  GuardA,
  GuardB,
  onActionCall,
  onNote,
  probe,
  ProbeApi,
  textOf,
} from "../test/guard.ts";
import { entry, type Lines } from "../test/plugins.ts";

const note = ProbeApi.actions.note.name;
const success = (output: unknown) => ({ _tag: "Success", output });
const interrupted = (message: string) => ({ _tag: "Failure", code: "interrupted", message });

const stubborn = Effect.gen(function* () {
  const lines: Lines = [];
  const entered = yield* Deferred.make<void>();
  const release = yield* Deferred.make<void>();
  const child = yield* Deferred.make<Outcome>();
  const guard = (value: Checked) =>
    textOf(value) === "wait"
      ? Effect.as(
          Effect.uninterruptible(
            Effect.andThen(
              Effect.andThen(Deferred.succeed(entered, undefined), Deferred.await(release)),
              Effect.sync(() => lines.push("guard released")),
            ),
          ),
          value,
        )
      : Effect.succeed(value);
  const plugins: ReadonlyArray<Enabled> = [
    entry(probe(lines, { entered, child })),
    entry(Plugin.define(GuardA, { setup: onActionCall(guard) })),
  ];
  return { lines, entered, release, child, plugins };
});

const interruptedEarly = <A, E>(running: Fiber.Fiber<A, E>) =>
  Effect.gen(function* () {
    const dropping = yield* Effect.forkChild(Fiber.interrupt(running));
    yield* settle;
    return { early: dropping.pollUnsafe() !== undefined, dropping };
  });

describe("a call whose caller is interrupted while an action-call handler runs", () => {
  it.effect(
    "concludes interrupted at once, without running the action or waiting for the handler, and frees its id",
    () =>
      Effect.gen(function* () {
        const { lines, entered, release, plugins } = yield* stubborn;
        const mine = { id: CallId.make("mine") };
        const result = yield* driven(
          plugins,
          Effect.gen(function* () {
            const got = yield* Deferred.make<Outcome>();
            const running = yield* Effect.forkChild(
              Effect.uninterruptible(
                Effect.flatMap(Kernel.call(note, { text: "wait" }, mine), (outcome) =>
                  Deferred.succeed(got, outcome),
                ),
              ),
            );
            yield* Deferred.await(entered);
            const { early, dropping } = yield* interruptedEarly(running);
            const outcome = yield* outcomeOf(got);
            const again = yield* Kernel.call(note, { text: "ok" }, mine);
            yield* Deferred.succeed(release, undefined);
            yield* Fiber.join(dropping);
            return [early, outcome, again];
          }),
        );
        expect(result).toStrictEqual([
          true,
          interrupted(`${note} did not run, because its caller was interrupted`),
          success("ok"),
        ]);
        expect(lines).toStrictEqual(["noted ok", "guard released"]);
      }),
  );

  it.effect(
    "stops a loop of handlers that call the checked action of each other once the outermost handler times out",
    () =>
      Effect.gen(function* () {
        const runs: Lines = [];
        const looping = (name: string) =>
          onActionCall(
            onNote((value) =>
              Effect.as(
                Effect.andThen(
                  Effect.sync(() => runs.push(name)),
                  Effect.andThen(Effect.sleep("1500 millis"), Kernel.call(note, { text: "loop" })),
                ),
                value,
              ),
            ),
            { stage: "extend", timeout: Duration.seconds(2) },
          );
        const outer = yield* Deferred.make<Outcome>();
        const driver = Plugin.define(DriverApi, {
          requires: [KernelApi],
          setup: forkOnStart(
            Effect.flatMap(Kernel.call(note, { text: "loop" }), (outcome) =>
              Deferred.succeed(outer, outcome),
            ),
          ),
        });
        const scope = yield* Scope.make();
        yield* Scope.provide(
          booted([
            entry(probe([])),
            entry(Plugin.define(GuardA, { requires: [KernelApi], setup: looping("a") })),
            entry(Plugin.define(GuardB, { requires: [KernelApi], setup: looping("b") })),
            entry(driver),
          ]),
          scope,
        );
        yield* settle;
        yield* TestClock.adjust("1500 millis");
        yield* settle;
        yield* TestClock.adjust("500 millis");
        yield* settle;
        expect(yield* outcomeOf(outer)).toStrictEqual({
          _tag: "Failure",
          code: "denied",
          message: `${note} did not run, because the pico/kernel/action-call handler of ${GuardA.name} ran longer than 2s`,
        });
        expect(runs).toStrictEqual(["a", "b"]);
        for (let second = 0; second < 60; second++) {
          yield* TestClock.adjust("1 second");
          yield* settle;
        }
        expect(runs).toStrictEqual(["a", "b"]);
        yield* Scope.close(scope, Exit.void);
      }),
  );
});

describe("a call whose parent ends or that shutdown stops before its handler runs", () => {
  it.effect(
    "concludes interrupted at once when an action-call handler that ignores the interruption runs, and frees its id",
    () =>
      Effect.gen(function* () {
        const { lines, release, child, plugins } = yield* stubborn;
        const result = yield* driven(
          plugins,
          Effect.gen(function* () {
            const spawned = yield* Kernel.call(ProbeApi.actions.spawn.name, {});
            yield* settle;
            const outcome = yield* outcomeOf(child);
            const again = yield* Kernel.call(note, { text: "ok" }, { id: CallId.make("c1/1") });
            yield* Deferred.succeed(release, undefined);
            return [spawned, outcome, again];
          }),
        );
        expect(result).toStrictEqual([
          success("spawned"),
          interrupted(`${note} did not run, because the call c1 it was made under ended`),
          success("ok"),
        ]);
        expect(lines).toStrictEqual(["noted ok", "guard released"]);
      }),
  );

  it.effect(
    "concludes interrupted at once when shutdown starts while an action-call handler that ignores the interruption runs, closes plugin scopes without waiting for it, and ends the shutdown only once it ends",
    () =>
      Effect.gen(function* () {
        const { lines, entered, release, plugins } = yield* stubborn;
        const seen = yield* chainProbe;
        const done = yield* Deferred.make<Outcome>();
        const driver = Plugin.define(DriverApi, {
          requires: [KernelApi],
          setup: forkOnStart(
            Effect.uninterruptible(
              Effect.flatMap(Kernel.call(note, { text: "wait" }), (outcome) =>
                Deferred.succeed(done, outcome),
              ),
            ),
          ),
        });
        const scope = yield* Scope.make();
        yield* Scope.provide(booted([...plugins, entry(chain(seen)), entry(driver)]), scope);
        yield* Deferred.await(entered);
        const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void));
        yield* settle;
        expect(yield* outcomeOf(done)).toStrictEqual(
          interrupted(`${note} did not run, because pico is shutting down`),
        );
        expect(seen.lines).toStrictEqual(["close test/chain"]);
        expect(closing.pollUnsafe()).toBeUndefined();
        yield* Deferred.succeed(release, undefined);
        yield* Fiber.join(closing);
        expect(lines).toStrictEqual(["guard released"]);
      }),
  );

  it.effect(
    "concludes interrupted at once when its input decodes without interruption, and frees its id",
    () =>
      Effect.gen(function* () {
        const seen = yield* stubbornlyGated;
        const { GateApi, definition } = gate(seen);
        const done = yield* Deferred.make<ReadonlyArray<unknown>>();
        const driver = Plugin.define(DriverApi, {
          requires: [KernelApi],
          setup: forkOnStart(
            Effect.gen(function* () {
              const spawned = yield* Kernel.call(GateApi.actions.spawn.name, {});
              yield* settle;
              const child = yield* outcomeOf(seen.child);
              const again = yield* Kernel.call(
                GateApi.actions.take.name,
                { text: "again" },
                { id: CallId.make("kid") },
              );
              const ended = [...seen.lines];
              yield* Deferred.succeed(seen.opened, undefined);
              yield* Deferred.succeed(done, [spawned, child, again, ended]);
            }),
          ),
        });
        expect(yield* drive([entry(definition), entry(driver)], done)).toStrictEqual([
          success("spawned"),
          interrupted("test/gate/take did not run, because the call c1 it was made under ended"),
          success("again"),
          [],
        ]);
      }),
  );

  it.effect(
    "concludes interrupted at once when shutdown starts while its input decodes without interruption, and closes plugin scopes without waiting for the decoding",
    () =>
      Effect.gen(function* () {
        const seen = yield* stubbornlyGated;
        const { GateApi, definition } = gate(seen);
        const closed = yield* chainProbe;
        const done = yield* Deferred.make<Outcome>();
        const driver = Plugin.define(DriverApi, {
          requires: [KernelApi],
          setup: forkOnStart(
            Effect.uninterruptible(
              Effect.flatMap(Kernel.call(GateApi.actions.take.name, { text: "wait" }), (outcome) =>
                Deferred.succeed(done, outcome),
              ),
            ),
          ),
        });
        const scope = yield* Scope.make();
        yield* Scope.provide(
          booted([entry(definition), entry(chain(closed)), entry(driver)]),
          scope,
        );
        yield* Deferred.await(seen.entered);
        const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void));
        yield* settle;
        expect(yield* outcomeOf(done)).toStrictEqual(
          interrupted("test/gate/take did not run, because pico is shutting down"),
        );
        expect([...closed.lines, ...seen.lines]).toStrictEqual(["close test/chain"]);
        yield* Deferred.succeed(seen.opened, undefined);
        yield* Fiber.join(closing);
      }),
  );
});

describe("a subscription whose subscriber is interrupted while an action-call handler runs", () => {
  it.effect("ends at once, without running the handler or waiting for the hook", () =>
    Effect.gen(function* () {
      const { lines, entered, release, plugins } = yield* stubborn;
      const early = yield* driven(
        plugins,
        Effect.gen(function* () {
          const running = yield* Effect.forkChild(
            Stream.runCollect(
              Stream.unwrap(Kernel.subscribe(ProbeApi.actions.repeat.name, { text: "wait" })),
            ),
          );
          yield* Deferred.await(entered);
          const { early, dropping } = yield* interruptedEarly(running);
          yield* Deferred.succeed(release, undefined);
          yield* Fiber.join(dropping);
          return early;
        }),
      );
      expect(early).toBe(true);
      expect(lines).toStrictEqual(["guard released"]);
    }),
  );
});
