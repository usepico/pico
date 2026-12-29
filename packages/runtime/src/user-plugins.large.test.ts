import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import { seedSettings } from "@usepico/settings/testing";
import {
  authFile,
  called as calling,
  fakeAnthropic,
  said,
  serve,
} from "@usepico/pi-providers/testing";
import { row } from "../test/first-party.ts";
import { runtimeOf, sharedRelease } from "../test/release.ts";
import {
  clientOf,
  created,
  createdOutcome,
  entries,
  exists,
  fileText,
  finished,
  removed,
  spawned,
  tempDir,
  writeFile,
} from "../test/runtime-process.ts";
import {
  bare,
  jsx,
  manifest,
  newer,
  newerEffect,
  newerPico,
  notes,
  when,
  withPageHalf,
  written,
} from "../test/user-plugins.ts";

const shared = sharedRelease();

const called = (home: string, action: string, input: Schema.Json) =>
  Effect.flatMap(clientOf(home), (client) => client.call(action, input)).pipe(Effect.scoped);

const success = (output: unknown) => ({ _tag: "Success", output });

const started = (options: {
  readonly root: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly flags?: ReadonlyArray<string>;
}) =>
  Effect.gen(function* () {
    const home = `${options.root}/home`;
    const daemon = yield* spawned({
      runtime: runtimeOf(shared(), ...(options.flags ?? [])),
      args: ["--home", home, "daemon"],
      root: options.root,
      env: { BUN_RUNTIME_TRANSPILER_CACHE_PATH: `${home}/cache/transpiled`, ...options.env },
    });
    yield* daemon.ready;
    return daemon;
  });

const rowsIn = (stdout: string) =>
  stdout.split("\n").filter((line) => /^(?:@me|user)\//u.test(line));

describe("a user's plugins in user/plugins/", () => {
  it.live(
    "run on the release's one effect whatever effect and tsconfig.json their own folder holds, and one that only the newer effect in its folder fits is off, naming the line",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        yield* written(home, { when, newer });
        const preload = `${shared()}/packages/host/src/probe.ts`;
        yield* writeFile(
          preload,
          'import * as Effect from "effect/Effect";\nReflect.set(globalThis, "hostSucceed", Effect.succeed);\n',
        );
        yield* Effect.addFinalizer(() => Effect.orDie(removed(preload)));
        const daemon = yield* started({ root, flags: ["--preload", preload] });
        expect(rowsIn(daemon.stdout())).toEqual([
          row(
            "@me/newer",
            "-",
            "off  src/index.ts:1:23: pico's effect has no module 'effect/Newer' (TS6263)",
          ),
          row("@me/when", "me/when", "on"),
        ]);
        const fiveDaysAgo = (yield* Clock.currentTimeMillis) - 5 * 24 * 60 * 60 * 1000;
        const time = yield* Effect.sync(() => new Date(fiveDaysAgo).toISOString());
        expect(yield* called(home, "me/when/ago", { time })).toStrictEqual(
          success("5 days before now"),
        );
        expect(yield* called(home, "me/when/same", {})).toStrictEqual(success(true));
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "are each off when they import a module that only a package in their own folder has, naming the line whatever the form of the import, or as they load when tsc does not see it",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const forms: Readonly<Record<string, (module: string) => string>> = {
          "a-named": (module) => `import { newer } from "${module}";\nexport { newer };\n`,
          "b-namespace": (module) =>
            `import * as all from "${module}";\nexport const keys = Object.keys(all);\n`,
          "c-unused": (module) => `import * as all from "${module}";\n`,
          "d-type": (module) => `import type { Newer } from "${module}";\nexport type { Newer };\n`,
          "e-effects": (module) => `import "${module}";\n`,
          "f-dynamic": (module) => `export const later = () => import("${module}");\n`,
          "g-ignored": (module) => `// @ts-ignore\nimport "${module}";\n`,
          "h-computed": (module) => `const name: string = "${module}";\nawait import(name);\n`,
        };
        const modules = [
          ["effect", "effect/Newer", "pico's effect"],
          ["pico", "@usepico/newer", "pico"],
        ] as const;
        const cases = Object.entries(forms).flatMap(([form, importing]) =>
          modules.map(([of, module, owner]) => {
            const source = importing(module);
            return {
              folder: `${form}-${of}`,
              source,
              reason: /^[gh]/u.test(form)
                ? "its module failed to load: it imports a module of effect or @usepico that this pico does not have"
                : `src/index.ts:1:${source.indexOf('"') + 1}: ${owner} has no module '${module}' (TS6263)`,
            };
          }),
        );
        yield* written(
          home,
          Object.fromEntries(
            cases.map(({ folder, source }) => [
              folder,
              { ...newerEffect, ...newerPico, ...bare(folder, source) },
            ]),
          ),
        );
        const daemon = yield* started({ root });
        expect(rowsIn(daemon.stdout()).map((line) => line.replace(/ +- +off {2}/u, " "))).toEqual(
          cases.map(({ folder, reason }) => `@me/${folder} ${reason}`),
        );
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "are each off with their own reason beside one that answers, and a missing package is asked of no registry, also when @ts-ignore hides it",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const asked: Array<string> = [];
        const registry = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.serve({
              port: 0,
              hostname: "127.0.0.1",
              fetch: ({ url }) => {
                asked.push(url);
                return new Response("{}", { status: 404 });
              },
            }),
          ),
          (server) => Effect.promise(() => server.stop(true)),
        );
        yield* written(home, {
          when,
          a: bare("a", 'import { notThere } from "effect/Effect";\nnotThere;\n'),
          b: bare("b", "", "() => Effect.notThere"),
          c: bare("c", "", "() => Effect.sleep({ secs: 1 })"),
          d: bare("d", 'import { days } from "ago";\ndays("");\n'),
          e: bare("e", '// @ts-ignore\nimport "left-pad";\n'),
          f: bare("f", 'throw new Error("boom at load");\n'),
          g: bare("g", "", '() => Effect.fail("no luck")'),
          h: bare("h", "await new Promise(() => {});\n"),
          i: bare("i"),
        });
        yield* writeFile(`${home}/user/pico.toml`, '[plugins."@me/i"]\ncolour = "red"\n');
        const env = {
          BUN_CONFIG_REGISTRY: `http://127.0.0.1:${registry.port}/`,
          npm_config_registry: `http://127.0.0.1:${registry.port}/`,
        };
        const daemon = yield* started({ root, env });
        const off = (folder: string, name: string, reason: string) =>
          expect.stringMatching(new RegExp(`^@me/${folder} +${name} +off  ${reason}$`, "u"));
        expect(rowsIn(daemon.stdout())).toEqual([
          off("a", "-", "src/index\\.ts:1:10: .*'notThere'\\. \\(TS2305\\)"),
          off("b", "-", "src/index\\.ts:3:\\d+: .*'notThere'.* \\(TS\\d+\\)"),
          off("c", "-", "src/index\\.ts:3:\\d+: .+ \\(TS\\d+\\)"),
          off(
            "d",
            "-",
            "src/index\\.ts:1:22: Cannot find module 'ago' .+ \\(TS2307\\); run `npm install ago` in user/plugins/d",
          ),
          off("e", "-", "its module failed to load: Cannot find package 'left-pad' .+"),
          off("f", "-", "its module failed to load: boom at load"),
          off("g", "me/g", "its setup failed: no luck"),
          off("h", "-", "loading its module took longer than 10s"),
          row("@me/i", "me/i", "on"),
          row("@me/when", "me/when", "on"),
        ]);
        expect(asked).toEqual([]);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "may hold a page half written as pico's own are, with a CSS Module, or one with JSX, and an editor's tsc on user/plugins reports the error the start does",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const own = `${shared()}/plugins/tree-ui`;
        const paths = ["src/api.ts", "src/index.ts", "src/tree.ts", "src/ui.ts"];
        const copied = yield* Effect.forEach(
          [...paths, "src/ui/tree.ts", "src/ui/tree.module.css", "package.json"],
          (path) =>
            Effect.map(
              fileText(`${own}/${path}`),
              (text) =>
                [
                  path,
                  text
                    .replaceAll("@usepico/tree-ui", "@me/tree")
                    .replaceAll("pico/tree-ui", "me/tree"),
                ] as const,
            ),
        );
        const tree = Object.fromEntries(copied);
        yield* written(home, {
          tree,
          jsx,
          wrong: {
            ...tree,
            "package.json": manifest("@me/wrong", withPageHalf("./src/ui.ts")),
            "src/ui.ts": `${tree["src/ui.ts"]}const n: number = "5";\nexport { n };\n`,
          },
        });
        const daemon = yield* started({ root });
        const [withJsx, good, bad = ""] = rowsIn(daemon.stdout());
        expect([withJsx, good]).toEqual([
          row("@me/jsx", "me/jsx", "on"),
          row("@me/tree", "me/tree", "on"),
        ]);
        const [, line = "", rest = ""] =
          /^@me\/wrong +- +off {2}src\/ui\.ts:(\d+):7: (.*) \(TS2322\)$/u.exec(bad) ?? [];
        const editor = yield* finished({
          runtime: [
            `${shared()}/pico-runtime`,
            `${shared()}/packages/host/node_modules/typescript/bin/tsc`,
          ],
          args: ["-p", `${home}/user/plugins`, "--pretty", "false"],
          root: `${home}/user/plugins`,
        });
        expect(editor.stdout).toBe(`wrong/src/ui.ts(${line},7): error TS2322: ${rest}\n`);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "call an action of pico/transcript, change a model request in a hook of pico/loop, and give the model a tool that it runs",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        yield* written(home, { notes });
        const auth = yield* authFile(`${root}/auth/agent.db`, "sk-ant-test-0123456789");
        yield* seedSettings(`${home}/data/@usepico/settings`, {
          "pico/pi-providers/authFile": auth,
        });
        const provider = fakeAnthropic([
          [calling("toolu_1", "count_sessions", {})],
          [said("There is one.")],
        ]);
        yield* started({ root, env: { ANTHROPIC_BASE_URL: yield* serve(provider) } });
        const session = "01KDVDNA006WS0A7AS7VS1T4TR";
        expect(yield* created(home, session, root)).toStrictEqual(createdOutcome);
        yield* called(home, "pico/loop/send", {
          session,
          id: "01KDVDNAZ9GMVY4WD7SY5WWXHK",
          text: "How many?",
        });
        while (provider.bodies.length < 2) yield* Effect.sleep("50 millis");
        const bodies = provider.bodies.map((body) => JSON.stringify(body));
        expect(bodies[0]).toContain('"name":"count_sessions"');
        expect(bodies[0]).toContain("A note from me/notes.");
        expect(bodies[1]).toContain("1 session");
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "leave no tsc running, nor what it started, when the daemon is killed during the check",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        yield* written(home, { slow: bare("slow") });
        const native = `@typescript/typescript-${process.platform}-${process.arch}`;
        const tsc = Bun.resolveSync(
          `${native}/package.json`,
          Bun.resolveSync("typescript/package.json", `${shared()}/packages/host`),
        ).replace(/package\.json$/u, "lib/tsc");
        Bun.spawnSync(["mv", tsc, `${tsc}.kept`]);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => Bun.spawnSync(["mv", `${tsc}.kept`, tsc])),
        );
        yield* writeFile(tsc, `#!/bin/sh\nsleep 600 &\necho "$$ $!" > "${root}/pids"\nwait\n`);
        Bun.spawnSync(["chmod", "+x", tsc]);
        const daemon = yield* spawned({
          runtime: runtimeOf(shared()),
          args: ["--home", home, "daemon"],
          root,
        });
        while (!(yield* exists(`${root}/pids`))) yield* Effect.sleep("20 millis");
        yield* Effect.sleep("50 millis");
        const pids = (yield* fileText(`${root}/pids`)).trim().split(" ");
        expect(pids).toHaveLength(2);
        const running = () =>
          Bun.spawnSync(["ps", "-o", "pid=", "-p", pids.join(",")])
            .stdout.toString()
            .trim();
        expect(running()).not.toBe("");
        yield* daemon.signal("SIGKILL");
        yield* daemon.exited;
        const end = (yield* Clock.currentTimeMillis) + 5000;
        while (running() !== "" && (yield* Clock.currentTimeMillis) < end)
          yield* Effect.sleep("20 millis");
        expect(running()).toBe("");
        expect(yield* entries(`${home}/cache/type-check`)).toEqual(["0.json"]);
      }).pipe(Effect.scoped),
    60_000,
  );
});
