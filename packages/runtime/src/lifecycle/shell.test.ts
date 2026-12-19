import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as Host from "@usepico/host";
import { authFile, fakeAnthropic, runCommands, serve } from "@usepico/models/testing";
import { withFirstParty } from "../../test/first-party.ts";
import { builtInto, leftRunning, pico } from "../../test/lifecycle-process.ts";
import { clientOf, created, finished, tempDir, writeFile } from "../../test/runtime-process.ts";

const repo = `${import.meta.dirname}/../../../..`;

const sessions = {
  first: "01KDVDNA006WS0A7AS7VS1T4T1",
  second: "01KDVDNA006WS0A7AS7VS1T4T2",
  third: "01KDVDNA006WS0A7AS7VS1T4T3",
  fourth: "01KDVDNA006WS0A7AS7VS1T4T4",
} as const;
type Name = keyof typeof sessions;

// Each command waits in the session's directory until the test creates its <name>.go there.
const held = (name: Name) => `until [ -e ${name}.go ]; do sleep 0.1; done`;
const commands: Readonly<Record<Name, string>> = {
  first: `${held("first")}; echo first`,
  second: `${held("second")}; echo second`,
  third: `${held("third")}; echo third`,
  fourth: `echo fourth; ${held("fourth")}`,
};

const Entries = Schema.Struct({
  entries: Schema.Array(
    Schema.Struct({ kind: Schema.String, key: Schema.NullOr(Schema.String), data: Schema.Unknown }),
  ),
});
const Tagged = Schema.Struct({ output: Schema.Struct({ _tag: Schema.String }) });
const Notice = Schema.Struct({ notice: Schema.Literal(true), text: Schema.String });

const within = <A, E>(check: Effect.Effect<A | undefined, E>) =>
  Effect.gen(function* () {
    for (;;) {
      const value = yield* check;
      if (value !== undefined) return value;
      yield* Effect.sleep("200 millis");
    }
  });

const groupAlive = (pgid: number) => {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch {
    return false;
  }
};

// What the daemon logged at warning level and above, and every file pico/shell keeps, for a failure.
const diagnosis = (home: string) =>
  Effect.gen(function* () {
    const log = Bun.spawnSync(["grep", "-E", "WARN|ERROR|pico/shell", `${home}/logs/launcher.log`]);
    const files = Bun.spawnSync(["find", Host.dataDir(home, "@usepico/shell"), "-type", "f"]);
    yield* Effect.logError(
      `launcher.log:\n${log.stdout.toString()}\npico/shell files:\n${files.stdout.toString()}`,
    );
  });

describe("pico/shell on a compiled runtime under pico start, restart and stop", () => {
  it.live(
    "commands in the foreground and the background keep running across pico restart and pico stop; after the next start each command's job ends with one report, and one whose processes were killed while pico was stopped ends failed",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const binaries = yield* builtInto("shell-test");
        const runtime = `${root}/build/pico-runtime`;
        const build = yield* finished({
          runtime: [process.execPath, `${repo}/scripts/build-runtime.ts`],
          args: ["--outfile", runtime],
          root,
          env: { BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" },
        });
        expect(build.code).toBe(0);
        const home = `${root}/home`;
        yield* Effect.gen(function* () {
          const stage = Bun.spawnSync([binaries.launcher, "stage", "--home", home, runtime]);
          expect(stage.exitCode).toBe(0);
          yield* withFirstParty(home);
          yield* Effect.addFinalizer(() => leftRunning(binaries, home));
          const auth = yield* authFile(`${root}/auth/agent.db`, "sk-ant-test-0123456789");
          yield* writeFile(
            `${home}/user/pico.toml`,
            `[plugins."@usepico/models"]\nauthFile = "${auth}"\n`,
          );
          const env = { ANTHROPIC_BASE_URL: yield* serve(fakeAnthropic(runCommands)) };
          const lifecycle = (command: string) =>
            Effect.gen(function* () {
              const from = yield* Clock.currentTimeMillis;
              const run = yield* pico(binaries, root, ["--home", home, command], env);
              expect(run.code).toBe(0);
              return (yield* Clock.currentTimeMillis) - from;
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
          const notices = (name: Name) =>
            Effect.map(entries(name), (all) =>
              all.flatMap(({ data }) => {
                const notice = Schema.decodeUnknownOption(Notice)(data);
                return notice._tag === "Some" ? [notice.value.text] : [];
              }),
            );
          const shellData = Host.dataDir(home, "@usepico/shell");
          const commandDir = (name: Name) =>
            Effect.gen(function* () {
              const fs = yield* FileSystem.FileSystem;
              const dir = `${shellData}/${sessions[name]}`;
              if (!(yield* fs.exists(dir))) return undefined;
              const [id] = yield* fs.readDirectory(dir);
              if (id === undefined || !(yield* fs.exists(`${dir}/${id}/pid`))) return undefined;
              const pgid = Number((yield* fs.readFileString(`${dir}/${id}/pid`)).trim());
              return { id, path: `${dir}/${id}`, pgid };
            }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);
          const cwd = `${root}/work`;
          // The commands name no home, so leftRunning cannot find them. Once pico is stopped and can
          // start no more of them, a failed test kills every process working under its root.
          yield* Effect.addFinalizer(() =>
            Effect.andThen(
              leftRunning(binaries, home),
              Effect.sync(() => {
                const cwds = Bun.spawnSync(["lsof", "-d", "cwd", "-Fpn"]).stdout.toString();
                const pids = [...cwds.matchAll(/^p(\d+)\nfcwd\nn(.*)$/gmu)]
                  .filter(([, , dir]) => dir === root || dir?.startsWith(`${root}/`))
                  .map(([, pid]) => pid ?? "");
                if (pids.length > 0) Bun.spawnSync(["kill", "-KILL", ...pids]);
              }),
            ),
          );
          yield* writeFile(`${cwd}/.keep`, "");

          yield* lifecycle("start");
          const send = (name: Name, id: string) =>
            Effect.andThen(
              created(home, sessions[name], cwd),
              call("pico/loop/send", {
                session: sessions[name],
                id,
                text: `run: ${commands[name]}`,
              }),
            );
          yield* send("first", "01KDVDNAZ9GMVY4WD7SY5WWXH1");
          yield* send("third", "01KDVDNAZ9GMVY4WD7SY5WWXH3");
          const running = yield* Effect.forEach(["first", "third"] as const, (name) =>
            within(
              Effect.map(entries(name), (all) => {
                const result = all.find(({ kind }) => kind === "tool-result");
                return result === undefined
                  ? undefined
                  : Schema.decodeUnknownSync(Tagged)(result.data);
              }),
            ),
          );
          yield* send("second", "01KDVDNAZ9GMVY4WD7SY5WWXH2");
          yield* send("fourth", "01KDVDNAZ9GMVY4WD7SY5WWXH4");
          const dirs = {
            first: yield* within(commandDir("first")),
            second: yield* within(commandDir("second")),
            third: yield* within(commandDir("third")),
            fourth: yield* within(commandDir("fourth")),
          };
          const all = Object.values(dirs);

          const restartMillis = yield* lifecycle("restart");
          const afterRestart = all.map(({ pgid }) => groupAlive(pgid));
          yield* lifecycle("stop");
          const afterStop = all.map(({ pgid }) => groupAlive(pgid));
          process.kill(-dirs.fourth.pgid, "SIGKILL");
          const exitWhileStopped = (name: Name) =>
            within(
              Effect.flatMap(FileSystem.FileSystem, (fs) =>
                Effect.flatMap(fs.exists(`${dirs[name].path}/exit`), (there) =>
                  there ? fs.readFileString(`${dirs[name].path}/exit`) : Effect.succeed(undefined),
                ),
              ).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie),
            );
          yield* writeFile(`${cwd}/second.go`, "");
          yield* writeFile(`${cwd}/third.go`, "");
          const exits = {
            second: yield* exitWhileStopped("second"),
            third: yield* exitWhileStopped("third"),
          };
          yield* lifecycle("start");
          yield* writeFile(`${cwd}/first.go`, "");
          const names = ["first", "second", "third", "fourth"] as const;
          for (const name of names)
            yield* within(
              Effect.map(notices(name), (seen) => (seen.length > 0 ? true : undefined)),
            );
          yield* Effect.sleep("3 seconds");
          const reports = yield* Effect.forEach(names, notices);
          yield* lifecycle("stop");

          const report = (name: Name, state: string, body: string) =>
            `job ${dirs[name].id} ${state}: pico/shell "${commands[name]}"\n${body}\n[output: ${dirs[name].path}/out]`;
          expect(running.map(({ output }) => output._tag)).toStrictEqual(["Running", "Running"]);
          expect(exits).toStrictEqual({ second: "exited 0\n", third: "exited 0\n" });
          expect({ afterRestart, afterStop }).toStrictEqual({
            afterRestart: [true, true, true, true],
            afterStop: [true, true, true, true],
          });
          expect(reports).toStrictEqual([
            [report("first", "done", "first\n[exit code 0]")],
            [report("second", "done", "second\n[exit code 0]")],
            [report("third", "done", "third\n[exit code 0]")],
            [
              report(
                "fourth",
                "failed",
                "fourth\n[ended without recording how: its processes were killed from outside]",
              ),
            ],
          ]);
          yield* Effect.logInfo(`pico restart took ${restartMillis} ms`);
        }).pipe(Effect.tapCause(() => diagnosis(home)));
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
    600_000,
  );
});
