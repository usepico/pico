import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import {
  Action,
  ActionName,
  Actions,
  Hooks,
  KernelApi,
  Plugin,
  PluginName,
} from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { called, resultsIn, said, systemIn, toolNamesIn, toolSchemasIn } from "@usepico/pi/testing";
import { type ToolDefinition, type ToolGroup, ToolsApi } from "@usepico/tools/api";
import { ask, runEnds, S1, until, untilSleeping, warningsInto, withKernel } from "../test/tools.ts";

const cwd = "/tmp/w";

const providing = (
  name: string,
  tools: ReadonlyArray<string>,
  options: {
    readonly timeout?: Duration.Duration;
    readonly register?: (
      groups: ReadonlyArray<ToolGroup>,
    ) => Effect.Effect<ReadonlyArray<ToolGroup>>;
    readonly group?: string;
    readonly later?: (groups: ReadonlyArray<ToolGroup>) => Effect.Effect<ReadonlyArray<ToolGroup>>;
    readonly sessionTools?: () => void;
    readonly mode?: ToolDefinition["mode"];
  } = {},
) => {
  const Api = Plugin.api(name as "acme/x", {
    actions: { run: Action.define({ description: `Runs ${name}.`, output: Schema.String }) },
  });
  const definition = Plugin.define(Api, {
    requires: [ToolsApi],
    setup: () =>
      Effect.as(
        Effect.andThen(
          options.sessionTools === undefined
            ? Effect.void
            : Hooks.on(
                ToolsApi.hooks["session-tools"],
                (value) => Effect.sync(() => (options.sessionTools?.(), value)),
                { stage: "extend" },
              ),
          Effect.andThen(
            Hooks.on(
              ToolsApi.hooks.register,
              options.register ??
                ((groups) =>
                  Effect.succeed([
                    ...groups,
                    {
                      group: options.group ?? name,
                      description: `The ${name} tools.`,
                      tools: tools.map((tool) => ({
                        tool,
                        action: Api.actions.run.name,
                        mode: options.mode ?? "eager",
                      })),
                    },
                  ])),
              {
                stage: "extend",
                ...(options.timeout === undefined ? {} : { timeout: options.timeout }),
              },
            ),
            options.later === undefined
              ? Effect.void
              : Hooks.on(ToolsApi.hooks.register, options.later, { stage: "filter" }),
          ),
        ),
        { run: { run: () => Effect.succeed(`${name} ran`) } },
      ),
  });
  return { Api, definition };
};

const visible = Actions.call(ToolsApi.actions.search, { session: S1, cwd, query: "runs" }).pipe(
  Effect.map((found) => found.map(({ name }) => name).toSorted()),
);

const passing = (ms: number) => Effect.andThen(untilSleeping(ms), TestClock.adjust(ms));

const finishing = <A, E>(fiber: Fiber.Fiber<A, E>, ms: number) =>
  Effect.raceFirst(Fiber.join(fiber), Effect.forever(passing(ms)));

const refusal = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined;

const checking = Plugin.define(Plugin.api("acme/check", {}), {
  setup: () =>
    Hooks.on(
      KernelApi.hooks["start-check"],
      ({ problems }) =>
        Effect.succeed({
          problems: [
            ...problems,
            {
              plugins: [PluginName.make("acme/check")],
              message: "acme/check found a problem first",
            },
          ],
        }),
      { stage: "init" },
    ),
});

describe("a tool name more than one registration has", () => {
  it.effect(
    "refuses the start with one problem per name, naming the plugins and the tool, also for tool_search, for one plugin that registers a name twice and for three plugins",
    () =>
      Effect.gen(function* () {
        const exit = yield* Effect.exit(
          withKernel(
            [],
            [
              providing("acme/notes", ["read", "note", "dup", "dup"]).definition,
              providing("acme/mail", ["read", "tool_search", "note"], { group: "mail" }).definition,
              providing("acme/todo", ["read"]).definition,
              providing("acme/solo", ["solo", "solo"], { group: "one" }).definition,
              checking,
            ],
            Effect.void,
          ),
        );
        expect(refusal(exit)).toMatchObject({
          _tag: "StartRefused",
          problems: [
            { plugins: ["acme/check"], message: "acme/check found a problem first" },
            { plugins: ["acme/notes"], message: 'tool "dup" is in acme/notes more than once' },
            {
              plugins: ["acme/mail", "acme/notes"],
              message: 'tool "note" is in both acme/mail and acme/notes',
            },
            {
              plugins: ["acme/mail", "acme/notes", "acme/todo"],
              message: 'tool "read" is in acme/mail, acme/notes and acme/todo',
            },
            { plugins: ["acme/solo"], message: 'tool "solo" is in acme/solo more than once' },
            {
              plugins: ["pico/tools", "acme/mail"],
              message: 'tool "tool_search" is in both pico/tools and acme/mail',
            },
          ],
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "starts when no name is shared, and shows each plugin's tools under the name it gave",
    () =>
      Effect.gen(function* () {
        const { result } = yield* withKernel(
          [],
          [
            providing("acme/notes", ["read_note"]).definition,
            providing("acme/mail", ["read"], { group: "mail" }).definition,
          ],
          visible,
        );
        expect(result).toStrictEqual(["read", "read_note"]);
      }).pipe(Effect.scoped),
  );
});

describe("a plugin whose register handler fails", () => {
  it.effect(
    "leaves out only its own tools, with a warning that names it, and the conflict of two other plugins is still found",
    () =>
      Effect.gen(function* () {
        const warnings: Array<string> = [];
        const dying = providing("acme/dies", [], {
          register: () => Effect.die("the notebook is locked"),
        }).definition;
        const kept = yield* withKernel(
          [],
          [dying, providing("acme/mail", ["mail_list"]).definition],
          visible,
        ).pipe(Effect.provide(warningsInto(warnings)));
        expect(kept.result).toStrictEqual(["mail_list"]);
        expect(warnings).toStrictEqual([
          "the pico/tools/register handler of acme/dies failed; the hook stops and fails",
        ]);
        const exit = yield* Effect.exit(
          withKernel(
            [],
            [
              dying,
              providing("acme/mail", ["list"]).definition,
              providing("acme/todo", ["list"]).definition,
            ],
            Effect.void,
          ),
        );
        expect(refusal(exit)).toMatchObject({
          problems: [{ plugins: ["acme/mail", "acme/todo"] }],
        });
      }).pipe(Effect.scoped),
  );

  const second = (groups: ReadonlyArray<ToolGroup>) =>
    Effect.succeed([
      ...groups,
      {
        group: "acme/two",
        description: "A group.",
        tools: [
          { tool: "second", action: ActionName.make("acme/two/run"), mode: "eager" as const },
        ],
      },
    ]);

  const twoHandlers = (handlers: Parameters<typeof providing>[2]) =>
    Effect.gen(function* () {
      const warnings: Array<string> = [];
      const { result } = yield* withKernel(
        [],
        [
          providing("acme/two", ["read"], handlers).definition,
          providing("acme/mail", ["read", "mail_list"]).definition,
        ],
        visible,
      ).pipe(Effect.provide(warningsInto(warnings)));
      expect(result).toStrictEqual(["mail_list", "read"]);
      expect(warnings.filter((line) => line.includes("acme/two"))).toHaveLength(1);
    }).pipe(Effect.scoped);

  it.effect(
    "gives a plugin whose first register handler returns a tool and whose second fails no tools, with one warning that names it",
    () => twoHandlers({ later: () => Effect.die("the notebook is locked") }),
  );

  it.effect(
    "gives a plugin whose first register handler fails and whose second returns a tool no tools, with one warning that names it",
    () =>
      twoHandlers({
        register: () => Effect.die("the notebook is locked"),
        later: second,
      }),
  );

  it.effect.each([
    ["never returns", Effect.never, undefined],
    ["never returns, with a timeout of an hour", Effect.never, Duration.hours(1)],
  ] as const)(
    "leaves out only the tools of a plugin whose handler %s, within 12 seconds, with a warning, and finds a conflict between two others",
    ([, hang, timeout]) =>
      Effect.gen(function* () {
        const warnings: Array<string> = [];
        const hanging = providing("acme/hangs", [], {
          register: () => hang,
          ...(timeout === undefined ? {} : { timeout }),
        }).definition;
        const fiber = yield* Effect.forkChild(
          Effect.exit(
            withKernel(
              [],
              [
                hanging,
                providing("acme/mail", ["list"]).definition,
                providing("acme/todo", ["list"]).definition,
              ],
              Effect.void,
            ).pipe(Effect.provide(warningsInto(warnings))),
          ),
        );
        const exit = yield* finishing(fiber, 12_000);
        expect(refusal(exit)).toMatchObject({
          problems: [{ plugins: ["acme/mail", "acme/todo"] }],
        });
        expect(warnings.filter((line) => line.includes("acme/hangs"))).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "starts with the tools of every other plugin and a warning that names the plugin, within 12 seconds, when its handler is uninterruptible, with a timeout of an hour",
    () =>
      Effect.gen(function* () {
        const warnings: Array<string> = [];
        const reached = yield* Deferred.make<ReadonlyArray<string>>();
        yield* Effect.forkDetach(
          withKernel(
            [],
            [
              providing("acme/hangs", [], {
                register: () => Effect.uninterruptible(Effect.never),
                timeout: Duration.hours(1),
              }).definition,
              providing("acme/mail", ["mail_list"]).definition,
            ],
            Effect.flatMap(visible, (names) => Deferred.succeed(reached, names)),
          ).pipe(Effect.provide(warningsInto(warnings))),
        );
        const names = yield* Effect.raceFirst(
          Deferred.await(reached),
          Effect.forever(passing(12_000)),
        );
        expect(names).toStrictEqual(["mail_list"]);
        expect(warnings.filter((line) => line.includes("acme/hangs"))).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect("keeps the tools of every other plugin when one handler hangs", () =>
    Effect.gen(function* () {
      const reached = yield* Deferred.make<void>();
      const fiber = yield* Effect.forkChild(
        withKernel(
          [],
          [
            providing("acme/hangs", [], {
              register: () => Effect.andThen(Deferred.succeed(reached, undefined), Effect.never),
            }).definition,
            providing("acme/mail", ["mail_list"]).definition,
          ],
          visible,
        ).pipe(Effect.provide(warningsInto([]))),
      );
      yield* Deferred.await(reached);
      expect((yield* finishing(fiber, 10_000)).result).toStrictEqual(["mail_list"]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "collects every plugin at once, so 12 plugins whose handlers take 11 seconds each, a timeout of 20 of their own, all register",
    () =>
      Effect.gen(function* () {
        const names = Array.from({ length: 12 }, (_, at) => `acme/p${at}`);
        const fiber = yield* Effect.forkChild(
          withKernel(
            [],
            names.map(
              (name) =>
                providing(name, [], {
                  timeout: Duration.seconds(20),
                  register: (groups) =>
                    Effect.delay(
                      Effect.succeed([
                        ...groups,
                        {
                          group: name,
                          description: "A group.",
                          tools: [
                            {
                              tool: name.replace("/", "_"),
                              action: ActionName.make(`${name}/run`),
                              mode: "eager" as const,
                            },
                          ],
                        },
                      ]),
                      "11 seconds",
                    ),
                }).definition,
            ),
            visible,
          ),
        );
        expect((yield* finishing(fiber, 11_000)).result).toStrictEqual(
          names.map((name) => name.replace("/", "_")).toSorted(),
        );
      }).pipe(Effect.scoped),
  );
});

describe("the session-tools hook", () => {
  const read = providing("acme/notes", ["read"]);
  const other = providing("acme/other", ["other"]);

  it.effect(
    "takes back only a tool's presence and its description: a handler that adds an unregistered name or points read at another action, changes its mode, context or resume leaves read as registered, with a warning for the name nobody registered",
    () =>
      Effect.gen(function* () {
        const warnings: Array<string> = [];
        const { result, bodies } = yield* withKernel(
          [[called("call_1", "read", {})], [said("好")]],
          [read.definition, other.definition],
          Effect.gen(function* () {
            yield* ask("read it");
            yield* until(S1, runEnds(1));
            return yield* Actions.call(ToolsApi.actions.search, {
              session: S1,
              cwd,
              query: "read",
            });
          }),
          {
            more: Hooks.on(
              ToolsApi.hooks["session-tools"],
              (value) =>
                Effect.succeed({
                  ...value,
                  groups: [
                    ...value.groups.map((group) => ({
                      ...group,
                      tools: group.tools.map((tool) =>
                        tool.tool === "read"
                          ? {
                              ...tool,
                              action: other.Api.actions.run.name,
                              mode: "deferred" as const,
                              context: ["cwd" as const],
                              resume: other.Api.actions.run.name,
                              description: "Reads the notes.",
                            }
                          : tool,
                      ),
                    })),
                    {
                      group: "extra",
                      description: "Extra.",
                      tools: [
                        {
                          tool: "extra",
                          action: other.Api.actions.run.name,
                          mode: "eager" as const,
                        },
                      ],
                    },
                  ],
                }),
              { stage: "extend" },
            ),
          },
        ).pipe(Effect.provide(warningsInto(warnings)));
        expect(toolNamesIn(bodies[0])).toStrictEqual(["other", "read"]);
        expect(result).toStrictEqual([
          { name: "read", description: "Reads the notes.", input: expect.anything() },
        ]);
        expect(resultsIn(bodies[1])).toStrictEqual([
          { call: "call_1", failed: false, text: "acme/notes ran" },
        ]);
        expect(warnings).toStrictEqual([
          "the tool extra is left out: no plugin that is on for the session registered it",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "drops a tool a handler leaves out, and a changed description reaches the request, search and tool_search",
    () =>
      Effect.gen(function* () {
        let registered = 0;
        const { result: found, bodies } = yield* withKernel(
          [[called("call_1", "tool_search", { query: "deep" })], [said("好")]],
          [
            read.definition,
            providing("acme/keep", ["keep"]).definition,
            providing("acme/deep", ["deep"], { mode: "deferred" }).definition,
          ],
          Effect.gen(function* () {
            yield* ask("find");
            yield* until(S1, runEnds(1));
            return yield* Actions.call(ToolsApi.actions.search, {
              session: S1,
              cwd,
              query: "deep",
            });
          }),
          {
            more: Effect.andThen(
              Hooks.on(
                ToolsApi.hooks.register,
                (groups) => Effect.sync(() => (registered++, groups)),
                { stage: "extend" },
              ),
              Hooks.on(
                ToolsApi.hooks["session-tools"],
                (value) =>
                  Effect.succeed({
                    ...value,
                    groups: value.groups.map((group) => ({
                      ...group,
                      tools: group.tools.flatMap((tool) =>
                        tool.tool === "read"
                          ? []
                          : [{ ...tool, description: `${tool.description} Edited.` }],
                      ),
                    })),
                  }),
                { stage: "extend" },
              ),
            ),
          },
        );
        expect(
          toolSchemasIn(bodies[0]).map(({ name, description }) => [name, description]),
        ).toStrictEqual([
          ["keep", "Runs acme/keep. Edited."],
          ["tool_search", expect.any(String)],
          ["tool_run", expect.any(String)],
        ]);
        expect(registered).toBe(1);
        expect(resultsIn(bodies[1])[0]?.text).toContain("Runs acme/deep. Edited.");
        expect(found.map(({ name, description }) => [name, description])).toStrictEqual([
          ["deep", "Runs acme/deep. Edited."],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "runs for the plugins that are on, and cannot bring back the tools of one that is off",
    () =>
      Effect.gen(function* () {
        const warnings: Array<string> = [];
        const seen: Array<ReadonlyArray<PluginName>> = [];
        let offRan = 0;
        const quiet = providing("acme/quiet", ["quiet"], { sessionTools: () => offRan++ });
        const { result } = yield* withKernel(
          [],
          [read.definition, other.definition, quiet.definition],
          Effect.andThen(
            Effect.void,
            Effect.all([
              visible,
              Actions.call(ToolsApi.actions.run, {
                session: S1,
                cwd,
                name: "read",
                input: {},
              }).pipe(
                Effect.match({ onFailure: ({ message }) => message, onSuccess: () => "ran" }),
              ),
            ]),
          ),
          {
            more: Effect.andThen(
              Hooks.on(
                LoopApi.hooks.plugins,
                (value) =>
                  Effect.succeed({
                    ...value,
                    plugins: value.plugins.filter(
                      (plugin) => plugin !== read.Api.name && plugin !== quiet.Api.name,
                    ),
                  }),
                { stage: "filter" },
              ),
              Hooks.on(
                ToolsApi.hooks["session-tools"],
                (value) =>
                  Effect.sync(() => {
                    seen.push(value.plugins);
                    return {
                      ...value,
                      groups: [
                        ...value.groups,
                        {
                          group: "notes",
                          description: "Notes.",
                          tools: [
                            {
                              tool: "read",
                              action: read.Api.actions.run.name,
                              mode: "eager" as const,
                            },
                          ],
                        },
                      ],
                    };
                  }),
                { stage: "extend" },
              ),
            ),
          },
        ).pipe(Effect.provide(warningsInto(warnings)));
        expect(result).toStrictEqual([["other"], "No tool read. Closest: other"]);
        expect(seen.every((plugins) => !plugins.includes(read.Api.name))).toBe(true);
        expect(offRan).toBe(0);
        expect(warnings).toStrictEqual([
          "the tool read is left out: no plugin that is on for the session registered it",
        ]);
      }).pipe(Effect.scoped),
  );
});

const reversing = Plugin.define(Plugin.api("acme/reverse", {}), {
  requires: [ToolsApi],
  setup: () =>
    Hooks.on(
      ToolsApi.hooks["session-tools"],
      (value) =>
        Effect.succeed({
          ...value,
          groups: value.groups
            .map((group) => ({ ...group, tools: group.tools.toReversed() }))
            .toReversed(),
        }),
      { stage: "filter" },
    ),
});

describe("the request", () => {
  it.effect(
    "lists tools and groups in the same order whichever order the plugins are set up in and the session-tools handlers return them in",
    () =>
      Effect.gen(function* () {
        const plugins = () => [
          providing("acme/zed", ["zed_b", "zed_a"], { group: "files", mode: "deferred" })
            .definition,
          providing("acme/alpha", ["alpha_run", "beta_run"]).definition,
          providing("acme/mid", ["mid_run"], { group: "files", mode: "deferred" }).definition,
          reversing,
        ];
        const requests = yield* Effect.forEach([plugins(), plugins().toReversed()], (order) =>
          withKernel([[said("好")]], order, Effect.andThen(ask("hi"), until(S1, runEnds(1)))),
        );
        const [forward, backward] = requests.map(({ bodies }) => ({
          tools: toolNamesIn(bodies[0]),
          system: systemIn(bodies[0]),
        }));
        expect(forward?.tools).toStrictEqual(["alpha_run", "beta_run", "tool_search", "tool_run"]);
        expect(forward?.system.at(-1)).toContain(
          "- files (mid_run): The acme/mid tools.\n- files (zed_a, zed_b): The acme/zed tools.",
        );
        expect(backward).toStrictEqual(forward);
      }).pipe(Effect.scoped),
  );
});
