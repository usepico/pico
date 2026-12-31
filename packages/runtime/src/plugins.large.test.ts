import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { row } from "../test/first-party.ts";
import { registry } from "../test/registry.ts";
import { runtimeOf, sharedRelease } from "../test/release.ts";
import {
  entries,
  exists,
  removed,
  fileText,
  finished,
  spawned,
  tempDir,
  writeFile,
} from "../test/runtime-process.ts";
import { bare, manifest, withPageHalf, written } from "../test/user-plugins.ts";

const shared = sharedRelease();

const json = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const pico = (
  root: string,
  args: ReadonlyArray<string>,
  env: Readonly<Record<string, string>> = {},
) =>
  finished({ runtime: runtimeOf(shared()), args: ["--home", `${root}/home`, ...args], root, env });

const wrong =
  'import * as Effect from "effect/Effect";\nconst n: number = "5";\nexport { Effect, n };\n';

// Its setup would end the process, if anything ran it.
const exiting = (marker: string) => ({
  ...bare("exits"),
  "src/index.ts": `import { writeFileSync } from "node:fs";
writeFileSync(${json(marker)}, "ran");
process.exit(1);
`,
});

const withUi = (folder: string, ui: string) => ({
  ...bare(folder),
  "package.json": manifest(`@me/${folder}`, withPageHalf("./src/ui.ts")),
  "src/ui.ts": ui,
});

const registryFile = (url: string) => `[install]\nregistry = "${url}"\n`;

describe("usepico plugins check", () => {
  it.live(
    "lists the plugins that a start would turn off, with exit 1, runs no plugin, and leaves nothing in the home but an empty cache/check",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        yield* written(home, {
          broken: { ...bare("broken"), "src/index.ts": wrong },
          good: withUi("good", "export default 1;\n"),
          exits: exiting(`${root}/ran`),
          shadow: { ...bare("shadow"), "package.json": manifest("@usepico/daemon") },
        });
        const failing = yield* pico(root, ["plugins", "check"]);
        expect(failing).toEqual({
          code: 1,
          stdout: [
            "2 plugins would be off:",
            "  @me/broken       src/index.ts:2:7: Type 'string' is not assignable to type 'number'. (TS2322)",
            "  @usepico/daemon  user/plugins/shadow is not loaded: the package name @usepico/daemon is already in use by pico's own plugin",
            "",
          ].join("\n"),
          stderr: "",
        });
        expect(yield* exists(`${root}/ran`)).toBe(false);
        expect(yield* entries(home)).toEqual(["cache", "user"]);
        expect(yield* entries(`${home}/cache`)).toEqual(["check"]);
        expect(yield* entries(`${home}/cache/check`)).toEqual([]);
        expect(yield* entries(`${home}/user/plugins`)).toEqual([
          "broken",
          "exits",
          "good",
          "shadow",
        ]);

        yield* removed(`${home}/user/plugins/shadow`, true);
        const alone = yield* pico(root, ["plugins", "check"]);
        expect(alone.code).toBe(1);
        expect(alone.stdout.split("\n")[0]).toBe("1 plugin would be off:");

        yield* writeFile(
          `${home}/user/plugins/broken/src/index.ts`,
          bare("broken")["src/index.ts"] ?? "",
        );
        expect(yield* pico(root, ["plugins", "check"])).toEqual({
          code: 0,
          stdout:
            "3 plugins pass the type check, and 1 of them the page build. pico did not run them; run `usepico restart` to load them.\n",
          stderr: "",
        });
        expect(yield* exists(`${root}/ran`)).toBe(false);
      }),
    180_000,
  );

  it.live(
    "lists a page half that imports a module of Node or one that is not there, with its file and line, as a start does",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        yield* written(`${root}/home`, {
          node: withUi(
            "node",
            'import { readFileSync } from "node:fs";\nexport default readFileSync;\n',
          ),
          gone: withUi("gone", '// @ts-ignore\nimport "./nope.ts";\nexport default 1;\n'),
          good: withUi("good", "export default 1;\n"),
        });
        const run = yield* pico(root, ["plugins", "check"]);
        expect(run.code).toBe(1);
        expect(run.stdout).toBe(
          [
            "2 plugins would be off:",
            '  @me/gone  src/ui.ts:2:8: Could not resolve: "./nope.ts"',
            "  @me/node  src/ui.ts:1: imports node:fs, which is built into Node; a browser has no such module",
            "",
          ].join("\n"),
        );
        yield* removed(`${root}/home/user/plugins/node`, true);
        yield* removed(`${root}/home/user/plugins/gone`, true);
        expect(yield* pico(root, ["plugins", "check"])).toEqual({
          code: 0,
          stdout:
            "1 plugin passes the type check and the page build. pico did not run it; run `usepico restart` to load it.\n",
          stderr: "",
        });
      }),
    180_000,
  );

  it.live(
    "says there is nothing to check when the home has no user/plugins/, an empty one, or plugins that pico.toml turns off, and exits 0",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const nothing = {
          code: 0,
          stdout: "nothing to check: no plugin in user/plugins/ is on\n",
          stderr: "",
        };
        expect(yield* pico(root, ["plugins", "check"])).toEqual(nothing);
        expect(yield* exists(`${root}/home/cache`)).toBe(false);
        yield* writeFile(`${root}/home/user/plugins/.keep`, "");
        expect(yield* pico(root, ["plugins", "check"])).toEqual(nothing);
        yield* written(`${root}/home`, { broken: { ...bare("broken"), "src/index.ts": wrong } });
        yield* writeFile(
          `${root}/home/user/pico.toml`,
          '[plugins."@me/broken"]\nenabled = false\n',
        );
        expect(yield* pico(root, ["plugins", "check"])).toEqual(nothing);
        yield* written(`${root}/home`, { headless: bare("headless") });
        expect(yield* pico(root, ["plugins", "check"])).toEqual({
          code: 0,
          stdout:
            "1 plugin passes the type check. pico did not run it; run `usepico restart` to load it.\n",
          stderr: "",
        });
      }),
    180_000,
  );

  it.live(
    "exits 78 with the file, the plugin and enabled when an installed plugin has an enabled that is not a boolean, as a start does",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const file = `${root}/home/user/pico.toml`;
        yield* writeFile(file, '[plugins."@usepico/profiles"]\nenabled = "true"\n');
        expect(yield* pico(root, ["plugins", "check"])).toEqual({
          code: 78,
          stdout: "",
          stderr: `usepico: ${file}: [plugins."@usepico/profiles"]: enabled: invalid type: "true", expected a boolean\n`,
        });
        yield* writeFile(file, '[plugins."@usepico/gone"]\nenabled = "true"\n');
        expect((yield* pico(root, ["plugins", "check"])).code).toBe(0);
      }),
  );

  it.live("exits 78 with the file and the reason when pico.toml is broken, as a start does", () =>
    Effect.gen(function* () {
      const root = yield* tempDir;
      yield* writeFile(`${root}/home/user/pico.toml`, "plugins = [\n");
      const run = yield* pico(root, ["plugins", "check"]);
      expect(run).toEqual({
        code: 78,
        stdout: "",
        stderr: expect.stringMatching(
          new RegExp(`^usepico: ${RegExp.escape(root)}/home/user/pico\\.toml: .+\\n$`, "u"),
        ),
      });
    }),
  );
});

describe("usepico plugins install", () => {
  it.live(
    "installs what a plugin lists with the release's Bun and no other on the PATH, which turns the plugin on at the next start, and a second run changes nothing",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const url = yield* registry({ ago: { version: "1.0.0" } });
        yield* written(home, {
          ago: {
            ...bare("ago", 'import ago from "ago";\n'),
            "package.json": json({
              name: "@me/ago",
              type: "module",
              exports: { ".": "./src/index.ts" },
              dependencies: { ago: "1.0.0" },
            }),
            "bunfig.toml": registryFile(url),
          },
        });
        const bare_path = { PATH: `${root}/empty` };
        const missing = yield* pico(root, ["plugins", "check"], bare_path);
        expect(missing.code).toBe(1);
        expect(missing.stdout).toContain("run `usepico plugins install`");

        const installed = yield* pico(root, ["plugins", "install"], bare_path);
        expect(installed.code).toBe(0);
        expect(installed.stdout).toMatch(
          /^user\/plugins\/ago:\n[^]*1 package installed[^]*\npico keeps running as it is; run `usepico restart` to load the installed packages\.\n$/u,
        );
        expect(yield* fileText(`${home}/user/plugins/ago/node_modules/ago/index.js`)).toContain(
          "ago@1.0.0",
        );
        expect(yield* entries(`${home}/cache`)).toContain("bun-install");
        expect((yield* pico(root, ["plugins", "check"], bare_path)).code).toBe(0);

        const lock = yield* fileText(`${home}/user/plugins/ago/bun.lock`);
        const again = yield* pico(root, ["plugins", "install"], bare_path);
        expect(again.code).toBe(0);
        expect(yield* fileText(`${home}/user/plugins/ago/bun.lock`)).toBe(lock);

        const daemon = yield* spawned({
          runtime: runtimeOf(shared()),
          args: ["--home", home, "daemon"],
          root,
        });
        yield* daemon.ready;
        expect(daemon.stdout().split("\n")).toContainEqual(row("@me/ago", "me/ago", "on"));
      }).pipe(Effect.scoped),
    180_000,
  );

  it.live(
    "installs the other plugins when one cannot be, names that one and exits 1, and says nothing is to install when none lists a package",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const url = yield* registry({ ago: { version: "1.0.0" } });
        const listing = (name: string, dependency: string) => ({
          ...bare(name),
          "package.json": json({
            name: `@me/${name}`,
            type: "module",
            exports: { ".": "./src/index.ts" },
            dependencies: { [dependency]: "1.0.0" },
          }),
          "bunfig.toml": registryFile(url),
        });
        yield* written(home, {
          first: listing("first", "nowhere"),
          second: listing("second", "ago"),
        });
        yield* written(home, { plain: bare("plain") });
        const run = yield* pico(root, ["plugins", "install"], {
          BUN_INSTALL_CACHE_DIR: `${root}/users-cache`,
        });
        expect(run.code).toBe(1);
        expect(yield* exists(`${root}/users-cache`)).toBe(true);
        expect(yield* exists(`${home}/cache/bun-install`)).toBe(false);
        expect(run.stdout).toMatch(
          /^user\/plugins\/first:\n[^]*\nuser\/plugins\/second:\n[^]*1 package installed[^]*\npico keeps running as it is; run `usepico restart` to load the installed packages\.\n$/u,
        );
        expect(run.stderr).toMatch(
          /nowhere[^]*\nusepico: bun install failed in user\/plugins\/first\n$/u,
        );
        expect(yield* exists(`${home}/user/plugins/second/node_modules/ago`)).toBe(true);
        expect(yield* exists(`${home}/user/plugins/plain/node_modules`)).toBe(false);

        const other = `${root}/other`;
        yield* written(other, { plain: bare("plain") });
        expect(
          yield* finished({
            runtime: runtimeOf(shared()),
            args: ["--home", other, "plugins", "install"],
            root,
          }),
        ).toEqual({
          code: 0,
          stdout: "nothing to install: no plugin in user/plugins/ lists a dependency\n",
          stderr: "",
        });
      }).pipe(Effect.scoped),
    180_000,
  );

  it.live(
    "does not run the install script of a package that Bun does not trust, runs that of one its plugin lists in trustedDependencies, and names a folder whose package.json cannot be read",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const url = yield* registry({
          scripted: { version: "1.0.0", scripts: { postinstall: `echo ran > ${root}/script-ran` } },
          trusted: { version: "1.0.0", scripts: { postinstall: `echo ran > ${root}/trusted-ran` } },
        });
        const listing = (name: string, extra: Record<string, unknown> = {}) => ({
          ...bare(name),
          "package.json": json({
            name: `@me/${name}`,
            exports: { ".": "./src/index.ts" },
            dependencies: { [name]: "1.0.0" },
            ...extra,
          }),
          "bunfig.toml": registryFile(url),
        });
        yield* written(home, {
          scripted: listing("scripted"),
          trusted: listing("trusted", { trustedDependencies: ["trusted"] }),
          torn: { "package.json": '{ "dependencies": ' },
        });
        const run = yield* pico(root, ["plugins", "install"]);
        expect(run.code).toBe(1);
        expect(run.stdout).toContain("Blocked 1 postinstall");
        expect(run.stderr).toMatch(/user\/plugins\/torn: package\.json: .+\n/u);
        expect(run.stderr).toMatch(/usepico: bun install failed in user\/plugins\/torn\n$/u);
        expect(yield* exists(`${home}/user/plugins/scripted/node_modules/scripted`)).toBe(true);
        expect(yield* exists(`${root}/script-ran`)).toBe(false);
        expect(yield* exists(`${root}/trusted-ran`)).toBe(true);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.live(
    "exits 130 when a signal ends check or install, as the shell reports an interrupted command",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const asked: Array<string> = [];
        const server = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.serve({
              port: 0,
              hostname: "127.0.0.1",
              fetch: (request) => {
                asked.push(request.url);
                return new Promise<Response>(() => {});
              },
            }),
          ),
          (server) => Effect.promise(() => server.stop(true)),
        );
        yield* written(home, {
          one: withUi("one", "export default 1;\n"),
          two: withUi("two", "export default 2;\n"),
          hanging: {
            ...bare("hanging"),
            "package.json": json({
              name: "@me/hanging",
              type: "module",
              exports: { ".": "./src/index.ts" },
              dependencies: { ago: "1.0.0" },
            }),
            "bunfig.toml": registryFile(`http://127.0.0.1:${server.port}/`),
          },
        });
        const runtime = runtimeOf(shared());
        const checking = yield* spawned({
          runtime,
          args: ["--home", home, "plugins", "check"],
          root,
        });
        while (!(yield* exists(`${home}/cache/check/${checking.pid}`)))
          yield* Effect.sleep("10 millis");
        yield* checking.signal("SIGTERM");
        expect([yield* checking.exited, checking.stdout(), checking.stderr()]).toEqual([
          130,
          "",
          "",
        ]);

        const installing = yield* spawned({
          runtime,
          args: ["--home", home, "plugins", "install"],
          root,
        });
        while (asked.length === 0) yield* Effect.sleep("10 millis");
        yield* installing.signal("SIGINT");
        expect(yield* installing.exited).toBe(130);
      }).pipe(Effect.scoped),
    180_000,
  );
});
