import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";
import { Action, CallId, Kernel, KernelApi, type Outcome, Plugin } from "@usepico/kernel-api";
import { booted, settle } from "../../test/boot.ts";
import { chain, ChainApi, probe } from "../../test/chain.ts";
import { DriverApi, drive, forkOnStart, outcomeOf } from "../../test/drive.ts";
import { gate, gated, gatedInHandler, stubbornlyGated } from "../../test/gate.ts";
import { entry, type Lines } from "../../test/plugins.ts";
import { work, WorkApi } from "../../test/work.ts";

const success = (output: unknown) => ({ _tag: "Success", output });
const invalid = (message: string) => ({ _tag: "Failure", code: "invalid", message });
const interrupted = (message: string) => ({ _tag: "Failure", code: "interrupted", message });
const by = (action: string, plugin: string) => ({ action: `test/chain/${action}`, by: plugin });

describe("the call chain", () => {
  it.effect(
    "gives a call the caller's id, or else a root the kernel's next one and a call made in a handler's fiber <parent id>/<n>, and a child the chain outermost first",
    () =>
      Effect.gen(function* () {
        const done = yield* Deferred.make<ReadonlyArray<Outcome>>();
        const driver = Plugin.define(DriverApi, {
          requires: [KernelApi],
          setup: forkOnStart(
            Effect.flatMap(
              Effect.all([
                Kernel.call(ChainApi.actions.whoami.name, {}),
                Kernel.call(ChainApi.actions.whoami.name, {}, { id: CallId.make("r7") }),
                Kernel.call(ChainApi.actions.relay.name, {}, { id: CallId.make("r8") }),
              ]),
              (outcomes) => Deferred.succeed(done, outcomes),
            ),
          ),
        });
        const relay = { id: "r8", ...by("relay", "test/driver") };
        expect(yield* drive([entry(chain(yield* probe)), entry(driver)], done)).toStrictEqual([
          success({ id: "c1", ...by("whoami", "test/driver"), chain: [] }),
          success({ id: "r7", ...by("whoami", "test/driver"), chain: [] }),
          success([
            success({ id: "r8/1", ...by("whoami", "test/chain"), chain: [relay] }),
            success({ id: "mine", ...by("whoami", "test/chain"), chain: [relay] }),
            success({ id: "r8/2", ...by("whoami", "test/chain"), chain: [relay] }),
          ]),
        ]);
      }),
  );

  it.effect("runs a chain 16 calls deep, and concludes the 17th call invalid", () =>
    Effect.gen(function* () {
      const lines: Lines = [];
      const done = yield* Deferred.make<ReadonlyArray<Outcome>>();
      const nest = WorkApi.actions.nest.name;
      const driver = Plugin.define(DriverApi, {
        requires: [KernelApi],
        setup: forkOnStart(
          Effect.flatMap(
            Effect.all([Kernel.call(nest, { left: 15 }), Kernel.call(nest, { left: 16 })]),
            (outcomes) => Deferred.succeed(done, outcomes),
          ),
        ),
      });
      const tooDeep =
        "test/work/nest would be call 17 in a chain of nested calls, past the maximum depth of 16";
      expect(yield* drive([entry(work(lines)), entry(driver)], done)).toStrictEqual([
        success("reached 16"),
        { _tag: "Failure", code: "failed", message: tooDeep },
      ]);
      expect(lines[0]).toBe(`call 17: invalid: ${tooDeep}`);
    }),
  );

  it.effect(
    "joins a call made with under from another fiber, and concludes invalid a call under a call that has ended, given with under or inherited from the handler's fiber",
    () =>
      Effect.gen(function* () {
        const seen = yield* probe;
        const spawned = yield* Deferred.make<Outcome>();
        const driver = Plugin.define(DriverApi, {
          requires: [KernelApi],
          setup: forkOnStart(
            Effect.flatMap(Kernel.call(ChainApi.actions.spawn.name, {}), (outcome) =>
              Effect.andThen(
                Deferred.succeed(spawned, outcome),
                Deferred.succeed(seen.ended, undefined),
              ),
            ),
          ),
        });
        const ended = invalid(
          "test/chain/whoami cannot run under the call c1, because that call has ended",
        );
        expect(yield* drive([entry(chain(seen)), entry(driver)], seen.late)).toStrictEqual([
          ended,
          ended,
        ]);
        expect(yield* Deferred.await(spawned)).toStrictEqual(
          success(
            success({
              id: "c1/1",
              ...by("whoami", "test/chain"),
              chain: [{ id: "c1", ...by("spawn", "test/driver") }],
            }),
          ),
        );
      }),
  );

  it.effect(
    "concludes invalid a call under a copy of a running call's Call, equal field for field, and joins a call under the Call itself",
    () =>
      Effect.gen(function* () {
        const done = yield* Deferred.make<Outcome>();
        const driver = Plugin.define(DriverApi, {
          requires: [KernelApi],
          setup: forkOnStart(
            Effect.flatMap(Kernel.call(ChainApi.actions.mimic.name, {}), (outcome) =>
              Deferred.succeed(done, outcome),
            ),
          ),
        });
        expect(yield* drive([entry(chain(yield* probe)), entry(driver)], done)).toStrictEqual(
          success([
            invalid(
              "test/chain/whoami cannot run under the call c1: under must be the Call value the kernel handed to that call's handler, not a copy of it",
            ),
            success({
              id: "c1/1",
              ...by("whoami", "test/chain"),
              chain: [{ id: "c1", ...by("mimic", "test/driver") }],
            }),
          ]),
        );
      }),
  );

  it.effect(
    "concludes invalid a call under another plugin's call, and a root or a child whose id a call that has not ended holds",
    () =>
      Effect.gen(function* () {
        const seen = yield* probe;
        const done = yield* Deferred.make<ReadonlyArray<Outcome>>();
        const driver = Plugin.define(DriverApi, {
          requires: [KernelApi],
          setup: forkOnStart(
            Effect.gen(function* () {
              yield* Effect.forkChild(
                Kernel.call(ChainApi.actions.lend.name, {}, { id: CallId.make("r1") }),
              );
              const lent = yield* Deferred.await(seen.lent);
              yield* Deferred.succeed(
                done,
                yield* Effect.all([
                  Kernel.call(ChainApi.actions.whoami.name, {}, { under: lent }),
                  Kernel.call(ChainApi.actions.whoami.name, {}, { id: CallId.make("r1") }),
                  Kernel.call(ChainApi.actions.whoami.name, {}, { id: CallId.make("r2") }),
                  Kernel.call(ChainApi.actions.relay.name, {}, { id: CallId.make("mine") }),
                ]),
              );
            }),
          ),
        });
        const mine = { id: "mine", ...by("relay", "test/driver") };
        expect(yield* drive([entry(chain(seen)), entry(driver)], done)).toStrictEqual([
          invalid(
            "test/chain/whoami cannot run under the call r1, because that call is of test/chain/lend, an action of test/chain, and test/driver can only call under a call of its own actions",
          ),
          invalid(
            "the call id r1 is taken by a call that has not ended; give the call another id or leave the id out",
          ),
          success({ id: "r2", ...by("whoami", "test/driver"), chain: [] }),
          success([
            success({ id: "mine/1", ...by("whoami", "test/chain"), chain: [mine] }),
            invalid(
              "the call id mine is taken by a call that has not ended; give the call another id or leave the id out",
            ),
            success({ id: "mine/2", ...by("whoami", "test/chain"), chain: [mine] }),
          ]),
        ]);
      }),
  );

  it.effect(
    "holds a caller's id from the moment it admits the call, while the input decodes, and frees it when the input does not decode",
    () =>
      Effect.gen(function* () {
        const entered = yield* Deferred.make<void>();
        const opened = yield* Deferred.make<void>();
        const Slow = Schema.String.pipe(
          Schema.decodeTo(
            Schema.String,
            SchemaTransformation.transformEffect({
              decode: (text) =>
                Effect.as(
                  Effect.andThen(Deferred.succeed(entered, undefined), Deferred.await(opened)),
                  text,
                ),
              encode: (text) => Effect.succeed(text),
            }),
          ),
        );
        const GateApi = Plugin.api("test/gate", {
          actions: {
            take: Action.command({
              description: "Return the text, once its decoding is let through.",
              input: Schema.Struct({ text: Slow }),
              output: Schema.String,
            }),
          },
        });
        const gate = Plugin.define(GateApi, {
          setup: () => Effect.succeed({ take: { run: ({ text }) => Effect.succeed(text) } }),
        });
        const take = GateApi.actions.take.name;
        const done = yield* Deferred.make<ReadonlyArray<Outcome>>();
        const driver = Plugin.define(DriverApi, {
          requires: [KernelApi],
          setup: forkOnStart(
            Effect.gen(function* () {
              const first = yield* Effect.forkChild(
                Kernel.call(take, { text: "one" }, { id: CallId.make("r1") }),
              );
              yield* Deferred.await(entered);
              const second = yield* Effect.forkChild(
                Kernel.call(take, { text: "two" }, { id: CallId.make("r1") }),
              );
              yield* settle;
              yield* Deferred.succeed(opened, undefined);
              const both = yield* Fiber.joinAll([first, second]);
              const bad = yield* Kernel.call(take, { text: 3 }, { id: CallId.make("r2") });
              const again = yield* Kernel.call(take, { text: "four" }, { id: CallId.make("r2") });
              yield* Deferred.succeed(done, [...both, bad, again]);
            }),
          ),
        });
        expect(yield* drive([entry(gate), entry(driver)], done)).toStrictEqual([
          success("one"),
          invalid(
            "the call id r1 is taken by a call that has not ended; give the call another id or leave the id out",
          ),
          invalid('invalid input for test/gate/take: Expected string at ["text"]'),
          success("four"),
        ]);
      }),
  );

  it.effect(
    "concludes invalid a call under an ended call whose id a later call took, given with under or inherited from the handler's fiber",
    () =>
      Effect.gen(function* () {
        const seen = yield* probe;
        const linger = ChainApi.actions.linger.name;
        const driver = Plugin.define(DriverApi, {
          requires: [KernelApi],
          setup: forkOnStart(
            Effect.gen(function* () {
              yield* Kernel.call(linger, { hold: false }, { id: CallId.make("r1") });
              yield* Effect.forkChild(
                Kernel.call(linger, { hold: true }, { id: CallId.make("r1") }),
              );
              yield* Deferred.await(seen.started);
              yield* Deferred.succeed(seen.ended, undefined);
            }),
          ),
        });
        const ended = invalid(
          "test/chain/whoami cannot run under the call r1, because that call has ended",
        );
        expect(yield* drive([entry(chain(seen)), entry(driver)], seen.late)).toStrictEqual([
          ended,
          ended,
        ]);
      }),
  );

  it.effect(
    "ends as interrupted every child of a call that returns, in whatever fiber the child runs",
    () =>
      Effect.gen(function* () {
        const seen = yield* probe;
        const done = yield* Deferred.make<Outcome>();
        const driver = Plugin.define(DriverApi, {
          requires: [KernelApi],
          setup: forkOnStart(
            Effect.flatMap(Kernel.call(ChainApi.actions.parent.name, {}), (outcome) =>
              Deferred.succeed(done, outcome),
            ),
          ),
        });
        expect(yield* drive([entry(chain(seen)), entry(driver)], done)).toStrictEqual(
          success("returned"),
        );
        expect(yield* Deferred.await(seen.child)).toStrictEqual(
          interrupted(
            "test/chain/hold was interrupted before it finished, because the call c1 it ran under ended",
          ),
        );
        expect(seen.lines).toStrictEqual(["hold interrupted", "close test/chain"]);
      }),
  );

  it.effect(
    "ends as interrupted a child whose input still decodes when its parent ends, frees its id at once, and stops the decoding, without waiting for a decoding that ignores the interruption, and stops an action-call handler that still runs",
    () =>
      Effect.gen(function* () {
        for (const [gating, decoding] of [
          [gated, ["decode interrupted"]],
          [stubbornlyGated, []],
          [gatedInHandler, ["handler interrupted"]],
        ] as const) {
          const seen = yield* gating;
          const { GateApi, definition, guard } = gate(seen);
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
                if (seen.place === "handler") yield* Deferred.await(seen.interrupted);
                const lines = [...seen.lines];
                yield* Deferred.succeed(seen.opened, undefined);
                yield* Deferred.succeed(done, [spawned, child, again, lines]);
              }),
            ),
          });
          expect(
            yield* drive([entry(definition), entry(guard), entry(driver)], done),
          ).toStrictEqual([
            success("spawned"),
            interrupted("test/gate/take did not run, because the call c1 it was made under ended"),
            success("again"),
            decoding,
          ]);
        }
      }),
  );
});

describe("shutdown", () => {
  it.effect(
    "interrupts every call whose handler has not ended before it closes plugin scopes",
    () =>
      Effect.gen(function* () {
        const seen = yield* probe;
        const done = yield* Deferred.make<Outcome>();
        const driver = Plugin.define(DriverApi, {
          requires: [KernelApi],
          setup: forkOnStart(
            Effect.uninterruptible(
              Effect.flatMap(Kernel.call(ChainApi.actions.hold.name, {}), (outcome) =>
                Deferred.succeed(done, outcome),
              ),
            ),
          ),
        });
        yield* Effect.scoped(
          Effect.andThen(booted([entry(chain(seen)), entry(driver)]), Deferred.await(seen.started)),
        );
        expect(yield* Deferred.await(done)).toStrictEqual(
          interrupted(
            "test/chain/hold was interrupted before it finished, because pico is shutting down",
          ),
        );
        expect(seen.lines).toStrictEqual(["hold interrupted", "close test/chain"]);
      }),
  );

  it.effect(
    "ends as interrupted a call whose input still decodes, without waiting for the decoding, which it stops, and closes plugin scopes without waiting for a decoding that ignores the interruption, and stops an action-call handler that still runs",
    () =>
      Effect.gen(function* () {
        for (const [gating, decoding] of [
          [gated, ["decode interrupted"]],
          [stubbornlyGated, []],
          [gatedInHandler, ["handler interrupted"]],
        ] as const) {
          const seen = yield* gating;
          const { GateApi, definition, guard } = gate(seen);
          const closed = yield* probe;
          const done = yield* Deferred.make<Outcome>();
          const driver = Plugin.define(DriverApi, {
            requires: [KernelApi],
            setup: forkOnStart(
              Effect.uninterruptible(
                Effect.flatMap(
                  Kernel.call(GateApi.actions.take.name, { text: "wait" }),
                  (outcome) => Deferred.succeed(done, outcome),
                ),
              ),
            ),
          });
          const scope = yield* Scope.make();
          yield* Scope.provide(
            booted([entry(definition), entry(guard), entry(chain(closed)), entry(driver)]),
            scope,
          );
          yield* Deferred.await(seen.entered);
          const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void));
          yield* settle;
          expect(yield* outcomeOf(done)).toStrictEqual(
            interrupted("test/gate/take did not run, because pico is shutting down"),
          );
          expect(closed.lines).toStrictEqual(["close test/chain"]);
          if (seen.place === "handler") yield* Deferred.await(seen.interrupted);
          expect(seen.lines).toStrictEqual(decoding);
          yield* Deferred.succeed(seen.opened, undefined);
          yield* Fiber.join(closing);
        }
      }),
  );

  it.effect(
    "gives a handler that ignores the interruption 1 second, then closes plugin scopes and waits for the handler at the end, and runs no call made meanwhile",
    () =>
      Effect.gen(function* () {
        const lines: Lines = [];
        const driver = Plugin.define(DriverApi, {
          requires: [KernelApi],
          setup: forkOnStart(
            Effect.asVoid(
              Effect.forkDetach(
                Effect.gen(function* () {
                  const first = yield* Kernel.call(WorkApi.actions.stubborn.name, {});
                  const second = yield* Kernel.call(WorkApi.actions.echo.name, { text: "hi" });
                  for (const outcome of [first, second])
                    lines.push(outcome._tag === "Failure" ? outcome.message : "success");
                }),
              ),
            ),
          ),
        });
        const scope = yield* Scope.make();
        yield* Scope.provide(booted([entry(work(lines)), entry(driver)]), scope);
        yield* settle;
        const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void));
        yield* settle;
        yield* TestClock.adjust("999 millis");
        expect(lines).toStrictEqual([]);
        yield* TestClock.adjust("1 milli");
        expect(lines).toStrictEqual(["close test/work"]);
        yield* TestClock.adjust("4 seconds");
        yield* Fiber.join(closing);
        yield* settle;
        expect(lines).toStrictEqual([
          "close test/work",
          "stubborn ended",
          "test/work/stubborn was interrupted before it finished, because pico is shutting down",
          "test/work/echo did not run, because pico is shutting down",
        ]);
      }),
  );
});
