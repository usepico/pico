import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { seedSettings } from "@usepico/settings/testing";
import { authFile, called, fakeAnthropic, said, serve } from "@usepico/pi-providers/testing";
import { built, homeWith, ownsHome, pico, processesOf } from "../../test/lifecycle-process.ts";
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

describe("usepico restart in a release, called from a tool of a session", () => {
  it.live(
    "a repl cell and a bash command that run usepico restart leave pico running with a new daemon, though the daemon's exit ends the process group of the cell, and no helper of the restart is left",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const binaries = yield* built;
        const release = `${root}/release`;
        yield* builtRelease(root, release);
        const home = `${root}/home`;
        yield* ownsHome(home);
        expect(Bun.spawnSync([binaries.launcher, "stage", "--home", home, release]).exitCode).toBe(
          0,
        );
        const auth = yield* authFile(`${root}/auth/agent.db`, "sk-ant-test-0123456789");
        yield* seedSettings(`${home}/data/@usepico/settings`, {
          "pico/pi-providers/authFile": auth,
        });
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
    "Ctrl-C ends only the wait of usepico restart with exit 130 and nothing more on its output, and pico comes back",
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
    "restart with a pico.toml that a start fails on is refused before anything stops: exit 78 with the file and the problem, pico keeps its daemon and answers, and a restart after the fix brings a new daemon",
    () =>
      Effect.gen(function* () {
        const { home, run, status } = yield* homeWith(built);
        const file = `${home}/user/pico.toml`;
        expect((yield* run(["start"])).code).toBe(0);
        const before = status().launcher?.daemon?.pid;
        const refusals = [
          [
            '[plugins."@usepico/profiles"]\nenabled = "true"\n',
            `usepico: ${file}: [plugins."@usepico/profiles"]: enabled: invalid type: "true", expected a boolean\n`,
          ],
          ["[plugins\n", `usepico: ${file}: `],
        ] as const;
        for (const [toml, message] of refusals) {
          yield* writeFile(file, toml);
          const restarted = yield* run(["restart"]);
          expect(restarted.code).toBe(78);
          expect(restarted.stdout).toBe("");
          expect(restarted.stderr).toContain(message);
          expect(restarted.stderr).toContain("usepico: pico was not restarted and keeps running\n");
          expect(status().launcher?.daemon).toEqual({ pid: before, ready: true });
          expect(helpersOf(home)).toEqual([]);
        }
        const client = yield* clientOf(home);
        expect(yield* client.call("pico/transcript/list", {})).toStrictEqual({
          _tag: "Success",
          output: [],
        });
        yield* writeFile(file, '[plugins."@usepico/profiles"]\nenabled = true\n');
        expect((yield* run(["restart"])).code).toBe(0);
        const after = status().launcher?.daemon;
        expect(after?.ready).toBe(true);
        expect(after?.pid).not.toBe(before);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.live(
    "restart exits with the code of the start when the start fails after pico stopped, which no check of pico.toml foresees: 79 when pico/profiles cannot start",
    () =>
      Effect.gen(function* () {
        const { home, run, status } = yield* homeWith(built);
        expect((yield* run(["start"])).code).toBe(0);
        const store = `${home}/data/@usepico/profiles`;
        const fs = yield* FileSystem.FileSystem;
        for (const name of yield* fs.readDirectory(store))
          yield* fs.remove(`${store}/${name}`, { recursive: true });
        // The store of pico/profiles cannot be opened when its database file is a directory.
        yield* writeFile(`${store}/profiles.db/keep`, "");
        const restarted = yield* run(["restart"]);
        expect(restarted.code).toBe(79);
        expect(restarted.stderr).toContain("pico/profiles is on but did not start");
        expect(status().launcher).toBeNull();
        expect(helpersOf(home)).toEqual([]);
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
    180_000,
  );

  it.live(
    "restart of a stopped pico with a pico.toml that a start fails on starts it restricted, names the file and the problem, and leaves the file as it was",
    () =>
      Effect.gen(function* () {
        const { home, run, status } = yield* homeWith(built);
        const toml = "[plugins\n";
        yield* writeFile(`${home}/user/pico.toml`, toml);
        const restarted = yield* run(["restart"]);
        expect(restarted.code).toBe(0);
        expect(restarted.stderr).toBe("");
        expect(restarted.stdout).toContain(`- ${home}/user/pico.toml: `);
        expect(status().launcher?.daemon?.ready).toBe(true);
        expect(yield* Effect.promise(() => Bun.file(`${home}/user/pico.toml`).text())).toBe(toml);
      }).pipe(Effect.scoped),
    60_000,
  );
});
