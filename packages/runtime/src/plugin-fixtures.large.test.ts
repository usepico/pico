import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { picoRows, row } from "../test/first-party.ts";
import { inHome } from "../test/plugin-fixtures.ts";
import { runtimeOf, sharedRelease } from "../test/release.ts";
import { clientOf, exists, spawned, tempDir, writeFile } from "../test/runtime-process.ts";

const shared = sharedRelease();

const started = (root: string, home: string) =>
  Effect.gen(function* () {
    const daemon = yield* spawned({
      runtime: runtimeOf(shared()),
      args: ["--home", home, "daemon"],
      root,
      env: { BUN_RUNTIME_TRANSPILER_CACHE_PATH: `${home}/cache/transpiled` },
    });
    yield* daemon.ready;
    return daemon;
  });

const todoSettings = (table: string) => `[plugins."@acme/plugin-todo"]\n${table}\n`;

const todoAndAudit = ["todo", "audit"];

const success = (output: unknown) => ({ _tag: "Success", output });

describe("pico-runtime daemon with plugins in user/plugins/", () => {
  it.live(
    "never imports a plugin that pico.toml disables, turns off the plugins that require it, and serves the rest, while a key besides enabled only draws a warning and the plugin runs",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        yield* inHome(home, todoAndAudit);
        const imported = `${home}/user/plugins/plugin-todo/src/imported`;
        const audit = row(
          "@acme/plugin-audit",
          "acme/audit",
          "off  it requires acme/todo, which is not on",
        );
        const audited = (table: string, rows: ReadonlyArray<unknown>, warnings: Array<string>) =>
          Effect.gen(function* () {
            yield* writeFile(`${home}/user/pico.toml`, todoSettings(table));
            const daemon = yield* started(root, home);
            expect(daemon.stdout().split("\n")).toEqual([
              ...rows,
              ...picoRows(),
              ...warnings,
              "pico-daemon ready",
              "",
            ]);
            const client = yield* clientOf(home);
            expect(yield* client.call("pico/transcript/list", {})).toStrictEqual(success([]));
            yield* daemon.signal("SIGTERM");
            expect(yield* daemon.exited).toBe(0);
          });
        yield* audited(
          "enabled = false",
          [audit, row("@acme/plugin-todo", "-", "off  disabled in pico.toml")],
          [],
        );
        expect(yield* exists(imported)).toBe(false);
        yield* audited(
          'limit = "x"',
          [
            row("@acme/plugin-audit", "acme/audit", "on"),
            row("@acme/plugin-todo", "acme/todo", "on"),
          ],
          [
            'warning: [plugins."@acme/plugin-todo"] unknown key limit: a plugin\'s table takes only enabled',
          ],
        );
        expect(yield* exists(imported)).toBe(true);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "starts a user's plugin that has no front end beside pico's own, in a home whose path has a space",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/a home`;
        yield* inHome(home, ["board"]);
        const daemon = yield* started(root, home);
        expect(daemon.stdout().split("\n")).toContainEqual(
          row("@acme/plugin-board", "acme/board", "on"),
        );
        const client = yield* clientOf(home);
        expect(yield* client.call("pico/daemon/plugins", {})).toMatchObject(
          success({
            plugins: expect.arrayContaining([
              { package: "@acme/plugin-board", name: "acme/board", status: { _tag: "On" } },
            ]),
          }),
        );
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "goes on without the plugins whose modules never finish loading, waiting one import timeout for each of them",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        yield* inHome(home, [...todoAndAudit, "hang", "hang-too"]);
        const daemon = yield* Effect.timeout(started(root, home), "40 seconds");
        expect(daemon.stdout().split("\n")).toEqual([
          row("@acme/plugin-audit", "acme/audit", "on"),
          row("@acme/plugin-hang", "-", "off  loading its module took longer than 10s"),
          row("@acme/plugin-hang-too", "-", "off  loading its module took longer than 10s"),
          row("@acme/plugin-todo", "acme/todo", "on"),
          ...picoRows(),
          "pico-daemon ready",
          "",
        ]);
        const client = yield* clientOf(home);
        expect(yield* client.call("acme/todo/add", { title: "x" })).toStrictEqual(
          success({ count: 1 }),
        );
      }).pipe(Effect.scoped),
    120_000,
  );
});
