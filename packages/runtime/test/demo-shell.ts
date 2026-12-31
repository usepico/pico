// Runs pico/shell on a home that `bun run install:home --home <home>` built, through the home's own
// usepico start, restart and stop, with a local model server in place of Anthropic that calls bash with
// the command a user message names after "run: ". A client sends each message through pico/server and
// reads the transcript back. Usage: bun packages/runtime/test/demo-shell.ts <home> <work dir>
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Clock from "effect/Clock";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Formatter from "effect/Formatter";
import * as Schema from "effect/Schema";
import * as Host from "@usepico/host";
import { seedSettings } from "@usepico/settings/testing";
import { authFile, fakeAnthropic, runCommands, serve } from "@usepico/pi-providers/testing";
import { clientOf, created, finished } from "./runtime-process.ts";

const [home = "", work = ""] = process.argv.slice(2);
const root = work.slice(0, work.lastIndexOf("/"));

const sessions = {
  hi: "01KDVDNA006WS0A7AS7VS1T4T1",
  long: "01KDVDNA006WS0A7AS7VS1T4T2",
  background: "01KDVDNA006WS0A7AS7VS1T4T3",
  foreground: "01KDVDNA006WS0A7AS7VS1T4T4",
  stopped: "01KDVDNA006WS0A7AS7VS1T4T5",
} as const;
type Name = keyof typeof sessions;
const inputs: Readonly<Record<Name, string>> = {
  hi: "01KDVDNAZ9GMVY4WD7SY5WWXH1",
  long: "01KDVDNAZ9GMVY4WD7SY5WWXH2",
  background: "01KDVDNAZ9GMVY4WD7SY5WWXH3",
  foreground: "01KDVDNAZ9GMVY4WD7SY5WWXH4",
  stopped: "01KDVDNAZ9GMVY4WD7SY5WWXH5",
};

const Entries = Schema.Struct({
  entries: Schema.Array(Schema.Struct({ kind: Schema.String, data: Schema.Unknown })),
});
const Notice = Schema.Struct({ notice: Schema.Literal(true), text: Schema.String });
const Result = Schema.Struct({ text: Schema.String, output: Schema.optionalKey(Schema.Unknown) });

const main = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const shown = (text: string) => text.replaceAll(root, "<tmp>");
  const started = yield* Clock.currentTimeMillis;
  const at = Effect.map(
    Clock.currentTimeMillis,
    (now) => `t+${Math.round((now - started) / 1000)}s`,
  );
  const say = (text: string) => Effect.flatMap(at, (time) => Console.log(`${time} ${shown(text)}`));
  const auth = yield* authFile(`${root}/auth/agent.db`, "sk-ant-test-0123456789");
  yield* seedSettings(`${home}/data/@usepico/settings`, { "pico/pi-providers/authFile": auth });
  const env = { ANTHROPIC_BASE_URL: yield* serve(fakeAnthropic(runCommands)) };
  const pico = (command: string) =>
    Effect.gen(function* () {
      const from = yield* Clock.currentTimeMillis;
      const run = yield* finished({
        runtime: [`${home}/bin/usepico`],
        args: ["--home", home, command],
        root,
        env,
      });
      const millis = (yield* Clock.currentTimeMillis) - from;
      yield* say(`$ usepico ${command}  (exit ${run.code}, ${millis} ms)\n${run.stdout.trimEnd()}`);
    });
  const call = (action: string, input: Schema.Json) =>
    Effect.scoped(
      Effect.flatMap(clientOf(home), (client) =>
        Effect.flatMap(client.call(action, input), (outcome) =>
          outcome._tag === "Success" ? Effect.succeed(outcome.output) : Effect.die(outcome),
        ),
      ),
    );
  const entries = (name: Name) =>
    Effect.map(
      call("pico/transcript/read", { session: sessions[name], limit: 1000 }),
      (output) => Schema.decodeUnknownSync(Entries)(output).entries,
    );
  const results = (name: Name) =>
    Effect.map(entries(name), (all) =>
      all
        .filter(({ kind }) => kind === "tool-result")
        .map(({ data }) => Schema.decodeUnknownSync(Result)(data)),
    );
  const notices = (name: Name) =>
    Effect.map(entries(name), (all) =>
      all.flatMap(({ data }) => {
        const notice = Schema.decodeUnknownOption(Notice)(data);
        return notice._tag === "Some" ? [notice.value.text] : [];
      }),
    );
  const until = <A>(check: Effect.Effect<A | undefined, unknown>) =>
    Effect.gen(function* () {
      for (;;) {
        const value = yield* Effect.orDie(check);
        if (value !== undefined) return value;
        yield* Effect.sleep("200 millis");
      }
    });
  const shellData = Host.dataDir(home, "@usepico/shell");
  const commandDir = (name: Name) =>
    Effect.gen(function* () {
      const dir = `${shellData}/${sessions[name]}`;
      if (!(yield* fs.exists(dir))) return undefined;
      const [id] = yield* fs.readDirectory(dir);
      if (id === undefined || !(yield* fs.exists(`${dir}/${id}/pid`))) return undefined;
      const pgid = Number((yield* fs.readFileString(`${dir}/${id}/pid`)).trim());
      return { path: `${dir}/${id}`, pgid };
    });
  const alive = (pgid: number) => {
    const ps = Bun.spawnSync(["ps", "-A", "-o", "pid=,pgid=,command="]).stdout.toString();
    return ps
      .split("\n")
      .filter((line) => line.trim().split(/\s+/u)[1] === String(pgid))
      .map((line) => line.trim().replace(/bash -c d=\$1.* pico-shell /su, "<wrapper> "));
  };
  const send = (name: Name, command: string) =>
    Effect.andThen(
      created(home, sessions[name], work),
      Effect.andThen(
        call("pico/loop/send", {
          session: sessions[name],
          id: inputs[name],
          text: `run: ${command}`,
        }),
        say(
          `session ${name}: user says "run: ${command}"; the model calls bash {"command": ${Formatter.formatJson(command)}}`,
        ),
      ),
    );
  const firstResult = (name: Name) =>
    Effect.tap(until(Effect.map(results(name), (all) => all.at(0))), (result) =>
      say(
        `session ${name}: the model reads\n${result.text}\n  output ${Formatter.formatJson(result.output)}`,
      ),
    );
  const oneNotice = (name: Name) =>
    Effect.gen(function* () {
      const [text] = yield* until(
        Effect.map(notices(name), (all) => (all.length > 0 ? all : undefined)),
      );
      yield* say(`session ${name}: notice\n[from pico/jobs]\n${text}`);
    });

  yield* pico("start");

  yield* Console.log("\n# 1. echo hi answers inline");
  yield* send("hi", "echo hi");
  yield* firstResult("hi");
  const hi = yield* until(commandDir("hi"));
  for (const file of (yield* fs.readDirectory(hi.path)).toSorted())
    yield* Console.log(
      `  ${shown(hi.path)}/${file}: ${Formatter.formatJson(yield* fs.readFileString(`${hi.path}/${file}`))}`,
    );

  yield* Console.log(
    "\n# 2. a long command moves to the background as a job; 3 and 4 start beside it",
  );
  yield* send("long", "sleep 35; echo done");
  yield* send("background", "sleep 45; echo background");
  yield* send("stopped", "sleep 70; echo outlived usepico stop");
  yield* firstResult("long");
  yield* firstResult("background");
  yield* firstResult("stopped");
  const listed = yield* call("pico/jobs/list", { session: sessions.long });
  yield* say(`pico/jobs/list {session: long}:\n${(listed as { readonly text: string }).text}`);

  yield* Console.log(
    "\n# 3. usepico restart with one command in the foreground and one in the background",
  );
  yield* send("foreground", "sleep 12; echo foreground");
  const foreground = yield* until(commandDir("foreground"));
  const background = yield* until(commandDir("background"));
  yield* pico("restart");
  for (const [name, command] of [
    ["foreground", foreground],
    ["background", background],
  ] as const)
    yield* say(
      `after restart, ${name} group ${command.pgid}:\n  ${alive(command.pgid).join("\n  ")}`,
    );
  yield* oneNotice("long");
  yield* oneNotice("foreground");
  yield* oneNotice("background");

  yield* Console.log("\n# 4. usepico stop with a command in the background");
  const stopped = yield* until(commandDir("stopped"));
  yield* pico("stop");
  yield* say(`after stop, group ${stopped.pgid}:\n  ${alive(stopped.pgid).join("\n  ")}`);
  const exit = yield* until(
    Effect.flatMap(fs.exists(`${stopped.path}/exit`), (there) =>
      there ? fs.readFileString(`${stopped.path}/exit`) : Effect.undefined,
    ),
  );
  yield* say(`while pico is stopped the command ends; exit file: ${Formatter.formatJson(exit)}`);
  yield* pico("start");
  yield* oneNotice("stopped");

  yield* Effect.sleep("3 seconds");
  for (const name of Object.keys(sessions) as ReadonlyArray<Name>)
    yield* Console.log(`notices in session ${name}: ${(yield* notices(name)).length}`);
  yield* pico("stop");
}).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer));

await Effect.runPromise(main);
