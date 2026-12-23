import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import type * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import {
  type ActionFailed,
  Actions,
  CallId,
  Decision,
  Kernel,
  KernelApi,
  Plugin,
} from "@usepico/kernel-api";
import { settle } from "../../test/boot.ts";
import { DriverApi } from "../../test/drive.ts";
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
} from "../../test/guard.ts";
import { entry, type Lines } from "../../test/plugins.ts";
import { work, WorkApi } from "../../test/work.ts";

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
    "denies the call with the message of a Block, runs neither a later handler nor the action, and frees the call's id, and makes Actions.call fail with the reason Denied",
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
            Effect.map(
              Effect.exit(Actions.call(ProbeApi.actions.note, { text: "rm -rf ~" })),
              reasonOf,
            ),
          ]),
        );
        expect(outcomes).toStrictEqual([
          denied("rm -rf is not allowed"),
          success("ls"),
          { Denied: "rm -rf is not allowed" },
        ]);
        expect(lines).toStrictEqual(["b saw ls", "noted ls"]);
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
        const guarded = probe(lines, onActionCall(seen("probe"))());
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
    "drops the keys whose value is undefined from the input, as JSON does, at every depth and before any handler sees it, without changing the caller's input, concludes invalid, before any handler runs, a call or a subscription whose input holds a circular reference or a value JSON cannot represent, and takes a value two branches share and an input 50,000 levels deep",
    () =>
      Effect.gen(function* () {
        const seen: Array<unknown> = [];
        const watching = (value: Checked) =>
          Effect.sync(() => {
            seen.push(
              value.call.action === memo.name ? value.decision : `saw ${value.call.action}`,
            );
            return value;
          });
        const { depth, echo, memo, repeat } = ProbeApi.actions;
        const json = (input: unknown) => input as Schema.Json;
        const data: unknown = {
          kept: { gone: undefined, nested: { gone: undefined, n: 1 } },
          list: [{ gone: undefined, n: 2 }, [{ gone: undefined }]],
        };
        const circular: { [key: string]: Schema.Json } = { text: "x" };
        circular.self = circular;
        const shared = { text: "x" };
        let deep: Schema.Json = "bottom";
        for (let level = 0; level < 50_000; level += 1) deep = [deep];
        const results = yield* driven(
          [entry(probe([])), entry(Plugin.define(GuardA, { setup: onActionCall(watching) }))],
          Effect.all([
            Kernel.call(memo.name, json({ text: "x", note: undefined })),
            Kernel.call(echo.name, json({ data })),
            Kernel.call(echo.name, { data: [shared, shared] }),
            Kernel.call(depth.name, { data: deep }),
            Kernel.call(note, { text: Number.NaN }),
            Kernel.call(echo.name, json({ data: [1, undefined] })),
            Kernel.call(echo.name, json({ data: { at: new Map() } })),
            Kernel.call(echo.name, { data: circular }),
            Effect.map(
              Effect.exit(
                Stream.runCollect(Stream.unwrap(Kernel.subscribe(repeat.name, circular))),
              ),
              reasonOf,
            ),
          ]),
        );
        const invalid = (name: string, why: string) => ({
          _tag: "Failure",
          code: "invalid",
          message: `invalid input for ${name}: ${why}`,
        });
        const unrepresentable = "it holds a value JSON cannot represent, such as NaN or Infinity";
        const loop = "it holds a circular reference, which JSON cannot represent";
        expect(results).toStrictEqual([
          success(["text"]),
          success({ kept: { nested: { n: 1 } }, list: [{ n: 2 }, [{}]] }),
          success([shared, shared]),
          success(50_000),
          invalid(note, unrepresentable),
          invalid(echo.name, unrepresentable),
          invalid(echo.name, unrepresentable),
          invalid(echo.name, loop),
          { Invalid: `invalid input for ${repeat.name}: ${loop}` },
        ]);
        expect(seen).toStrictEqual([
          Decision.continue({ text: "x" }),
          `saw ${echo.name}`,
          `saw ${echo.name}`,
          `saw ${depth.name}`,
        ]);
        expect(data).toHaveProperty(["kept", "gone"]);
      }),
  );
});
