import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Action, ActionFailed, Hooks, Plugin } from "@usepico/kernel-api";
import { called, resultsIn, said } from "@usepico/pi/testing";
import { type ToolGroup, ToolsApi } from "@usepico/tools/api";
import { tempDir } from "@usepico/kernel/testing";
import {
  ask,
  kinds,
  runEnds,
  S1,
  toolResults,
  until,
  warningsInto,
  withKernel,
} from "../test/tools.ts";

const LedgerApi = Plugin.api("acme/ledger", {
  actions: {
    slow: Action.define({ description: "Append a line, then wait.", output: Schema.String }),
    next: Action.define({ description: "Append a line.", output: Schema.String }),
    still: Action.define({ description: "Say it is still running.", output: Schema.String }),
    broken: Action.define({ description: "Fail.", output: Schema.String }),
    dying: Action.define({ description: "Wait until stopped.", output: Schema.String }),
  },
});

const noResultText =
  "no result was recorded for this call, so it may have taken effect. Check before running it again.";

interface Kernel {
  readonly hangs: boolean;
  readonly group: ToolGroup["tools"][number];
  readonly dyingHangs?: boolean;
  readonly alongside?: ToolGroup["tools"][number];
}

// acme/ledger records what its actions did in lines, which outlive a kernel; slow hangs only
// while hangs is set, and dying hangs while dyingHangs is.
const ledger = (lines: Array<string>, { hangs, group, dyingHangs, alongside }: Kernel) =>
  Effect.gen(function* () {
    const hung = yield* Deferred.make<void>();
    const definition = Plugin.define(LedgerApi, {
      setup: () =>
        Effect.gen(function* () {
          yield* Hooks.on(
            ToolsApi.hooks.expose,
            (exposed) =>
              Effect.succeed({
                ...exposed,
                groups: [
                  ...exposed.groups,
                  {
                    group: "ledger",
                    description: "Odd jobs.",
                    tools: [
                      group,
                      ...(alongside === undefined ? [] : [alongside]),
                      { tool: "next", action: LedgerApi.actions.next.name, mode: "eager" },
                    ],
                  },
                ],
              }),
            { stage: "extend" },
          );
          return {
            slow: {
              run: () =>
                Effect.gen(function* () {
                  lines.push("slow");
                  if (!hangs) return "slow done";
                  yield* Deferred.succeed(hung, undefined);
                  return yield* Effect.never;
                }),
            },
            next: {
              run: () =>
                Effect.sync(() => {
                  lines.push("next");
                  return "next done";
                }),
            },
            still: { run: () => Effect.succeed("slow is still running") },
            broken: { run: () => Effect.fail(ActionFailed.failed("cannot tell")) },
            dying: {
              run: () =>
                Effect.gen(function* () {
                  if (dyingHangs !== true) return "slow finished earlier";
                  yield* Deferred.succeed(hung, undefined);
                  return yield* Effect.never;
                }),
            },
          };
        }),
    });
    return { definition, hung };
  });

const slow = (resume?: keyof typeof LedgerApi.actions): ToolGroup["tools"][number] => ({
  tool: "slow",
  action: LedgerApi.actions.slow.name,
  mode: "eager",
  ...(resume === undefined ? {} : { resume: LedgerApi.actions[resume].name }),
});

const replies = [[called("c1", "slow", {}), called("c2", "next", {})]] as const;
const viaRun = [
  [called("c1", "tool_run", { name: "slow", args: {} }), called("c2", "next", {})],
] as const;

// Stops pico during slow, then starts again once for each of the later kernels, the last of which
// the model answers.
const restarted = (
  lines: Array<string>,
  first: Array<(typeof replies)[number]>,
  kernels: ReadonlyArray<Kernel>,
) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    const [start, ...later] = kernels;
    if (start === undefined) return yield* Effect.die("no kernel");
    const one = yield* ledger(lines, start);
    yield* withKernel(
      first,
      [one.definition],
      Effect.andThen(ask("go"), Deferred.await(one.hung)),
      { dir },
    );
    const last = later.at(-1);
    for (const kernel of later.slice(0, -1)) {
      const each = yield* ledger(lines, kernel);
      yield* withKernel([], [each.definition], Deferred.await(each.hung), { dir });
    }
    const final = yield* ledger(lines, last ?? start);
    const { result, bodies } = yield* withKernel(
      [[said("ok")]],
      [final.definition],
      until(S1, runEnds(1)),
      { dir },
    );
    return { entries: result, results: resultsIn(bodies[0]) };
  }).pipe(Effect.scoped);

const first = { hangs: true } as const;

describe("a restart during a tool call", () => {
  it.effect(
    "tells the model no result was recorded for a tool without resume, and runs it once",
    () =>
      Effect.gen(function* () {
        const lines: Array<string> = [];
        const { entries, results } = yield* restarted(
          lines,
          [...replies],
          [
            { ...first, group: slow() },
            { hangs: false, group: slow() },
          ],
        );
        expect(lines).toStrictEqual(["slow", "next"]);
        expect(kinds(entries).slice(3)).toStrictEqual([
          "model-result",
          "resume",
          "tool-result",
          "tool-result",
          "model-result",
          "run-end",
        ]);
        expect(toolResults(entries)).toStrictEqual([
          { call: "c1", failed: true, text: noResultText },
          { call: "c2", failed: false, text: "next done", action: "acme/ledger/next" },
        ]);
        expect(results).toStrictEqual([
          { call: "c1", failed: true, text: noResultText },
          { call: "c2", failed: false, text: "next done" },
        ]);
        expect(entries.at(-1)?.data).toStrictEqual({ _tag: "Done" });
      }),
  );

  it.effect("answers with the action resume names, and runs the tool's own action once", () =>
    Effect.gen(function* () {
      const lines: Array<string> = [];
      const { entries } = yield* restarted(
        lines,
        [...replies],
        [
          { ...first, group: slow("still") },
          { hangs: false, group: slow("still") },
        ],
      );
      expect(lines).toStrictEqual(["slow", "next"]);
      expect(toolResults(entries)[0]).toStrictEqual({
        call: "c1",
        failed: false,
        text: "slow is still running",
        action: "acme/ledger/still",
      });
    }),
  );

  it.effect("runs the action again when resume is the action", () =>
    Effect.gen(function* () {
      const lines: Array<string> = [];
      const { entries, results } = yield* restarted(
        lines,
        [...replies],
        [
          { ...first, group: slow("slow") },
          { hangs: false, group: slow("slow") },
        ],
      );
      expect(lines).toStrictEqual(["slow", "slow", "next"]);
      expect(toolResults(entries)[0]).toMatchObject({
        call: "c1",
        failed: false,
        text: "slow done",
        action: "acme/ledger/slow",
      });
      expect(results[0]).toStrictEqual({ call: "c1", failed: false, text: "slow done" });
    }),
  );

  it.effect("uses the inner tool's resume for a call wrapped in tool_run", () =>
    Effect.gen(function* () {
      const lines: Array<string> = [];
      const { entries } = yield* restarted(
        lines,
        [...viaRun],
        [
          { ...first, group: { ...slow("still"), mode: "deferred" } },
          { hangs: false, group: { ...slow("still"), mode: "deferred" } },
        ],
      );
      expect(lines).toStrictEqual(["slow", "next"]);
      expect(toolResults(entries)[0]).toMatchObject({
        failed: false,
        text: "slow is still running",
        action: "acme/ledger/still",
      });
    }),
  );

  it.effect(
    "tells the model a failed resume action's failure in the form of any failed action",
    () =>
      Effect.gen(function* () {
        const lines: Array<string> = [];
        const { results } = yield* restarted(
          lines,
          [...replies],
          [
            { ...first, group: slow("broken") },
            { hangs: false, group: slow("broken") },
          ],
        );
        expect(results[0]).toStrictEqual({
          call: "c1",
          failed: true,
          text: "slow (acme/ledger/broken) failed: cannot tell",
        });
        expect(lines).toStrictEqual(["slow", "next"]);
      }),
  );

  it.effect("asks the resume action again when pico stops during it, and runs action once", () =>
    Effect.gen(function* () {
      const lines: Array<string> = [];
      const { entries } = yield* restarted(
        lines,
        [...replies],
        [
          { ...first, group: slow("dying") },
          { hangs: false, dyingHangs: true, group: slow("dying") },
          { hangs: false, group: slow("dying") },
        ],
      );
      expect(lines).toStrictEqual(["slow", "next"]);
      expect(kinds(entries).filter((kind) => kind === "resume")).toHaveLength(2);
      expect(toolResults(entries)[0]).toMatchObject({
        text: "slow finished earlier",
        action: "acme/ledger/dying",
      });
    }),
  );

  it.effect("warns with the resume action's name when its output lacks the outputField", () =>
    Effect.gen(function* () {
      const warnings: Array<string> = [];
      const group = { ...slow("still"), outputField: "text" };
      yield* restarted(
        [],
        [...replies],
        [
          { ...first, group },
          { hangs: false, group },
        ],
      ).pipe(Effect.provide(warningsInto(warnings)));
      expect(warnings.filter((each) => each.includes("answered no string field"))).toStrictEqual([
        "the tool slow of acme/ledger/still answered no string field text: the model reads its whole output",
      ]);
    }),
  );

  it.effect(
    "gives up asking when a resume action stops pico five times, and the run ends Done with the loop's text",
    () =>
      Effect.gen(function* () {
        const lines: Array<string> = [];
        const dying = { hangs: false, dyingHangs: true, group: slow("dying") } as const;
        const { entries, results } = yield* restarted(
          lines,
          [...replies],
          [
            { ...first, group: slow("dying") },
            dying,
            dying,
            dying,
            dying,
            { hangs: false, group: slow("dying") },
          ],
        );
        expect(lines).toStrictEqual(["slow", "next"]);
        expect(kinds(entries).filter((kind) => kind === "resume")).toHaveLength(5);
        expect(results[0]).toStrictEqual({ call: "c1", failed: true, text: noResultText });
        expect(entries.at(-1)?.data).toStrictEqual({ _tag: "Done" });
      }),
  );

  it.effect(
    "keeps the tool and warns, treating it as without resume, when resume names no action",
    () =>
      Effect.gen(function* () {
        const lines: Array<string> = [];
        const { results } = yield* restarted(
          lines,
          [...replies],
          [
            { ...first, group: { ...slow(), resume: "acme/ledger/missing" as never } },
            { hangs: false, group: { ...slow(), resume: "acme/ledger/missing" as never } },
          ],
        );
        expect(results[0]).toStrictEqual({ call: "c1", failed: true, text: noResultText });
      }),
  );

  describe("when the tool is gone from the registry after the restart", () => {
    const cases = [
      ["leaves a call to a renamed tool to the loop's text, directly", "renamed", false],
      ["leaves a call to a renamed tool to the loop's text, through tool_run", "renamed", true],
      ["leaves a call to a missing tool to the loop's text, directly", "missing", false],
      ["leaves a call to a missing tool to the loop's text, through tool_run", "missing", true],
    ] as const;
    for (const [title, gone, wrapped] of cases)
      it.effect(title, () =>
        Effect.gen(function* () {
          const lines: Array<string> = [];
          const mode = wrapped ? "deferred" : "eager";
          const other: ToolGroup["tools"][number] = {
            tool: "slow",
            action: LedgerApi.actions.still.name,
            mode,
          };
          const after: Kernel =
            gone === "missing"
              ? { hangs: false, group: { ...slow(), tool: "slower", mode } }
              : { hangs: false, group: { ...slow(), mode }, alongside: other };
          const { results } = yield* restarted(
            lines,
            [...(wrapped ? viaRun : replies)],
            [{ ...first, group: { ...slow(), mode } }, after],
          );
          expect(lines).toStrictEqual(["slow", "next"]);
          expect(results[0]).toStrictEqual({ call: "c1", failed: true, text: noResultText });
        }),
      );
  });
});
