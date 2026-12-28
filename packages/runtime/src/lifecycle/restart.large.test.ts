import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { seedSettings } from "@usepico/settings/testing";
import { authFile, called, fakeAnthropic, said, serve } from "@usepico/pi/testing";
import { built, homeWith, leftRunning, pico, processesOf } from "../../test/lifecycle-process.ts";
import { builtRelease } from "../../test/release.ts";
import { clientOf, created, spawned, tempDir, writeFile } from "../../test/runtime-process.ts";

// A stand-in model that runs the code of a user's `repl: <code>` in the repl tool and the command of
// a `run: <command>` in the bash tool, and answers "ok" to anything else.
const model = (body: unknown, at: number) => {
  const messages = (body as { messages: ReadonlyArray<{ role: string; content: unknown }> })
    .messages;
  const last = messages.at(-1);
  const text =
    last?.role !== "user"
      ? ""
      : typeof last.content === "string"
        ? last.content
        : (last.content as ReadonlyArray<{ type: string; text?: string }>)
            .map((block) => (block.type === "text" ? (block.text ?? "") : ""))
            .join("");
  const repl = text.match(/^repl: (.*)$/su)?.[1];
  if (repl !== undefined) return [called(`toolu_${at + 1}`, "repl", { code: repl })];
  const bash = text.match(/^run: (.*)$/su)?.[1];
  return bash === undefined ? [said("ok")] : [called(`toolu_${at + 1}`, "bash", { command: bash })];
};

const within = <A, E = never, R = never>(
  seconds: number,
  check: () => A | undefined | Effect.Effect<A | undefined, E, R>,
) =>
  Effect.gen(function* () {
    for (let waited = 0; waited < seconds * 5; waited++) {
      const checked = check();
      const value = Effect.isEffect(checked) ? yield* checked : checked;
      if (value !== undefined) return value;
      yield* Effect.sleep("200 millis");
    }
    return undefined;
  });

describe("pico restart in a release, called from a tool of a session", () => {
  it.live(
    "a repl cell and a bash command that run pico restart leave pico running with a new daemon, though the daemon's exit ends the process group of the cell, and no helper of the restart is left",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const binaries = yield* built;
        const release = `${root}/release`;
        yield* builtRelease(root, release);
        const home = `${root}/home`;
        expect(Bun.spawnSync([binaries.launcher, "stage", "--home", home, release]).exitCode).toBe(
          0,
        );
        yield* Effect.addFinalizer(() => leftRunning(binaries, home));
        const auth = yield* authFile(`${root}/auth/agent.db`, "sk-ant-test-0123456789");
        yield* seedSettings(`${home}/data/@usepico/settings`, { "pico/pi/authFile": auth });
        const env = { ANTHROPIC_BASE_URL: yield* serve(fakeAnthropic(model)) };
        const status = () => {
          const run = Bun.spawnSync([binaries.launcher, "status", "--home", home]);
          return JSON.parse(run.stdout.toString()) as {
            launcher: { daemon: { pid: number; ready: boolean } | null } | null;
          };
        };
        const daemon = () => status().launcher?.daemon ?? undefined;
        expect((yield* pico(binaries, root, ["--home", home, "start"], env)).code).toBe(0);

        const send = (id: string, message: string, text: string) =>
          Effect.scoped(
            Effect.gen(function* () {
              yield* created(home, id, root);
              const client = yield* clientOf(home);
              yield* client.call("pico/loop/send", { session: id, id: message, text });
            }),
          );
        const restart = `Bun.spawnSync(["${binaries.pico}", "--home", "${home}", "restart"]).stdout.toString()`;
        const from: Record<string, string> = {
          repl: `repl: ${restart}`,
          bash: `run: ${binaries.pico} --home ${home} restart`,
        };
        const messages = { repl: "01KDVDNAZ9GMVY4WD7SY5WWXH1", bash: "01KDVDNAZ9GMVY4WD7SY5WWXH2" };
        const sessions = { repl: "01KDVDNA006WS0A7AS7VS1T4R1", bash: "01KDVDNA006WS0A7AS7VS1T4R2" };
        const results: Array<{ tool: string; replaced: boolean; helpers: number }> = [];
        for (const tool of ["repl", "bash"] as const) {
          const before = daemon()?.pid;
          yield* send(sessions[tool], messages[tool], from[tool] ?? "");
          const after = yield* within(30, () => {
            const now = daemon();
            return now?.ready === true && now.pid !== before ? now.pid : undefined;
          });
          const gone = yield* within(10, () =>
            processesOf(home).some((line) => line.includes("--handed-over")) ? undefined : true,
          );
          results.push({
            tool,
            replaced: after !== undefined,
            helpers:
              gone === true
                ? 0
                : processesOf(home).filter((l) => l.includes("--handed-over")).length,
          });
        }
        expect(results).toEqual([
          { tool: "repl", replaced: true, helpers: 0 },
          { tool: "bash", replaced: true, helpers: 0 },
        ]);
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
    600_000,
  );

  const helpersOf = (home: string) =>
    processesOf(home).filter((line) => line.includes("--handed-over"));

  // A home whose daemon takes 2 seconds to stop and makes <root>/stopping when it is told to.
  const slowHome = Effect.gen(function* () {
    const home = yield* homeWith(built, "slow-stop");
    expect((yield* home.run(["start"])).code).toBe(0);
    const old = home.status().launcher?.daemon?.pid;
    const replaced = within(60, () => {
      const daemon = home.status().launcher?.daemon;
      return daemon?.ready === true && daemon.pid !== old ? daemon.pid : undefined;
    });
    const fs = yield* FileSystem.FileSystem;
    const stopping = within(30, () =>
      Effect.map(fs.exists(`${home.root}/stopping`), (there) => (there ? true : undefined)),
    );
    return { ...home, replaced, stopping };
  });

  it.live(
    "Ctrl-C ends only the wait of pico restart with exit 130 and nothing more on its output, and pico comes back",
    () =>
      Effect.gen(function* () {
        const { root, home, binaries, run, replaced, stopping } = yield* slowHome;
        const caller = yield* spawned({
          root,
          args: ["--home", home, "restart"],
          runtime: [binaries.pico],
        });
        expect(yield* stopping).toBe(true);
        yield* caller.signal("SIGINT");
        expect(yield* caller.exited).toBe(130);
        expect(caller.stderr()).toBe("");
        expect(yield* replaced).toBeDefined();
        expect(yield* within(20, () => (helpersOf(home).length === 0 ? true : undefined))).toBe(
          true,
        );
        expect((yield* run(["status"])).code).toBe(0);
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
    180_000,
  );

  it.live(
    "a restart whose caller is killed with its whole process group and its output closed while the daemon stops still brings pico back",
    () =>
      Effect.gen(function* () {
        const { home, binaries, replaced, stopping } = yield* slowHome;
        const caller = Bun.spawn([binaries.pico, "--home", home, "restart"], {
          detached: true,
          stdin: "ignore",
          stdout: "pipe",
          stderr: "pipe",
        });
        expect(yield* stopping).toBe(true);
        process.kill(-caller.pid, "SIGKILL");
        yield* Effect.promise(() => Promise.all([caller.stdout.cancel(), caller.stderr.cancel()]));
        expect(yield* replaced).toBeDefined();
        expect(yield* within(20, () => (helpersOf(home).length === 0 ? true : undefined))).toBe(
          true,
        );
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
    180_000,
  );

  it.live(
    "restart with an invalid pico.toml shows what start shows and exits with its code, and leaves no helper",
    () =>
      Effect.gen(function* () {
        const { home, run } = yield* homeWith(built);
        yield* writeFile(`${home}/user/pico.toml`, "[plugins\n");
        const restarted = yield* run(["restart"]);
        expect(restarted.code).toBe(78);
        expect(restarted.stdout).toBe(
          `pico is not running for ${home}\nstarting pico for ${home}\nwaiting for the daemon to be ready\nstopped waiting\n`,
        );
        expect(restarted.stderr).toContain(`pico-daemon: ${home}/user/pico.toml: `);
        expect(helpersOf(home)).toEqual([]);
      }).pipe(Effect.scoped),
    60_000,
  );
});
