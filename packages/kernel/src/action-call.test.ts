import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import type * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import {
  type ActionFailed,
  Actions,
  CallId,
  Decision,
  Kernel,
  KernelApi,
  type Outcome,
  Plugin,
} from "@usepico/kernel-api";
import { booted, settle } from "../test/boot.ts";
import { chain, ChainApi, probe as chainProbe } from "../test/chain.ts";
import { DriverApi, forkOnStart, outcomeOf } from "../test/drive.ts";
import {
  type Checked,
  driven,
  GuardA,
  GuardB,
  onActionCall,
  onNote,
  probe,
  ProbeApi,
  type Spawned,
  textOf,
} from "../test/guard.ts";
import { entry, type Lines } from "../test/plugins.ts";
import { work, WorkApi } from "../test/work.ts";

const note = ProbeApi.actions.note.name;
const success = (output: unknown) => ({ _tag: "Success", output });
const denied = (message: string) => ({ _tag: "Failure", code: "denied", message });
const notRun = (plugin: string, why: string) =>
  denied(`${note} did not run, because the pico/kernel/action-call handler of ${plugin} ${why}`);

const reasonOf = (exit: Exit.Exit<unknown, ActionFailed>) =>
  Exit.isSuccess(exit)
    ? exit.value
    : Option.match(Cause.findErrorOption(exit.cause), {
        onNone: () => "no failure",
        onSome: ({ reason }) => ({ [reason._tag]: reason.message }),
      });

const waiting = Effect.gen(function* () {
  const lines: Lines = [];
  const spawned: Spawned = {
    entered: yield* Deferred.make<void>(),
    child: yield* Deferred.make<Outcome>(),
  };
  const guard = onNote((value, text) =>
    text === "wait"
      ? Effect.andThen(Deferred.succeed(spawned.entered, undefined), Effect.never).pipe(
          Effect.onInterrupt(() => Effect.sync(() => lines.push("guard interrupted"))),
        )
      : Effect.succeed(value),
  );
  const plugins = [
    entry(probe(lines, spawned)),
    entry(Plugin.define(GuardA, { setup: onActionCall(guard) })),
  ];
  return { lines, spawned, plugins };
});

describe("pico/kernel/action-call", () => {
  it.effect(
    "passes the input of each Continue to the next handler and to the action, and ignores changes to the call",
    () =>
      Effect.gen(function* () {
        const lines: Lines = [];
        const seen = (name: string) => (value: Checked, text: string) =>
          Effect.sync(() => {
            lines.push(`${name} saw ${value.call.id} ${value.call.action} ${text}`);
            return {
              call: { ...value.call, id: CallId.make("forged"), action: WorkApi.actions.fail.name },
              decision: Decision.continue({ text: `${text} ${name}` }),
            };
          });
        const outcome = yield* driven(
          [
            entry(probe(lines)),
            entry(Plugin.define(GuardB, { setup: onActionCall(onNote(seen("b"))) })),
            entry(Plugin.define(GuardA, { setup: onActionCall(onNote(seen("a"))) })),
          ],
          Kernel.call(note, { text: "hi" }),
        );
        expect(outcome).toStrictEqual(success("hi a b"));
        expect(lines).toStrictEqual([
          "a saw c1 test/probe/note hi",
          "b saw c1 test/probe/note hi a",
          "noted hi a b",
        ]);
      }),
  );

  it.effect(
    "denies the call with the message of a Block, runs neither a later handler nor the action, and frees the call's id",
    () =>
      Effect.gen(function* () {
        const lines: Lines = [];
        const blocking = onNote((value, text) =>
          Effect.succeed(
            text.includes("rm -rf")
              ? { call: value.call, decision: Decision.block("rm -rf is not allowed") }
              : value,
          ),
        );
        const later = onActionCall((value) =>
          Effect.as(
            Effect.sync(() => {
              if (value.call.action === note)
                lines.push(`b saw ${textOf(value) ?? value.decision._tag}`);
            }),
            value,
          ),
        );
        const outcomes = yield* driven(
          [
            entry(probe(lines)),
            entry(Plugin.define(GuardA, { setup: onActionCall(blocking) })),
            entry(Plugin.define(GuardB, { setup: later })),
          ],
          Effect.all([
            Kernel.call(note, { text: "rm -rf /" }, { id: CallId.make("mine") }),
            Kernel.call(note, { text: "ls" }, { id: CallId.make("mine") }),
          ]),
        );
        expect(outcomes).toStrictEqual([denied("rm -rf is not allowed"), success("ls")]);
        expect(lines).toStrictEqual(["b saw ls", "noted ls"]);
      }),
  );

  it.effect("makes Actions.call fail with the reason Denied when the call is denied", () =>
    Effect.gen(function* () {
      const blocking = onNote((value) =>
        Effect.succeed({ call: value.call, decision: Decision.block("notes are closed") }),
      );
      const exit = yield* driven(
        [entry(probe([])), entry(Plugin.define(GuardA, { setup: onActionCall(blocking) }))],
        Effect.map(Effect.exit(Actions.call(ProbeApi.actions.note, { text: "hi" })), reasonOf),
      );
      expect(exit).toStrictEqual({ Denied: "notes are closed" });
    }),
  );

  it.effect(
    "skips the handlers of the plugin that made the call, and runs those of other plugins",
    () =>
      Effect.gen(function* () {
        const lines: Lines = [];
        const seen = (name: string) => (value: Checked) =>
          Effect.as(
            Effect.sync(() => lines.push(`${name} saw ${value.call.action} by ${value.call.by}`)),
            value,
          );
        const guarded = probe(lines, undefined, onActionCall(seen("probe"))());
        const outcome = yield* driven(
          [entry(guarded), entry(Plugin.define(GuardA, { setup: onActionCall(seen("a")) }))],
          Kernel.call(ProbeApi.actions.relay.name, { text: "hi" }),
        );
        expect(outcome).toStrictEqual(success(success("hi")));
        expect(lines).toStrictEqual([
          "a saw test/probe/relay by test/driver",
          "probe saw test/probe/relay by test/driver",
          "a saw test/probe/note by test/probe",
          "noted hi",
        ]);
      }),
  );

  it.effect(
    "denies the call when a handler fails, throws, runs past its timeout, or returns a value that does not match the hook's schema, never runs the action, and frees the call's id",
    () =>
      Effect.gen(function* () {
        const lines: Lines = [];
        const faulty = onNote((value, text) => {
          if (text === "fail") return Effect.fail("the rule file is missing");
          if (text === "throw") throw new Error("the rule file is unreadable");
          if (text === "slow") return Effect.never;
          if (text === "nan")
            return Effect.succeed({ call: value.call, decision: Decision.continue(Number.NaN) });
          return Effect.succeed(value);
        });
        const fiber = yield* Effect.forkChild(
          driven(
            [entry(probe(lines)), entry(Plugin.define(GuardA, { setup: onActionCall(faulty) }))],
            Effect.flatMap(
              Effect.all(
                ["fail", "throw", "nan", "slow"].map((text) =>
                  Kernel.call(note, { text }, { id: CallId.make(text) }),
                ),
                { concurrency: "unbounded" },
              ),
              (outcomes) =>
                Effect.map(
                  Effect.forEach(["fail", "throw", "nan", "slow"], (id) =>
                    Kernel.call(note, { text: "ok" }, { id: CallId.make(id) }),
                  ),
                  (again) => [...outcomes, ...again],
                ),
            ),
          ),
        );
        yield* settle;
        yield* TestClock.adjust("9999 millis");
        yield* settle;
        expect(fiber.pollUnsafe()).toBeUndefined();
        yield* TestClock.adjust("1 milli");
        const failed = "failed; the details are in pico's log";
        expect(yield* Fiber.join(fiber)).toStrictEqual([
          notRun("test/guard-a", failed),
          notRun("test/guard-a", failed),
          notRun(
            "test/guard-a",
            `returned a value that does not match the hook's value schema: Expected JSON value at ["decision"]["input"]`,
          ),
          notRun("test/guard-a", "ran longer than 10s"),
          ...Array.from({ length: 4 }, () => success("ok")),
        ]);
        expect(lines).toStrictEqual(Array.from({ length: 4 }, () => "noted ok"));
      }),
  );

  it.effect(
    "runs the calls of a handler as children of the checked call's parent, or as roots when the checked call is a root",
    () =>
      Effect.gen(function* () {
        const calls: Array<unknown> = [];
        const deepest = (value: Checked) =>
          value.call.action === WorkApi.actions.nest.name && value.call.chain.length === 15;
        const asking = (value: Checked) =>
          value.call.action === note || deepest(value)
            ? Effect.as(
                Effect.flatMap(
                  Kernel.call(WorkApi.actions.echo.name, { text: value.call.id }),
                  (outcome) => Effect.sync(() => calls.push(outcome)),
                ),
                value,
              )
            : Effect.succeed(value);
        const whoami = onActionCall((value: Checked) =>
          value.call.action === WorkApi.actions.echo.name
            ? Effect.as(
                Effect.sync(() =>
                  calls.push(
                    value.call.chain.length > 1
                      ? `${value.call.id} at depth ${value.call.chain.length + 1}`
                      : success(value.call),
                  ),
                ),
                value,
              )
            : Effect.succeed(value),
        );
        yield* driven(
          [
            entry(probe([])),
            entry(work([])),
            entry(Plugin.define(GuardA, { requires: [KernelApi], setup: onActionCall(asking) })),
            entry(Plugin.define(GuardB, { setup: whoami })),
          ],
          Effect.all([
            Kernel.call(note, { text: "root" }),
            Kernel.call(ProbeApi.actions.relay.name, { text: "child" }),
            Kernel.call(WorkApi.actions.nest.name, { left: 15 }),
          ]),
        );
        const relay = { id: "c3", action: ProbeApi.actions.relay.name, by: DriverApi.name };
        expect(calls).toStrictEqual([
          success({ id: "c2", action: WorkApi.actions.echo.name, by: GuardA.name, chain: [] }),
          success({ text: "c1" }),
          success({
            id: "c3/2",
            action: WorkApi.actions.echo.name,
            by: GuardA.name,
            chain: [relay],
          }),
          success({ text: "c3/1" }),
          `c4${"/1".repeat(14)}/2 at depth 16`,
          success({ text: `c4${"/1".repeat(15)}` }),
        ]);
      }),
  );

  it.effect("interrupts a call a handler started once the checked call's parent ends", () =>
    Effect.gen(function* () {
      const seen = yield* chainProbe;
      const held = yield* Deferred.make<Outcome>();
      const holding = onNote((value) =>
        Effect.as(
          Effect.andThen(
            Effect.forkDetach(
              Effect.flatMap(Kernel.call(ChainApi.actions.hold.name, {}), (outcome) =>
                Deferred.succeed(held, outcome),
              ),
            ),
            Deferred.await(seen.started),
          ),
          value,
        ),
      );
      yield* driven(
        [
          entry(probe([])),
          entry(chain(seen)),
          entry(Plugin.define(GuardA, { requires: [KernelApi], setup: onActionCall(holding) })),
        ],
        Kernel.call(ProbeApi.actions.relay.name, { text: "hi" }),
      );
      expect(yield* Deferred.await(held)).toStrictEqual({
        _tag: "Failure",
        code: "interrupted",
        message:
          "test/chain/hold was interrupted before it finished, because the call c1 it ran under ended",
      });
    }),
  );

  it.effect(
    "runs for a subscription: a Block or a failing handler fails the stream with Denied, and a changed input reaches the handler",
    () =>
      Effect.gen(function* () {
        const shouting = (value: Checked) => {
          const text = textOf(value);
          if (value.call.action !== ProbeApi.actions.repeat.name || text === undefined)
            return Effect.succeed(value);
          if (text === "boom") throw new Error("the rule file is unreadable");
          return Effect.succeed({
            call: value.call,
            decision:
              text === "no"
                ? Decision.block("no repeats")
                : Decision.continue({ text: text.toUpperCase() }),
          });
        };
        const repeat = ProbeApi.actions.repeat;
        const collected = <R>(stream: Stream.Stream<unknown, ActionFailed, R>) =>
          Effect.map(Effect.exit(Stream.runCollect(stream)), reasonOf);
        const results = yield* driven(
          [entry(probe([])), entry(Plugin.define(GuardA, { setup: onActionCall(shouting) }))],
          Effect.all([
            collected(Stream.unwrap(Kernel.subscribe(repeat.name, { text: "hi" }))),
            collected(Stream.unwrap(Kernel.subscribe(repeat.name, { text: "no" }))),
            collected(Stream.unwrap(Actions.subscribe(repeat, { text: "no" }))),
            collected(Stream.unwrap(Kernel.subscribe(repeat.name, { text: "boom" }))),
          ]),
        );
        expect(results).toStrictEqual([
          ["HI", "HI"],
          { Denied: "no repeats" },
          { Denied: "no repeats" },
          {
            Denied: `${repeat.name} did not run, because the pico/kernel/action-call handler of ${GuardA.name} failed; the details are in pico's log`,
          },
        ]);
      }),
  );

  it.effect(
    "concludes a call interrupted without running it when its parent ends while a handler runs",
    () =>
      Effect.gen(function* () {
        const { lines, spawned, plugins } = yield* waiting;
        const outcome = yield* driven(plugins, Kernel.call(ProbeApi.actions.spawn.name, {}));
        expect(outcome).toStrictEqual(success("spawned"));
        expect(yield* Deferred.await(spawned.child)).toStrictEqual({
          _tag: "Failure",
          code: "interrupted",
          message: `${note} did not run, because the call c1 it was made under ended`,
        });
        expect(lines).toStrictEqual(["guard interrupted"]);
      }),
  );

  it.effect(
    "concludes a call interrupted without running it when shutdown starts while a handler runs",
    () =>
      Effect.gen(function* () {
        const { lines, spawned, plugins } = yield* waiting;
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
        yield* Scope.provide(booted([...plugins, entry(driver)]), scope);
        yield* Deferred.await(spawned.entered);
        const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void));
        yield* settle;
        expect(yield* outcomeOf(done)).toStrictEqual({
          _tag: "Failure",
          code: "interrupted",
          message: `${note} did not run, because pico is shutting down`,
        });
        yield* Fiber.join(closing);
        expect(lines).toStrictEqual(["guard interrupted"]);
      }),
  );

  it.effect(
    "denies the call when a handler writes to the call, which stays intact for the later handlers and the registry",
    () =>
      Effect.gen(function* () {
        const writing = onNote((value, text) =>
          Effect.sync(() => {
            const [frame] = value.call.chain;
            if (text === "by") {
              (value.call as { by: string }).by = GuardB.name;
              (value.call as { id: string }).id = "forged";
            }
            if (text === "chain" && frame !== undefined)
              (value.call.chain as Array<typeof frame>).push(frame);
            if (text === "frame" && frame !== undefined) (frame as { id: string }).id = "forged";
            return value;
          }),
        );
        const onlyLs = onNote((value, text) =>
          Effect.succeed(
            text === "ls" ? value : { call: value.call, decision: Decision.block("only ls") },
          ),
        );
        const mine = { id: CallId.make("mine") };
        const relay = ProbeApi.actions.relay.name;
        const outcomes = yield* driven(
          [
            entry(probe([])),
            entry(Plugin.define(GuardA, { setup: onActionCall(writing) })),
            entry(Plugin.define(GuardB, { setup: onActionCall(onlyLs) })),
          ],
          Effect.all([
            Kernel.call(note, { text: "by" }, mine),
            Kernel.call(note, { text: "ls" }, mine),
            Kernel.call(relay, { text: "chain" }),
            Kernel.call(relay, { text: "frame" }),
          ]),
        );
        const failed = notRun(GuardA.name, "failed; the details are in pico's log");
        expect(outcomes).toStrictEqual([failed, success("ls"), success(failed), success(failed)]);
      }),
  );

  it.effect(
    "drops the keys whose value is undefined from the input, as JSON does, before any handler sees it",
    () =>
      Effect.gen(function* () {
        const seen: Array<unknown> = [];
        const watching = (value: Checked) =>
          Effect.sync(() => {
            if (value.call.action === ProbeApi.actions.memo.name) seen.push(value.decision);
            return value;
          });
        const input: unknown = { text: "x", note: undefined };
        const memo = Kernel.call(ProbeApi.actions.memo.name, input as Schema.Json);
        const bare = yield* driven([entry(probe([]))], memo);
        const guarded = yield* driven(
          [entry(probe([])), entry(Plugin.define(GuardA, { setup: onActionCall(watching) }))],
          memo,
        );
        expect([bare, guarded]).toStrictEqual([success(["text"]), success(["text"])]);
        expect(seen).toStrictEqual([Decision.continue({ text: "x" })]);
      }),
  );

  it.effect(
    "concludes invalid, before any handler runs, a call whose input JSON cannot represent",
    () =>
      Effect.gen(function* () {
        const lines: Lines = [];
        const seen = (value: Checked) =>
          Effect.as(
            Effect.sync(() => lines.push(`saw ${value.call.action}`)),
            value,
          );
        const outcome = yield* driven(
          [entry(probe(lines)), entry(Plugin.define(GuardA, { setup: onActionCall(seen) }))],
          Kernel.call(note, { text: Number.NaN }),
        );
        expect(outcome).toStrictEqual({
          _tag: "Failure",
          code: "invalid",
          message: `invalid input for ${note}: it holds a value JSON cannot represent, such as NaN or Infinity`,
        });
        expect(lines).toStrictEqual([]);
      }),
  );

  it.effect(
    "concludes invalid a call or a subscription whose input holds a circular reference, and takes a value two branches share",
    () =>
      Effect.gen(function* () {
        const { echo, repeat } = ProbeApi.actions;
        const circular: { [key: string]: Schema.Json } = { text: "x" };
        circular.self = circular;
        const shared = { text: "x" };
        const results = yield* driven(
          [entry(probe([]))],
          Effect.all([
            Kernel.call(echo.name, { data: circular }),
            Effect.map(
              Effect.exit(
                Stream.runCollect(Stream.unwrap(Kernel.subscribe(repeat.name, circular))),
              ),
              reasonOf,
            ),
            Kernel.call(echo.name, { data: [shared, shared] }),
          ]),
        );
        const why = "it holds a circular reference, which JSON cannot represent";
        expect(results).toStrictEqual([
          { _tag: "Failure", code: "invalid", message: `invalid input for ${echo.name}: ${why}` },
          { Invalid: `invalid input for ${repeat.name}: ${why}` },
          success([shared, shared]),
        ]);
      }),
  );

  it.effect("takes an input 50,000 levels deep", () =>
    Effect.gen(function* () {
      let data: Schema.Json = "bottom";
      for (let level = 0; level < 50_000; level += 1) data = [data];
      const outcome = yield* driven(
        [entry(probe([]))],
        Kernel.call(ProbeApi.actions.depth.name, { data }),
      );
      expect(outcome).toStrictEqual(success(50_000));
    }),
  );

  it.effect(
    "drops the keys whose value is undefined at every depth without changing the caller's input, and concludes invalid an input with undefined in an array or a value that is not plain JSON",
    () =>
      Effect.gen(function* () {
        const echo = ProbeApi.actions.echo.name;
        const data: unknown = {
          kept: { gone: undefined, nested: { gone: undefined, n: 1 } },
          list: [{ gone: undefined, n: 2 }, [{ gone: undefined }]],
        };
        const outcomes = yield* driven(
          [entry(probe([]))],
          Effect.all([
            Kernel.call(echo, { data } as { data: Schema.Json }),
            Kernel.call(echo, { data: [1, undefined] } as unknown as Schema.Json),
            Kernel.call(echo, { data: { at: new Map() } } as unknown as Schema.Json),
          ]),
        );
        const unrepresentable = {
          _tag: "Failure",
          code: "invalid",
          message: `invalid input for ${echo}: it holds a value JSON cannot represent, such as NaN or Infinity`,
        };
        expect(outcomes).toStrictEqual([
          success({ kept: { nested: { n: 1 } }, list: [{ n: 2 }, [{}]] }),
          unrepresentable,
          unrepresentable,
        ]);
        expect(data).toHaveProperty(["kept", "gone"]);
      }),
  );
});
