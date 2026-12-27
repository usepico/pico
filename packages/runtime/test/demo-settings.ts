// Runs pico/settings-tools on a home that `bun run install:home --home <home>` built, through the
// home's own pico start, restart and stop, with a local model server in place of Anthropic that calls
// the tools a script names. Prints what the model gets back from each call.
// Usage: bun packages/runtime/test/demo-settings.ts <home> <work dir>
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { seedSettings } from "@usepico/settings/testing";
import {
  authFile,
  called,
  fakeAnthropic,
  type Reply,
  said,
  serve,
  systemIn,
  toolNamesIn,
} from "@usepico/pi/testing";
import { clientOf, created, finished, spawned, writeFile } from "./runtime-process.ts";
import { manifest } from "./user-plugins.ts";

const [home = "", work = ""] = process.argv.slice(2);
const root = work.slice(0, work.lastIndexOf("/"));

const Entries = Schema.Struct({
  entries: Schema.Array(Schema.Struct({ kind: Schema.String, data: Schema.Unknown })),
});
const Result = Schema.Struct({ failed: Schema.Boolean, text: Schema.String });

type Call = readonly [tool: string, args: Schema.Json];

const slow = (hold: string) => ({
  "package.json": manifest("@me/slow"),
  "src/index.ts": `import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { Hooks, KernelApi, Plugin } from "@usepico/kernel-api";

export default Plugin.define(Plugin.api("me/slow", {}), {
  requires: [KernelApi],
  setup: () =>
    Hooks.on(
      KernelApi.hooks["action-call"],
      (value) =>
        Effect.gen(function* () {
          if (value.call.action === "pico/settings/list")
            while (yield* Effect.promise(() => Bun.file(${JSON.stringify(hold)}).exists()))
              yield* Effect.sleep("50 millis");
          return value;
        }),
      { stage: "extend", timeout: Duration.seconds(60) },
    ),
});
`,
});

const main = Effect.gen(function* () {
  const auth = yield* authFile(`${root}/auth/agent.db`, "sk-ant-test-0123456789");
  yield* seedSettings(`${home}/data/@usepico/settings`, { "pico/pi/authFile": auth });
  const queue: Array<Reply> = [];
  const provider = fakeAnthropic((_body, at) => queue[at]);
  const env = { ANTHROPIC_BASE_URL: yield* serve(provider) };
  const pico = (command: string) =>
    Effect.gen(function* () {
      const run = yield* finished({
        runtime: [`${home}/bin/pico`],
        args: ["--home", home, command],
        root,
        env,
      });
      yield* Console.log(`$ pico ${command}  (exit ${run.code})\n${run.stdout.trimEnd()}`);
    });
  const call = (action: string, input: Schema.Json) =>
    Effect.scoped(
      Effect.flatMap(clientOf(home), (client) =>
        Effect.flatMap(client.call(action, input), (outcome) =>
          outcome._tag === "Success" ? Effect.succeed(outcome.output) : Effect.die(outcome),
        ),
      ),
    );
  const entries = (session: string) =>
    Effect.map(
      call("pico/transcript/read", { session, limit: 1000 }),
      (output) => Schema.decodeUnknownSync(Entries)(output).entries,
    );
  const until = <A>(check: Effect.Effect<A | undefined, unknown>) =>
    Effect.gen(function* () {
      for (;;) {
        const value = yield* Effect.orDie(check);
        if (value !== undefined) return value;
        yield* Effect.sleep("200 millis");
      }
    });
  const results = (session: string) =>
    Effect.map(entries(session), (all) =>
      all
        .filter(({ kind }) => kind === "tool-result")
        .map(({ data }) => Schema.decodeUnknownSync(Result)(data)),
    );
  let count = 0;
  const reading = (calls: ReadonlyArray<Call>) => {
    // The stand-in answers its nth request, so a session's script is appended where the last one ended.
    for (const [tool, args] of calls)
      queue.push([called(`c${queue.length}`, "tool_run", { name: tool, args })]);
    queue.push([said("done")]);
  };
  const shown = (
    calls: ReadonlyArray<Call>,
    got: ReadonlyArray<{ failed: boolean; text: string }>,
  ) =>
    Effect.forEach(calls, ([tool, args], at) =>
      Console.log(
        `model calls ${tool} ${JSON.stringify(args)}\nmodel reads${got[at]?.failed ? " (failed)" : ""}:\n${got[at]?.text}\n`,
      ),
    );
  // One session that makes the model call each tool in turn, then answer.
  const session = (title: string, calls: ReadonlyArray<Call>, first: ReadonlyArray<Reply> = []) =>
    Effect.gen(function* () {
      yield* Console.log(`\n# ${title}`);
      count += 1;
      const id = `01KDVDNA006WS0A7AS7VS1T4T${count}`;
      queue.push(...first);
      reading(calls);
      yield* created(home, id, work);
      yield* call("pico/loop/send", {
        session: id,
        id: `01KDVDNAZ9GMVY4WD7SY5WWXH${count}`,
        text: "go",
      });
      const got = yield* until(
        Effect.map(results(id), (all) =>
          all.length >= calls.length + first.length ? all : undefined,
        ),
      );
      yield* shown(
        [...first.map(() => ["tool_search", { query: "settings" }] as Call), ...calls],
        got,
      );
      return id;
    });
  const setting = (key: string) =>
    Effect.flatMap(call("pico/settings/get", { key }), (v) =>
      Console.log(`pico/settings/get ${key} -> ${JSON.stringify(v)}`),
    );

  yield* pico("start");
  const search: Reply = [called("s0", "tool_search", { query: "settings" })];
  const [firstCalls]: ReadonlyArray<ReadonlyArray<Call>> = [
    [
      ["settings_list", {}],
      ["settings_save", { set: { "pico/automation/retentionDays": "30 days" } }],
      ["settings_save", { set: { "pico/automation/retentionDays": 30 } }],
    ],
  ];
  yield* session(
    "1. tool_search finds the tools, the model lists, saves a wrong value, then a right one",
    firstCalls,
    [search],
  );
  yield* Console.log(
    `first request's tools: ${JSON.stringify(toolNamesIn(provider.bodies[0]))}\nfirst request's system: ${JSON.stringify(systemIn(provider.bodies[0]))}`,
  );
  yield* setting("pico/automation/retentionDays");

  yield* session("2. a setting that waits for a restart", [
    ["settings_save", { set: { "pico/workspaces/tools": true } }],
  ]);

  yield* session("3. a good value, a bad place and an unknown key: nothing is saved", [
    [
      "settings_save",
      {
        set: {
          "pico/automation/retentionDays": 45,
          "pico/automation/groups": { ci: 0 },
          "pico/nope/x": 1,
        },
      },
    ],
  ]);
  yield* setting("pico/automation/retentionDays");

  yield* session("4. reset, and nothing to save", [
    ["settings_save", { reset: ["pico/automation/retentionDays"] }],
    ["settings_save", {}],
    ["settings_save", { set: {}, reset: [] }],
  ]);
  yield* setting("pico/automation/retentionDays");

  yield* writeFile(`${home}/user/pico.toml`, '[plugins."@usepico/relay"]\nenabled = true\n');
  yield* pico("restart");
  yield* session("5. a value written from the listing alone, for each setting", [
    ["settings_list", {}],
    ["settings_save", { set: { "pico/automation/groups": { "ci-tests": 2 } } }],
    ["settings_save", { set: { "pico/automation/retentionDays": 30 } }],
    ["settings_save", { set: { "pico/pi/authFile": auth } }],
    ["settings_save", { set: { "pico/relay/url": "wss://127.0.0.1:9" } }],
    [
      "settings_save",
      {
        set: {
          "pico/titles/model": { provider: "anthropic", model: "claude-haiku-4-5", effort: "low" },
        },
      },
    ],
    ["settings_save", { set: { "pico/workspaces/tools": true } }],
  ]);

  yield* writeFile(
    `${home}/user/pico.toml`,
    '[plugins."@usepico/settings-tools"]\nenabled = false\n',
  );
  yield* pico("restart");
  yield* session("6. with pico/settings-tools off the tools are gone", [], [search]);
  yield* writeFile(`${home}/user/pico.toml`, '[plugins."@usepico/settings"]\nenabled = false\n');
  yield* pico("stop");
  const daemon = yield* spawned({ args: ["--home", home, "daemon"], root, env });
  yield* daemon.ready;
  yield* Console.log(
    `\n# 7. with pico/settings off, a daemon's report of pico/settings-tools\n${daemon
      .stdout()
      .split("\n")
      .filter((line) => line.includes("settings"))
      .join("\n")}`,
  );
  yield* daemon.signal("SIGTERM");
  yield* daemon.exited;

  yield* writeFile(`${home}/user/pico.toml`, "");
  yield* writeFile(
    `${home}/user/plugins/slow/package.json`,
    slow(`${home}/user/hold`)["package.json"],
  );
  yield* writeFile(
    `${home}/user/plugins/slow/src/index.ts`,
    slow(`${home}/user/hold`)["src/index.ts"],
  );
  yield* writeFile(`${home}/user/hold`, "");
  yield* pico("restart");
  yield* Console.log("\n# 8. pico restarts while settings_list runs");
  count += 1;
  const id = `01KDVDNA006WS0A7AS7VS1T4T${count}`;
  queue.push(
    [called(`c${queue.length}`, "tool_run", { name: "settings_list", args: {} })],
    [said("done")],
  );
  yield* created(home, id, work);
  yield* call("pico/loop/send", {
    session: id,
    id: `01KDVDNAZ9GMVY4WD7SY5WWXH${count}`,
    text: "go",
  });
  yield* Effect.sleep("3 seconds");
  yield* Console.log(
    `settings_list is running, held back by me/slow: tool results so far: ${(yield* results(id)).length}`,
  );
  yield* Effect.sync(() => Bun.spawnSync(["rm", `${home}/user/hold`]));
  yield* pico("restart");
  const got = yield* until(Effect.map(results(id), (all) => (all.length >= 1 ? all : undefined)));
  yield* Console.log(
    `model reads${got[0]?.failed ? " (failed)" : ""}:\n${got[0]?.text.split("\n").slice(0, 4).join("\n")}\n...`,
  );
  yield* pico("stop");
}).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer));

await Effect.runPromise(main);
