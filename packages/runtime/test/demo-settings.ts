// Runs pico's settings on a home that `bun run install:home --home <home>` built, through the home's
// own pico start, restart and stop, with a local model server in place of Anthropic and two local
// relays that count the websockets pico holds. A client reads and saves settings through pico/server.
// Usage: bun packages/runtime/test/demo-settings.ts <home> <work dir>
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Formatter from "effect/Formatter";
import * as Schema from "effect/Schema";
import { authFile, fakeAnthropic, said, serve } from "@usepico/pi/testing";
import { clientOf, created, finished } from "./runtime-process.ts";

const [home = "", work = ""] = process.argv.slice(2);

const ModelRequest = {
  model: { provider: "anthropic", model: "claude-fable-5" },
  system: ["You are a test."],
  tools: [],
  messages: [{ role: "user", parts: [{ type: "text", text: "Hi." }] }],
} as const;

// A relay that takes every websocket and answers pings, and counts those that are open.
const stubRelay = Effect.acquireRelease(
  Effect.sync(() => {
    const seen = { opened: 0, open: 0 };
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: (request, self) =>
        self.upgrade(request) ? undefined : new Response("no", { status: 400 }),
      websocket: {
        open: () => {
          seen.opened++;
          seen.open++;
        },
        close: () => {
          seen.open--;
        },
        message: () => {},
      },
    });
    return { seen, url: `ws://127.0.0.1:${server.port}`, server };
  }),
  ({ server }) => Effect.promise(() => server.stop(true)),
);

const settingsOfUser = (size: string) => ({
  "package.json": JSON.stringify({
    name: "@me/ci",
    type: "module",
    exports: { ".": "./src/index.ts" },
  }),
  "src/index.ts": `import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Action, Actions, Plugin } from "@usepico/kernel-api";
import { Setting, SettingsApi } from "@usepico/settings/api";

const KnownApi = Plugin.api("me/known", {
  actions: {
    has: Action.define({
      description: "Whether a name is known.",
      input: Schema.Struct({ name: Schema.String }),
      output: Schema.Null,
    }),
  },
});

const text = (name: string) => ({
  key: "me/ci/" + name,
  title: name,
  description: "A text.",
  schema: Schema.String,
  default: "",
});
const who = text("who");
const dies = text("dies");
const hangs = text("hangs");
const size = {
  key: "me/ci/size",
  title: "Size",
  description: "A size.",
  schema: ${size},
  default: 20,
};

export default Plugin.define(Plugin.api("me/ci", {}), {
  requires: [SettingsApi, KnownApi],
  setup: () =>
    Effect.gen(function* () {
      for (const each of [who, dies, hangs]) yield* Setting.define(each);
      yield* Setting.define(size);
      yield* Setting.check(who, (name) =>
        Actions.call(KnownApi.actions.has, { name }).pipe(
          Effect.as(null),
          Effect.catchTag("ActionFailed", (error) => Effect.succeed(error.message)),
        ),
      );
      yield* Setting.check(dies, () => Effect.die("boom"));
      yield* Setting.check(hangs, () => Effect.never);
      return {};
    }),
});
`,
});

const knownPlugin = {
  "package.json": JSON.stringify({
    name: "@me/known",
    type: "module",
    exports: { ".": "./src/index.ts" },
  }),
  "src/index.ts": `import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Action, ActionFailed, Plugin } from "@usepico/kernel-api";

const KnownApi = Plugin.api("me/known", {
  actions: {
    has: Action.define({
      description: "Whether a name is known.",
      input: Schema.Struct({ name: Schema.String }),
      output: Schema.Null,
    }),
  },
});

export default Plugin.define(KnownApi, {
  setup: () =>
    Effect.succeed({
      has: {
        run: ({ name }: { readonly name: string }) =>
          name === "ada" ? Effect.succeed(null) : Effect.fail(ActionFailed.failed("no one is called " + name)),
      },
    }),
});
`,
};

const main = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  let failed = 0;
  const say = (text: string) => Console.log(text);
  const check = (label: string, ok: boolean) =>
    Effect.suspend(() => {
      if (!ok) failed++;
      return say(`${ok ? "PASS" : "FAIL"}  ${label}`);
    });
  const pico = (command: string) =>
    Effect.gen(function* () {
      const run = yield* finished({
        runtime: [`${home}/bin/pico`],
        args: ["--home", home, command],
        root: work,
        env: { ANTHROPIC_BASE_URL: baseUrl },
      });
      yield* say(`$ pico ${command}  (exit ${run.code})\n${run.stdout.trimEnd()}`);
      return run;
    });
  const call = (action: string, input: Schema.Json) =>
    Effect.scoped(
      Effect.flatMap(clientOf(home), (client) =>
        Effect.flatMap(client.call(action, input), (outcome) =>
          outcome._tag === "Success" ? Effect.succeed(outcome.output) : Effect.die(outcome),
        ),
      ),
    );
  const save = (set: Record<string, Schema.Json>, reset: ReadonlyArray<string> = []) =>
    call("pico/settings/save", { set, reset });
  const Row = Schema.Struct({
    key: Schema.String,
    title: Schema.String,
    schema: Schema.Json,
    default: Schema.Json,
    value: Schema.Json,
    needsRestart: Schema.Boolean,
    invalid: Schema.NullOr(Schema.String),
  });
  const list = Effect.map(call("pico/settings/list", {}), (output) =>
    Schema.decodeUnknownSync(Schema.Array(Row))(output),
  );
  const row = (key: string) => Effect.map(list, (rows) => rows.find((each) => each.key === key));
  const until = (label: string, holds: () => boolean) =>
    Effect.gen(function* () {
      for (let tries = 0; tries < 150 && !holds(); tries++) yield* Effect.sleep("100 millis");
      yield* check(label, holds());
    });
  const pidOf = Effect.map(
    fs.readFileString(`${home}/data/@usepico/server/server.json`),
    (text) => (JSON.parse(text) as { readonly pid: number }).pid,
  );

  const first = yield* stubRelay;
  const second = yield* stubRelay;
  const fake = fakeAnthropic(() => [said("ok")]);
  const baseUrl = yield* serve(fake);
  const logins = {
    a: yield* authFile(`${work}/logins/a/agent.db`, "key-a").pipe(Effect.tap(() => Effect.void)),
    b: yield* authFile(`${work}/logins/b/agent.db`, "key-b"),
  };
  yield* fs.makeDirectory(`${work}/.omp/agent`, { recursive: true });
  yield* authFile(`${work}/.omp/agent/agent.db`, "key-default");
  yield* fs.makeDirectory(`${home}/user`, { recursive: true });
  yield* fs.writeFileString(
    `${home}/user/pico.toml`,
    '[plugins."@usepico/relay"]\nenabled = true\n',
  );

  yield* say("== 1. a fresh home");
  yield* pico("start");
  const rows = yield* list;
  yield* say(
    Formatter.formatJson(
      rows.map(({ key, title, default: fallback }) => ({ key, title, default: fallback })),
      { space: 1 },
    ),
  );
  for (const key of [
    "pico/pi/authFile",
    "pico/automation/groups",
    "pico/automation/retentionDays",
    "pico/workspaces/tools",
    "pico/relay/url",
  ])
    yield* check(
      `list has ${key} with a JSON Schema and a default`,
      rows.some((each) => each.key === key && typeof each.schema === "object"),
    );

  yield* say("== 2. one save with a good value and three bad ones saves nothing");
  const before = yield* list;
  const refused = yield* save({
    "pico/workspaces/tools": true,
    "pico/relay/url": "http://x",
    "pico/automation/groups": { ci: 0, docs: 2 },
    "pico/relay/ulr": 1,
  });
  yield* say(Formatter.formatJson(refused, { space: 1 }));
  yield* check(
    "the answer is Refused",
    Schema.is(Schema.TaggedStruct("Refused", { problems: Schema.Unknown }))(refused),
  );
  yield* check(
    "no value changed",
    Formatter.formatJson(yield* list) === Formatter.formatJson(before),
  );

  yield* say("== 3. the relay address changes while pico runs");
  const pid = yield* pidOf;
  yield* save({ "pico/relay/url": first.url });
  yield* until("the first relay holds a websocket", () => first.seen.open === 1);
  yield* save({ "pico/relay/url": second.url });
  yield* until(
    "the first relay's websocket is gone and the second relay holds one",
    () => first.seen.open === 0 && second.seen.open === 1,
  );
  yield* check("pico's process is the same", (yield* pidOf) === pid);
  const opened = second.seen.opened;
  yield* save({ "pico/automation/retentionDays": 30 });
  yield* save({ "pico/relay/url": second.url });
  yield* Effect.sleep("1500 millis");
  yield* check(
    "saving retentionDays and the same address connects nothing again",
    second.seen.opened === opened && second.seen.open === 1,
  );
  yield* save({}, ["pico/relay/url"]);
  yield* until("a reset closes the second relay's websocket", () => second.seen.open === 0);

  yield* say("== 4. pico/workspaces/tools needs a restart");
  yield* save({ "pico/workspaces/tools": true });
  yield* check(
    "list says it needs a restart",
    (yield* row("pico/workspaces/tools"))?.needsRestart === true,
  );
  yield* save({ "pico/workspaces/tools": false });
  yield* check(
    "saving false clears that",
    (yield* row("pico/workspaces/tools"))?.needsRestart === false,
  );
  yield* save({ "pico/workspaces/tools": true });
  yield* pico("restart");
  const session = "01KDVDNA006WS0A7AS7VS1T4TR";
  yield* created(home, session, work);
  const found = yield* call("pico/tools/search", { session, cwd: work, query: "workspace" });
  const text = Formatter.formatJson(found);
  yield* say(text.slice(0, 600));
  yield* check(
    "the next start offers workspace_create, workspace_list and workspace_patch",
    ["workspace_create", "workspace_list", "workspace_patch"].every((name) => text.includes(name)),
  );

  yield* say("== 5. values survive the restart");
  yield* check(
    "pico/automation/retentionDays is 30",
    (yield* row("pico/automation/retentionDays"))?.value === 30,
  );
  yield* check(
    "pico/workspaces/tools is true and needs no restart",
    (yield* row("pico/workspaces/tools"))?.needsRestart === false,
  );

  yield* say("== 6. pico/pi reads the login file that was saved");
  const keyOf = (at: number) => fake.requests[at]?.headers.get("x-api-key");
  const ask = call("pico/models/reply", ModelRequest);
  const pidBefore = yield* pidOf;
  yield* save({ "pico/pi/authFile": logins.a });
  yield* ask;
  yield* save({ "pico/pi/authFile": logins.b });
  yield* ask;
  yield* save({ "pico/pi/authFile": null });
  yield* ask;
  yield* say(`keys the model server saw: ${[0, 1, 2].map(keyOf).join(", ")}`);
  yield* check(
    "the next reply after each save used that file, and null the default place",
    [0, 1, 2].map(keyOf).join() === "key-a,key-b,key-default",
  );
  yield* check("pico's process is the same", (yield* pidOf) === pidBefore);
  yield* save({ "pico/pi/authFile": logins.b });
  yield* pico("restart");
  yield* call("pico/models/reply", ModelRequest);
  yield* check("after a restart the saved file is used", keyOf(3) === "key-b");

  yield* say("== 7. pico.toml takes only enabled");
  yield* pico("stop");
  yield* fs.writeFileString(
    `${home}/user/pico.toml`,
    '[plugins."@usepico/relay"]\nurl = "wss://x"\n',
  );
  const withUrl = yield* pico("start");
  yield* check(
    "pico/relay is off with a reason naming url",
    /@usepico\/relay\s+unknown key url/u.test(withUrl.stdout),
  );
  yield* pico("stop");
  yield* fs.writeFileString(
    `${home}/user/pico.toml`,
    '[plugins."@usepico/relay"]\nenabled = true\n',
  );
  const enabledAlone = yield* pico("start");
  yield* check(
    "enabled alone works",
    enabledAlone.code === 0 && !/off\s+unknown key/u.test(enabledAlone.stdout),
  );
  yield* pico("stop");

  yield* say("== 8. pico/settings turned off");
  yield* fs.writeFileString(
    `${home}/user/pico.toml`,
    '[plugins."@usepico/settings"]\nenabled = false\n',
  );
  const without = yield* pico("start");
  yield* check("the daemon starts", without.code === 0);
  const launcherLog = yield* fs.readFileString(`${home}/logs/launcher.log`);
  const pi = launcherLog.match(/^@usepico\/pi .*$/gmu)?.at(-1) ?? "";
  yield* say(pi);
  yield* check(
    "pico/pi is off with a reason naming pico/settings",
    /off\s+it requires pico\/settings/u.test(pi),
  );
  yield* pico("stop");

  yield* say(
    "== 9. user plugins: the owner's check, a plugin that is off for one start, a schema that changed",
  );
  const writeUser = (folders: Record<string, Record<string, string>>) =>
    Effect.forEach(Object.entries(folders), ([folder, files]) =>
      Effect.forEach(Object.entries(files), ([path, text]) =>
        Effect.gen(function* () {
          const file = `${home}/user/plugins/${folder}/${path}`;
          yield* fs.makeDirectory(file.slice(0, file.lastIndexOf("/")), { recursive: true });
          yield* fs.writeFileString(file, text);
        }),
      ),
    );
  yield* writeUser({ known: knownPlugin, ci: settingsOfUser("Schema.Int") });
  yield* fs.writeFileString(`${home}/user/pico.toml`, "");
  const userStart = yield* pico("start");
  yield* check("the daemon starts with the two user plugins", userStart.code === 0);
  const refusedCheck = yield* save({ "me/ci/who": "bob", "me/ci/size": 5 });
  yield* say(Formatter.formatJson(refusedCheck, { space: 1 }));
  yield* check(
    "5. a check that calls a plugin it requires refuses with that plugin's message",
    Formatter.formatJson(refusedCheck).includes("no one is called bob"),
  );
  const hardChecks = yield* save({ "me/ci/dies": "a", "me/ci/hangs": "b", "me/ci/who": "ada" });
  yield* say(Formatter.formatJson(hardChecks, { space: 1 }));
  const problems = Formatter.formatJson(hardChecks);
  yield* check(
    "5. a check that dies and one that never returns each refuse their key, saying it could not be checked",
    problems.includes("me/ci/dies") &&
      problems.includes("me/ci/hangs") &&
      !problems.includes("me/ci/who") &&
      (problems.match(/could not be checked/gu)?.length ?? 0) === 2,
  );
  yield* check(
    "5. nothing was saved by either refused call",
    (yield* row("me/ci/who"))?.value === "" && (yield* row("me/ci/size"))?.value === 20,
  );
  yield* save({ "me/ci/who": "ada", "me/ci/size": 5 });
  yield* check("5. a good value saves", (yield* row("me/ci/who"))?.value === "ada");

  yield* say("== 6. the plugin is off for one start, and the value is kept");
  yield* fs.writeFileString(`${home}/user/pico.toml`, '[plugins."@me/ci"]\nenabled = false\n');
  yield* pico("restart");
  yield* check(
    "while the plugin is off its settings are not listed",
    (yield* row("me/ci/who")) === undefined,
  );
  yield* fs.writeFileString(`${home}/user/pico.toml`, "");
  yield* pico("restart");
  yield* check(
    "6. the value is there after the plugin was off for one start",
    (yield* row("me/ci/who"))?.value === "ada" && (yield* row("me/ci/size"))?.value === 5,
  );

  yield* say("== 7. a schema that changed so that the stored value no longer fits");
  yield* writeUser({
    ci: settingsOfUser("Schema.Int.check(Schema.isGreaterThan(10))"),
  });
  yield* pico("restart");
  const stale = yield* row("me/ci/size");
  yield* say(Formatter.formatJson(stale, { space: 1 }));
  yield* check(
    "7. the value is the default and list says why",
    stale?.value === 20 && typeof stale.invalid === "string",
  );
  yield* pico("stop");
  yield* say(failed === 0 ? "ALL PASS" : `${failed} FAILED`);
  if (failed > 0) return yield* Effect.die("a check failed");
}).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer));

await Effect.runPromise(main);
