// @effect-diagnostics nodeBuiltinImport:off
import { realpath } from "node:fs/promises";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { everyCase, everyCaseReport, servesEveryCase } from "../test/plugin-fixtures.ts";
import { seedSettings } from "@usepico/settings/testing";
import { authFile, fakeAnthropic, said, serve } from "@usepico/pi-providers/testing";
import {
  clientOf,
  created,
  createdOutcome,
  entries,
  exists,
  fileText,
  finished,
  removed,
  shown,
  spawned,
  tempDir,
  usageErrors,
  writeFile,
} from "../test/runtime-process.ts";
import { report, uiPackages } from "../test/first-party.ts";
import { runtimeOf, sharedRelease } from "../test/release.ts";

const repo = `${import.meta.dirname}/../../..`;

const called = (home: string, action: string, input: Schema.Json) =>
  Effect.flatMap(clientOf(home), (client) => client.call(action, input)).pipe(Effect.scoped);

const tagOf = (outcome: { readonly _tag: string }) =>
  "output" in outcome ? String(Object(outcome.output).tag) : "";

// Reads a file through pico/files-tools with no session, edits its second line with the tag that read
// showed, and sends the same edit again with the tag the file no longer has.
const readsAndEdits = (home: string, path: string) =>
  Effect.gen(function* () {
    yield* writeFile(path, "first line\nsecond line\nthird line\n");
    const read = yield* called(home, "pico/files-tools/read", { path });
    const tag = tagOf(read);
    expect(read).toStrictEqual({
      _tag: "Success",
      output: { path, tag, text: `[${path}#${tag}]\n1:first line\n2:second line\n3:third line` },
    });
    expect(tag).toMatch(/^[0-9A-F]{4}$/u);
    const patch = { input: `[${path}#${tag}]\nPUT 2.=2:\n+second line, edited\n` };
    const edited = yield* called(home, "pico/files-tools/edit", patch);
    const next = tagOf(edited);
    expect(next).toMatch(/^[0-9A-F]{4}$/u);
    expect(next).not.toBe(tag);
    expect(edited).toStrictEqual({
      _tag: "Success",
      output: {
        path,
        tag: next,
        diff: " 1|first line\n-2|second line\n+2|second line, edited\n 3|third line",
        text: `[${path}#${next}]\n1:first line\n2:second line, edited\n3:third line`,
      },
    });
    expect(yield* called(home, "pico/files-tools/edit", patch)).toStrictEqual({
      _tag: "Failure",
      code: "failed",
      message: `${path} has changed on disk since the read that showed #${tag}. Show it again with \`read\`, then edit with the tag that read shows.`,
    });
    expect(yield* fileText(path)).toBe("first line\nsecond line, edited\nthird line\n");
  });

const S1 = "01KDVDNA006WS0A7AS7VS1T4TR";
const S2 = "01KDVDNA006WS0A7AS7VS1T4TS";
const I1 = "01KDVDNAZ9GMVY4WD7SY5WWXHK";

const Transcript = Schema.Struct({
  entries: Schema.Array(Schema.Struct({ kind: Schema.String, data: Schema.Unknown })),
});
type Transcript = typeof Transcript.Type;

const PageList = Schema.Struct({
  id: Schema.String,
  files: Schema.Array(
    Schema.Struct({ path: Schema.String, sha256: Schema.String, size: Schema.Finite }),
  ),
});

const shared = sharedRelease();

// Where the launcher has Bun keep its transpile cache; without it Bun writes under HOME.
const cacheIn = (home: string) => ({
  BUN_RUNTIME_TRANSPILER_CACHE_PATH: `${home}/cache/transpiled`,
});
const noCache = { BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" };

// A user's project whose files would break pico, or change what it loads, if Bun read them.
const hostileProject = (cwd: string) =>
  Effect.gen(function* () {
    yield* writeFile(`${cwd}/.env`, "FORCE_COLOR=1\n");
    yield* writeFile(`${cwd}/bunfig.toml`, 'preload = ["./preload.ts"]\n');
    yield* writeFile(`${cwd}/preload.ts`, 'throw new Error("preloaded");\n');
    yield* writeFile(`${cwd}/effect.ts`, 'throw new Error("the project\'s effect");\n');
    yield* writeFile(
      `${cwd}/tsconfig.json`,
      '{ "compilerOptions": { "paths": { "effect/*": ["./effect.ts"] } } }\n',
    );
  });

const probeApi = `import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";

const ProbeApi = Plugin.api("test/probe", {
  actions: { effect: Action.define({ description: "Compare effect.", output: Schema.Struct({ same: Schema.Boolean, copies: Schema.Finite }) }) },
});

export default Plugin.define(ProbeApi, {
  setup: () =>
    Effect.succeed({
      effect: {
        run: () =>
          Effect.sync(() => ({
            same: globalThis.hostSucceed === Effect.succeed,
            copies: Object.keys(require.cache).filter((file) => /\\/Effect\\.js$/.test(file)).length,
          })),
      },
    }),
});
`;

describe("a release", () => {
  it.live(
    "moved to another directory, prints its version, and runs like the source entry from a project whose .env, bunfig.toml and tsconfig.json would break it: usage errors exit 64 and, like help, make no home; the daemon starts every plugin of its own, creates a session, reads and edits a file, and writes nothing outside the home; it runs again on the home with a PI_NATIVES_DIR it ignores, and a pico.toml it cannot parse is a refused start, exit 79",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const release = shared();
        const runtime = runtimeOf(release);
        const cwd = `${root}/cwd`;
        yield* hostileProject(cwd);
        const project = yield* entries(cwd);
        const head = Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: repo })
          .stdout.toString()
          .slice(0, 12);
        expect(
          yield* finished({
            runtime,
            args: ["--home", `${root}/version-home`, "version"],
            root,
            env: noCache,
          }),
        ).toEqual({
          code: 0,
          stdout: expect.stringMatching(new RegExp(`^${head}(-dirty-[0-9a-f]{12})?\\n$`, "u")),
          stderr: "",
        });
        const help = yield* finished({ runtime, args: ["--help"], root: cwd, env: noCache });
        expect(shown(help)).toEqual({ code: 0, helps: 1, stderr: "" });
        expect(help.stdout).not.toContain("\u001b[");

        const env = { PICO_HOME: `${root}/env-home`, ...noCache };
        for (const [args, error] of usageErrors(root))
          expect({ args, ...shown(yield* finished({ runtime, args, root, env })) }).toEqual({
            args,
            code: 64,
            helps: 1,
            stderr: expect.stringContaining(error),
          });
        expect(yield* entries(root)).toEqual(["cwd"]);

        const home = `${root}/home`;
        const beside = yield* entries(root);
        const cached = cacheIn(home);
        const first = yield* spawned({
          runtime,
          args: ["--home", home, "daemon"],
          root: cwd,
          env: { HOME: root, ...cached },
        });
        yield* first.ready;
        expect(first.stdout().split("\n")).toEqual(report());
        expect(yield* created(home, S1, root)).toStrictEqual(createdOutcome);
        yield* readsAndEdits(home, `${cwd}/notes.txt`);
        expect(yield* entries(root)).toEqual([...beside, "home"].toSorted());
        expect(yield* entries(cwd)).toEqual([...project, "notes.txt"].toSorted());
        expect(
          yield* finished({ runtime, args: ["daemon", "--home", home], root, env: cached }),
        ).toEqual({
          code: 75,
          stdout: "",
          stderr: `pico-daemon: another daemon holds ${home}\n`,
        });
        expect(yield* entries(`${home}/cache/transpiled`)).not.toEqual([]);
        yield* first.signal("SIGTERM");
        expect(yield* first.exited).toBe(0);

        const second = yield* spawned({
          runtime,
          args: ["daemon", "--home", home],
          root,
          env: { PI_NATIVES_DIR: `${root}/elsewhere`, ...cached },
        });
        yield* second.ready;
        expect(second.stdout().split("\n")).toEqual(report());
        expect(yield* created(home, S2, root)).toStrictEqual(createdOutcome);
        expect(yield* exists(`${root}/elsewhere`)).toBe(false);
        expect(yield* entries(root)).toEqual([...beside, "home"].toSorted());
        yield* second.signal("SIGINT");
        expect(yield* second.exited).toBe(0);

        const broken = `${root}/broken`;
        yield* writeFile(`${broken}/user/pico.toml`, "[plugins\n");
        expect(
          yield* finished({ runtime, args: ["--home", broken, "daemon"], root, env: noCache }),
        ).toEqual({
          code: 79,
          stdout: "",
          stderr: expect.stringMatching(
            new RegExp(
              `^pico-daemon: the start was refused, 1 problem:\\npico-daemon:   ${RegExp.escape(`${broken}/user/pico.toml`)}: [^\\n]+\\n$`,
              "u",
            ),
          ),
        });
      }),
    120_000,
  );

  it.live(
    "answers input sent through pico/server with a reply of the model pico/models calls, and the transcript holds the input, the model's result and the run's end",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const runtime = runtimeOf(shared());
        const home = `${root}/home`;
        const auth = yield* authFile(`${root}/auth/agent.db`, "sk-ant-test-0123456789");
        yield* seedSettings(`${home}/data/@usepico/settings`, {
          "pico/pi-providers/authFile": auth,
        });
        const provider = fakeAnthropic(() => [said("Hello from the fake model.")]);
        const skill = `${root}/.agents/skills/greet/SKILL.md`;
        yield* writeFile(skill, "---\nname: greet\ndescription: Greets the user.\n---\n");
        const daemon = yield* spawned({
          runtime,
          args: ["--home", home, "daemon"],
          root,
          env: { ANTHROPIC_BASE_URL: yield* serve(provider), ...cacheIn(home) },
        });
        yield* daemon.ready;
        expect(daemon.stdout().split("\n")).toEqual(report());
        const client = yield* clientOf(home);
        expect(yield* created(home, S1, root)).toStrictEqual(createdOutcome);
        expect(
          yield* client.call("pico/loop/send", { session: S1, id: I1, text: "Hi." }),
        ).toStrictEqual({ _tag: "Success", output: { _tag: "Sent", seq: 2 } });
        const read = client.call("pico/transcript/read", { session: S1, limit: 100 });
        let entries: Transcript["entries"] = [];
        while (!entries.some(({ kind }) => kind === "run-end")) {
          yield* Effect.sleep("50 millis");
          const answer = yield* read;
          if (answer._tag !== "Success") return yield* Effect.die(answer);
          entries = (yield* Schema.decodeUnknownEffect(Transcript)(answer.output)).entries;
        }
        // pico/titles asks for a title when the run ends and records the request as a completion entry.
        const own = entries.filter(({ kind }) => kind !== "completion");
        expect(own.map(({ kind, data }) => ({ kind, data }))).toEqual([
          { kind: "model", data: { model: { provider: "anthropic", model: "claude-fable-5" } } },
          { kind: "input", data: { from: "pico/server", text: "Hi." } },
          { kind: "run-start", data: {} },
          {
            kind: "model-result",
            data: expect.objectContaining({
              _tag: "Reply",
              content: [{ type: "text", text: "Hello from the fake model." }],
              stop: "end",
            }),
          },
          { kind: "run-end", data: { _tag: "Done" } },
        ]);
        const guide = RegExp.escape(`${shared()}/plugins/guide/skills/write-plugin/SKILL.md`);
        expect(provider.bodies).toHaveLength(1);
        expect(provider.bodies[0]).toMatchObject({
          system: expect.arrayContaining([
            expect.objectContaining({
              text: expect.stringMatching(
                new RegExp(
                  `^You are pico, an agent working on the user's machine\\. .+\\n\\n# Environment\\nWorking directory: ${RegExp.escape(root)}\\nPlatform: ${process.platform} ${process.arch}$`,
                  "su",
                ),
              ),
            }),
            expect.objectContaining({
              text: expect.stringMatching(
                new RegExp(
                  `^Skills: when a task matches one below, read its SKILL\\.md first and follow it\\.\\n(?:- .+\\n)*- greet: Greets the user\\. \\(${RegExp.escape(skill)}\\)\\n(?:- .+\\n)*- write-plugin: .+ \\(${guide}\\)(?:\\n- .+)*$`,
                  "u",
                ),
              ),
            }),
            expect.objectContaining({
              text: expect.stringContaining(
                `# Scratch directory\n${home}/data/@usepico/scratch/${S1}\n`,
              ),
            }),
          ]),
        });
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "loads the plugins in user/plugins/ beside its own, reports why each other one is off, serves their actions and streams to a client, and writes nothing outside the home",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const runtime = runtimeOf(shared());
        const home = `${root}/home`;
        yield* everyCase(home);
        const daemon = yield* spawned({
          runtime,
          args: ["--home", home, "daemon"],
          root,
          env: cacheIn(home),
        });
        yield* daemon.ready;
        expect(daemon.stdout().split("\n")).toEqual(everyCaseReport);
        yield* servesEveryCase(home);
        expect(yield* entries(root)).toEqual(["home"]);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "fetches a page and runs a repl cell in a project whose files would break Bun, and gives neither a cell nor a shell command a BUN variable but the transpile cache",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const cwd = `${root}/project`;
        yield* hostileProject(cwd);
        const daemon = yield* spawned({
          runtime: ["/usr/bin/env", "-u", "BUN_INSTALL", ...runtimeOf(shared())],
          args: ["--home", home, "daemon"],
          root: cwd,
          env: { HOME: root, ...cacheIn(home) },
        });
        yield* daemon.ready;
        expect(yield* created(home, S1, cwd)).toStrictEqual(createdOutcome);
        const pages = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.serve({
              port: 0,
              hostname: "127.0.0.1",
              fetch: () =>
                new Response("<title>Lamps</title><p>A lamp by the door.</p>", {
                  headers: { "content-type": "text/html" },
                }),
            }),
          ),
          (server) => Effect.promise(() => server.stop(true)),
        );
        const read = yield* called(home, "pico/files-tools/read", {
          path: `http://127.0.0.1:${pages.port}/`,
          session: S1,
        });
        expect(read).toMatchObject({
          _tag: "Success",
          output: { text: expect.stringContaining("A lamp by the door.") },
        });
        const variables = 'env | grep -o "^BUN[A-Z_]*"';
        const only = "BUN_RUNTIME_TRANSPILER_CACHE_PATH";
        const code = `Bun.spawnSync(["sh", "-c", '${variables}']).stdout.toString()`;
        expect(yield* called(home, "pico/repl/run", { code, cwd, session: S1 })).toStrictEqual({
          _tag: "Success",
          output: `"${only}\\n"\n[ok]`,
        });
        expect(yield* called(home, "pico/shell/run", { command: variables, cwd })).toMatchObject({
          _tag: "Success",
          output: { output: `${only}\n` },
        });
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "gives the phone app the front end of each of its own UI plugins, as one file of the page it fetches from the daemon",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const daemon = yield* spawned({
          runtime: runtimeOf(shared()),
          args: ["--home", home, "daemon"],
          root,
          env: cacheIn(home),
        });
        yield* daemon.ready;
        const listed = yield* called(home, "pico/daemon/page", {});
        if (listed._tag !== "Success") return yield* Effect.die(listed);
        const page = yield* Schema.decodeUnknownEffect(PageList)(listed.output);
        for (const name of uiPackages) {
          const path = `plugin.${name.replace("/", "+")}.js`;
          const entry = page.files.find((file) => file.path === path);
          expect(entry?.size).toBeGreaterThan(0);
          const given = yield* called(home, "pico/daemon/page-file", { id: page.id, path });
          if (given._tag !== "Success") return yield* Effect.die(given);
          const { base64 } = yield* Schema.decodeUnknownEffect(
            Schema.Struct({ base64: Schema.String }),
          )(given.output);
          const bytes = Buffer.from(base64, "base64");
          expect([
            bytes.length,
            new Bun.CryptoHasher("sha256").update(bytes).digest("hex"),
          ]).toStrictEqual([entry?.size, entry?.sha256]);
        }
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "gives a desktop the files of its page, each as listed, and none of the window's code, which its home keeps in the page's folder",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const daemon = yield* spawned({
          runtime: runtimeOf(shared()),
          args: ["--home", home, "daemon"],
          root,
          env: cacheIn(home),
        });
        yield* daemon.ready;
        const listed = yield* called(home, "pico/daemon/page", { shell: "desktop" });
        if (listed._tag !== "Success") return yield* Effect.die(listed);
        const page = yield* Schema.decodeUnknownEffect(PageList)(listed.output);
        const paths = page.files.map((file) => file.path);
        expect(paths).toEqual(expect.arrayContaining(["index.html", "page.js"]));
        const windowCode = ["main.js", "preload.cjs", "package.json"];
        expect(paths.filter((path) => windowCode.includes(path))).toStrictEqual([]);
        for (const file of page.files) {
          const given = yield* called(home, "pico/daemon/page-file", {
            id: page.id,
            path: file.path,
            shell: "desktop",
          });
          if (given._tag !== "Success") return yield* Effect.die(given);
          const { base64 } = yield* Schema.decodeUnknownEffect(
            Schema.Struct({ base64: Schema.String }),
          )(given.output);
          const bytes = Buffer.from(base64, "base64");
          expect([
            bytes.length,
            new Bun.CryptoHasher("sha256").update(bytes).digest("hex"),
          ]).toStrictEqual([file.size, file.sha256]);
        }
        for (const path of windowCode) {
          expect(
            (yield* fileText(`${home}/page/${page.id}/desktop/${path}`)).length,
          ).toBeGreaterThan(0);
          for (const shell of ["desktop", "phone"])
            expect(
              yield* called(home, "pico/daemon/page-file", { id: page.id, path, shell }),
            ).toStrictEqual({
              _tag: "Success",
              output: { _tag: "Refused", reason: "no such file" },
            });
        }
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "holds one effect for the host and every plugin: Effect.succeed is the same function in both, also in a plugin with no node_modules, and the daemon loaded one copy",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const release = shared();
        const preload = `${release}/packages/host/src/probe.ts`;
        yield* writeFile(
          preload,
          'import * as Effect from "effect/Effect";\nglobalThis.hostSucceed = Effect.succeed;\n',
        );
        yield* writeFile(
          `${release}/plugins/probe/package.json`,
          '{ "name": "@usepico/probe", "type": "module", "exports": { ".": "./src/index.ts" } }\n',
        );
        yield* writeFile(`${release}/plugins/probe/src/index.ts`, probeApi);
        yield* Effect.addFinalizer(() =>
          Effect.orDie(Effect.andThen(removed(preload), removed(`${release}/plugins/probe`, true))),
        );
        const daemon = yield* spawned({
          runtime: runtimeOf(release, "--preload", preload),
          args: ["--home", home, "daemon"],
          root,
          env: cacheIn(home),
        });
        yield* daemon.ready;
        expect(yield* called(home, "test/probe/effect", {})).toStrictEqual({
          _tag: "Success",
          output: { same: true, copies: 1 },
        });
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "checks a plugin with its own tsc against its own effect and kernel-api",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const release = shared();
        const typeErrors = (source: string) =>
          Effect.gen(function* () {
            yield* writeFile(`${root}/plugin/index.ts`, source);
            yield* writeFile(
              `${root}/plugin/tsconfig.json`,
              `{ "extends": "${release}/tsconfig.json", "files": ["index.ts"] }\n`,
            );
            const tsc = Bun.resolveSync("typescript/package.json", `${release}/packages/host`);
            const run = yield* finished({
              runtime: [`${release}/pico-runtime`, tsc.replace(/package\.json$/u, "bin/tsc")],
              args: ["-p", `${root}/plugin`, "--pretty", "false"],
              root,
            });
            return run.stdout;
          });
        expect(yield* typeErrors(probeApi.replaceAll("globalThis.hostSucceed", "undefined"))).toBe(
          "",
        );
        expect(
          yield* typeErrors('import { notThere } from "effect/Effect";\nnotThere;\n'),
        ).toContain(
          "index.ts(1,10): error TS2305: Module '\"effect/Effect\"' has no exported member 'notThere'.",
        );
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "names nothing of the checkout it was built from, in its files or in what a daemon opens",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const release = shared();
        const checkout = yield* Effect.promise(() => realpath(repo));
        const named = Bun.spawnSync(["grep", "-rlIF", checkout, release]);
        expect({ code: named.exitCode, files: named.stdout.toString() }).toEqual({
          code: 1,
          files: "",
        });
        const args = ["--home", `${root}/home`, "daemon"];
        const daemon = yield* spawned({ runtime: runtimeOf(release), args, root });
        yield* daemon.ready;
        expect(yield* created(`${root}/home`, S1, root)).toStrictEqual(createdOutcome);
        const open = Bun.spawnSync(["lsof", "-p", String(daemon.pid), "-Fn"]).stdout.toString();
        expect(open).toContain(`${release}/pico-runtime`);
        expect(open).not.toContain(checkout);
      }).pipe(Effect.scoped),
    120_000,
  );
});
