import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  everyCase,
  everyCaseReport,
  installed,
  picoRows,
  row,
  servesEveryCase,
} from "../test/disk-plugins.ts";
import {
  clientOf,
  exists,
  fileText,
  removed,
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

const jsonText = (value: unknown) => `${JSON.stringify(value)}\n`;

const uiPlugin = `${import.meta.dirname}/../../../plugins/ui`;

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
            `${home}/plugins/@acme/plugin-todo/${versions["@acme/plugin-todo"]}/dist/imported`,
          ),
        ).toBe(true);
        yield* servesEveryCase(home);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "never imports a disk plugin that pico.toml disables, turns off one whose setting its schema rejects, naming the key, and the plugins that require each, and serves the rest",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const versions = yield* installed(root, home, todoAndAudit);
        const imported = `${home}/plugins/@acme/plugin-todo/${versions["@acme/plugin-todo"]}/dist/imported`;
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
            ...picoRows,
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
    "serves the dist/ui.js of a disk plugin through pico/ui in a home whose path has a space: a client lists its sha256 and gets its exact text, an unknown sha256 fails naming it, a file that is gone is left out with one warning, and a plugin pico.toml disables lists nothing",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/a home`;
        const versions = yield* installed(root, home, {
          "@acme/plugin-board": "plugin-board",
          "@usepico/ui": uiPlugin,
        });
        const file = `${home}/plugins/@acme/plugin-board/${versions["@acme/plugin-board"]}/dist/ui.js`;
        const bytes = yield* Effect.promise(() => Bun.file(file).bytes());
        const sha256 = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
        const zeros = "0".repeat(64);

        const daemon = yield* started(root, home);
        const client = yield* clientOf(home);
        expect(yield* client.call("pico/ui/list", {})).toStrictEqual(
          success([{ plugin: "acme/board", sha256 }]),
        );
        const served = yield* client.call("pico/ui/source", { sha256 });
        expect(
          served._tag === "Success" && typeof served.output === "string"
            ? new TextEncoder().encode(served.output)
            : served,
        ).toStrictEqual(bytes);
        expect(yield* client.call("pico/ui/source", { sha256: zeros })).toStrictEqual({
          _tag: "Failure",
          code: "failed",
          message: `no such bundle: ${zeros}`,
        });
        yield* removed(file);
        expect(yield* client.call("pico/ui/list", {})).toStrictEqual(success([]));
        expect(yield* client.call("pico/ui/list", {})).toStrictEqual(success([]));
        expect(
          daemon
            .stderr()
            .split("\n")
            .filter((line) =>
              line.includes(
                `unable to access '${file}': NotFound; leaving out the bundle of acme/board`,
              ),
            ),
        ).toHaveLength(1);
        yield* daemon.signal("SIGTERM");
        expect(yield* daemon.exited).toBe(0);

        yield* Effect.promise(() => Bun.write(file, bytes));
        yield* writeFile(
          `${home}/user/pico.toml`,
          '[plugins."@acme/plugin-board"]\nenabled = false\n',
        );
        const disabled = yield* started(root, home);
        expect(disabled.stdout().split("\n")).toContainEqual(
          row("@acme/plugin-board", "-", "off  disabled in pico.toml"),
        );
        const again = yield* clientOf(home);
        expect(yield* again.call("pico/ui/list", {})).toStrictEqual(success([]));
      }).pipe(Effect.scoped),
    120_000,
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
        const daemon = yield* Effect.timeout(started(root, home), "18 seconds");
        expect(daemon.stdout().split("\n")).toEqual([
          row("@acme/plugin-audit", "acme/audit", "on"),
          row("@acme/plugin-hang", "-", "off  loading its module took longer than 10s"),
          row("@acme/plugin-hang-too", "-", "off  loading its module took longer than 10s"),
          row("@acme/plugin-todo", "acme/todo", "on"),
          ...picoRows,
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

  it.live(
    "records the state/plugins.json it loaded in state/plugins-loaded.json once it is ready, and has no record while it loads or when plugins.json changed meanwhile",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const versions = yield* installed(root, home, {});
        const record = `${home}/state/plugins-loaded.json`;
        const plugins = `${home}/state/plugins.json`;
        const changed = jsonText(versions);
        yield* writeFile(`${root}/changed.json`, changed);
        // While the daemon loads it, this module notes whether the record exists and edits plugins.json.
        const edit = `${home}/plugins/@acme/plugin-edit/v1`;
        const server = `${home}/plugins/@usepico/server/${versions["@usepico/server"]}`;
        yield* writeFile(
          `${edit}/package.json`,
          (yield* fileText(`${server}/package.json`)).replace(
            "@usepico/server",
            "@acme/plugin-edit",
          ),
        );
        yield* writeFile(
          `${edit}/dist/index.js`,
          `import { copyFileSync, existsSync, writeFileSync } from "node:fs";
writeFileSync("${root}/seen", String(existsSync("${record}")));
copyFileSync("${root}/changed.json", "${plugins}");
`,
        );
        yield* writeFile(plugins, jsonText({ ...versions, "@acme/plugin-edit": "v1" }));
        yield* writeFile(record, "{}\n");
        const loading = yield* started(root, home);
        expect(yield* fileText(`${root}/seen`)).toBe("false");
        expect(yield* exists(record)).toBe(false);
        yield* loading.signal("SIGTERM");
        expect(yield* loading.exited).toBe(0);

        yield* started(root, home);
        expect(yield* fileText(record)).toBe(changed);
      }).pipe(Effect.scoped),
    120_000,
  );
});
