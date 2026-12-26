import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { picoRows, row } from "../test/first-party.ts";
import { inHome } from "../test/plugin-fixtures.ts";
import { runtimeOf, sharedRelease } from "../test/release.ts";
import { clientOf, exists, removed, spawned, tempDir, writeFile } from "../test/runtime-process.ts";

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
    "never imports a plugin that pico.toml disables, turns off one whose setting its schema rejects, naming the key, and the plugins that require each, and serves the rest",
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
        for (const [table, todo] of [
          ["enabled = false", row("@acme/plugin-todo", "-", "off  disabled in pico.toml")],
          [
            'limit = "x"',
            row(
              "@acme/plugin-todo",
              "acme/todo",
              "off  bad settings: limit: Expected a finite number",
            ),
          ],
        ] as const) {
          yield* writeFile(`${home}/user/pico.toml`, todoSettings(table));
          const daemon = yield* started(root, home);
          expect(daemon.stdout().split("\n")).toEqual([
            audit,
            todo,
            ...picoRows(),
            "pico-daemon ready",
            "",
          ]);
          expect(yield* exists(imported)).toBe(table === 'limit = "x"');
          const client = yield* clientOf(home);
          expect(yield* client.call("pico/transcript/list", {})).toStrictEqual(success([]));
          yield* daemon.signal("SIGTERM");
          expect(yield* daemon.exited).toBe(0);
        }
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "keeps the bundles of pico's own plugins for the phone app beside a user's plugin that names a file it does not have, which is in the desktop's page all the same, in a home whose path has a space",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/a home`;
        const listed = Effect.scoped(
          Effect.flatMap(clientOf(home), (client) => client.call("pico/ui/list", {})),
        );
        const plain = yield* started(root, home);
        const own = yield* listed;
        yield* plain.signal("SIGTERM");
        yield* plain.exited;
        yield* inHome(home, ["board"]);
        const daemon = yield* started(root, home);
        expect(daemon.stdout().split("\n")).toContainEqual(
          row("@acme/plugin-board", "acme/board", "on"),
        );
        expect(yield* listed).toStrictEqual(own);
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
    "goes on without the plugins whose modules never finish loading, waiting one import timeout for all of them",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        yield* inHome(home, [...todoAndAudit, "hang", "hang-too"]);
        const daemon = yield* Effect.timeout(started(root, home), "18 seconds");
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
