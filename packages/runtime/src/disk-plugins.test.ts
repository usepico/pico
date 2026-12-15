import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import {
  builtins,
  everyCase,
  everyCaseReport,
  installed,
  row,
  servesEveryCase,
} from "../test/disk-plugins.ts";
import {
  clientOf,
  exists,
  finished,
  serverFile,
  spawned,
  tempDir,
  writeFile,
} from "../test/runtime-process.ts";

const started = (root: string, home: string) =>
  Effect.gen(function* () {
    const daemon = yield* spawned({ args: ["--home", home, "daemon"], root });
    yield* daemon.ready;
    return daemon;
  });

const todoSettings = (table: string) => `[plugins."@acme/plugin-todo"]\n${table}\n`;

const todoAndAudit = { "@acme/plugin-todo": "plugin-todo", "@acme/plugin-audit": "plugin-audit" };

const success = (output: unknown) => ({ _tag: "Success", output });

describe("pico-runtime daemon with plugins installed on disk", () => {
  it.live(
    "loads each plugin state/plugins.json installs beside the builtins, reports why each other one is off, and a client calls their actions and streams: a hook runs from one disk plugin into another, a disk plugin calls a builtin, and a pico.toml setting reaches a plugin bundled with an older effect, decoded",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const versions = yield* everyCase(root, home);
        const daemon = yield* started(root, home);
        expect(daemon.stdout().split("\n")).toEqual(everyCaseReport(home));
        expect(
          yield* exists(
            `${home}/plugins/@acme/plugin-todo/${versions["@acme/plugin-todo"]}/imported`,
          ),
        ).toBe(true);
        yield* servesEveryCase(home);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "turns off a disk plugin whose pico.toml setting its schema rejects, naming the key, and the plugins that require it, and serves the rest",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        yield* installed(root, home, todoAndAudit);
        yield* writeFile(`${home}/user/pico.toml`, todoSettings('limit = "x"'));
        const daemon = yield* started(root, home);
        expect(daemon.stdout().split("\n")).toEqual([
          row("@acme/plugin-audit", "acme/audit", "off  it requires acme/todo, which is not on"),
          row(
            "@acme/plugin-todo",
            "acme/todo",
            "off  bad settings: limit: Expected a finite number",
          ),
          ...builtins,
          "pico-daemon ready",
          "",
        ]);
        const client = yield* clientOf(home);
        expect(yield* client.call("pico/transcript/list", {})).toStrictEqual(success([]));
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "never imports a disk plugin that pico.toml disables",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const versions = yield* installed(root, home, todoAndAudit);
        yield* writeFile(`${home}/user/pico.toml`, todoSettings("enabled = false"));
        const daemon = yield* started(root, home);
        expect(daemon.stdout().split("\n")).toEqual([
          row("@acme/plugin-audit", "acme/audit", "off  it requires acme/todo, which is not on"),
          row("@acme/plugin-todo", "-", "off  disabled in pico.toml"),
          ...builtins,
          "pico-daemon ready",
          "",
        ]);
        expect(
          yield* exists(
            `${home}/plugins/@acme/plugin-todo/${versions["@acme/plugin-todo"]}/imported`,
          ),
        ).toBe(false);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "goes on without the disk plugins whose modules never finish loading, waiting one import timeout for all of them",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        yield* installed(root, home, {
          ...todoAndAudit,
          "@acme/plugin-hang": "plugin-hang",
          "@acme/plugin-hang-too": "plugin-hang-too",
        });
        const start = yield* Clock.currentTimeMillis;
        const daemon = yield* started(root, home);
        expect((yield* Clock.currentTimeMillis) - start).toBeLessThan(18_000);
        expect(daemon.stdout().split("\n")).toEqual([
          row("@acme/plugin-audit", "acme/audit", "on"),
          row("@acme/plugin-hang", "-", "off  loading its module took longer than 10s"),
          row("@acme/plugin-hang-too", "-", "off  loading its module took longer than 10s"),
          row("@acme/plugin-todo", "acme/todo", "on"),
          ...builtins,
          "pico-daemon ready",
          "",
        ]);
        const client = yield* clientOf(home);
        expect(yield* client.call("acme/todo/add", { title: "x" })).toStrictEqual(
          success({ count: 1 }),
        );
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "exits 78 naming state/plugins.json when it is not JSON, before it writes server.json",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        yield* writeFile(`${home}/state/plugins.json`, "{");
        expect(yield* finished({ args: ["--home", home, "daemon"], root })).toEqual({
          code: 78,
          stdout: "",
          stderr: `pico-daemon: ${home}/state/plugins.json: JSON Parse error: Expected '}'\n`,
        });
        expect(yield* exists(serverFile(home))).toBe(false);
      }),
    60_000,
  );
});
