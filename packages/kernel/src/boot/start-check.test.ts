import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import * as Kernel from "@usepico/kernel";
import { Hooks, KernelApi, type PluginName, Plugin } from "@usepico/kernel-api";
import { settle, statusesOf } from "../../test/boot.ts";
import { entry, type Lines, traced } from "../../test/plugins.ts";
import { warnings } from "../../test/warnings.ts";

const A = Plugin.api("test/a", {});
const B = Plugin.api("test/b", {});
const C = Plugin.api("test/c", {});

const reporting = (lines: Lines, name: PluginName, message: string | undefined) => () =>
  Effect.gen(function* () {
    yield* traced(lines, name, { started: { stage: "extend" } })();
    yield* Hooks.on(
      KernelApi.hooks["start-check"],
      ({ problems }) =>
        message === undefined
          ? Effect.die("the check crashed")
          : Effect.succeed({ problems: [...problems, { plugins: [name], message }] }),
      { stage: "extend" },
    );
  });

const refusal = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined;

describe("pico/kernel/start-check", () => {
  it.effect(
    "refuses the start with every problem in handler order, runs no started handler and cleans up every setup",
    () =>
      Effect.gen(function* () {
        const lines: Lines = [];
        const exit = yield* Effect.exit(
          statusesOf(
            [
              entry(Plugin.define(B, { setup: reporting(lines, B.name, "b is wrong") })),
              entry(Plugin.define(A, { setup: reporting(lines, A.name, "a is wrong") })),
            ],
            lines,
          ),
        );
        expect(refusal(exit)).toMatchObject({
          _tag: "StartRefused",
          problems: [
            { plugins: [A.name], message: "a is wrong" },
            { plugins: [B.name], message: "b is wrong" },
          ],
        });
        expect(
          lines.filter(
            (line) =>
              line.startsWith("started") || line.startsWith("close") || line === "step Refused",
          ),
        ).toStrictEqual(["step Refused", "close test/b", "close test/a"]);
        expect(lines).not.toContain("step Started");
      }),
  );

  it.effect(
    "starts when no handler reports a problem, also when another handler fails, and runs started once after it",
    () =>
      Effect.gen(function* () {
        const lines: Lines = [];
        const logs: Lines = [];
        const statuses = yield* statusesOf(
          [
            entry(Plugin.define(A, { setup: reporting(lines, A.name, undefined) })),
            entry(
              Plugin.define(B, { setup: traced(lines, B.name, { started: { stage: "extend" } }) }),
            ),
          ],
          lines,
        ).pipe(Effect.provide(warnings(logs)));
        expect(statuses.map(([, status]) => status._tag)).toStrictEqual(["On", "On"]);
        expect(
          lines.filter((line) => line.startsWith("step Started") || line.startsWith("started")),
        ).toStrictEqual(["step Started", "started test/a", "started test/b"]);
        expect(logs).toStrictEqual([
          "the pico/kernel/start-check handler of test/a failed; the hook goes on without it",
        ]);
      }),
  );

  it.effect("keeps the problems found before a handler that fails", () =>
    Effect.gen(function* () {
      const lines: Lines = [];
      const exit = yield* Effect.exit(
        statusesOf(
          [
            entry(Plugin.define(A, { setup: reporting(lines, A.name, "a is wrong") })),
            entry(Plugin.define(B, { setup: reporting(lines, B.name, undefined) })),
          ],
          lines,
        ).pipe(Effect.provide(warnings([]))),
      );
      expect(refusal(exit)).toMatchObject({
        _tag: "StartRefused",
        problems: [{ plugins: [A.name], message: "a is wrong" }],
      });
    }),
  );

  it.effect("keeps the problems on both sides of a handler that runs past its timeout", () =>
    Effect.gen(function* () {
      const lines: Lines = [];
      const fiber = yield* Effect.forkChild(
        statusesOf(
          [
            entry(Plugin.define(A, { setup: reporting(lines, A.name, "a is wrong") })),
            entry(
              Plugin.define(B, {
                setup: () =>
                  Hooks.on(KernelApi.hooks["start-check"], () => Effect.never, {
                    stage: "extend",
                  }),
              }),
            ),
            entry(Plugin.define(C, { setup: reporting(lines, C.name, "c is wrong") })),
          ],
          lines,
        ).pipe(Effect.provide(warnings([]))),
      );
      yield* settle;
      yield* TestClock.adjust("10 seconds");
      expect(refusal(yield* Fiber.await(fiber))).toMatchObject({
        _tag: "StartRefused",
        problems: [
          { plugins: [A.name], message: "a is wrong" },
          { plugins: [C.name], message: "c is wrong" },
        ],
      });
    }),
  );

  it.effect(
    "reports the refusal before any cleanup, with the problems of every stage, also of a plugin that is set up last",
    () =>
      Effect.gen(function* () {
        const lines: Lines = [];
        const reported: Array<ReadonlyArray<string>> = [];
        const late = (name: PluginName, message: string) => () =>
          Effect.gen(function* () {
            yield* traced(lines, name)();
            yield* Hooks.on(
              KernelApi.hooks["start-check"],
              ({ problems }) =>
                Effect.succeed({ problems: [...problems, { plugins: [name], message }] }),
              { stage: "final" },
            );
          });
        const exit = yield* Effect.exit(
          Layer.build(
            Kernel.layer({
              plugins: [
                entry(Plugin.define(C, { setup: late(C.name, "c is wrong") })),
                entry(Plugin.define(A, { setup: reporting(lines, A.name, "a is wrong") })),
              ],
              onBootStep: (step) =>
                step._tag === "Refused"
                  ? Effect.sync(() => {
                      lines.push("step Refused");
                      reported.push(step.problems.map(({ message }) => message));
                    })
                  : Effect.void,
            }),
          ).pipe(Effect.scoped),
        );
        expect(refusal(exit)).toMatchObject({ _tag: "StartRefused" });
        expect(reported).toStrictEqual([["a is wrong", "c is wrong"]]);
        expect(lines.indexOf("step Refused")).toBeLessThan(
          lines.findIndex((l) => l.startsWith("close")),
        );
      }),
  );
});
